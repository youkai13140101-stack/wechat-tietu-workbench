import http from 'node:http';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  DATA_DIR,
  EXPORTS_DIR,
  PUBLIC_DIR,
  RENDERS_DIR,
  UPLOADS_DIR,
  ensureWorkbenchDirs,
} from './lib/paths.mjs';
import {
  ALLOWED_IMAGE_EXTS,
  assertSafeId,
  resolveAuthorizedDataAsset,
  resolveWithinBase,
} from './lib/safe-path.mjs';
import {
  appendPublishLog,
  createId,
  getDrafts,
  getMaterials,
  getPublishLogs,
  getSettings,
  saveDrafts,
  saveMaterials,
  saveSettings,
} from './lib/store.mjs';
import {
  createOrUpdateTrackSkill,
  deleteTrackSkill,
  getTrackById,
  loadTracks,
} from './lib/tracks.mjs';
import {
  HOTSPOT_SOURCES,
  collectHotspots,
  parseReferenceUrl,
  scoreItemAgainstTracks,
} from './lib/hotspot-collector.mjs';
import {
  COVER_LAYOUT_MODES,
  COVER_STYLES,
  renderAllStylePreviews,
  renderCoverToPng,
} from './lib/cover-renderer.mjs';
import { validateDraft } from './lib/validator.mjs';
import { pushNewspicDraft, testWechatAccount } from './lib/wechat-api.mjs';
import {
  copyAssetToUploads,
  createAgentTaskPackage,
  readAgentResultForDraft,
} from './lib/agent-bridge.mjs';
import { importLegacyOutputs } from './lib/legacy-importer.mjs';

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBodyJson(req, limitBytes = 25 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      throw new Error('请求体过大（超过 25MB 限制）');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

async function serveFileSafe(res, rootDir, relPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(String(relPath || ''));
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  let checked;
  try {
    checked = await resolveWithinBase(rootDir, decoded, { mustBeFile: true });
  } catch (error) {
    const msg = String(error?.message || '');
    if (error?.code === 'ENOENT') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    res.writeHead(msg.includes('安全拦截') || msg.includes('禁止') ? 403 : 404);
    res.end(msg.includes('安全拦截') || msg.includes('禁止') ? 'Forbidden' : 'Not Found');
    return;
  }

  try {
    const content = await readFile(checked.fullPath);
    const ext = extname(checked.fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=60',
    });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not Found');
  }
}

function saveBase64DataUrl(dataUrl, prefix = 'upload') {
  const match = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
  if (!match) {
    throw new Error('仅支持 PNG / JPG / WebP 图片上传');
  }
  const mime = match[1].toLowerCase();
  const ext = mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : '.jpg';
  const fileName = `${createId(prefix)}${ext}`;
  const filePath = join(UPLOADS_DIR, fileName);
  const relPath = `uploads/${fileName}`;
  const buffer = Buffer.from(match[2], 'base64');
  return { filePath, relPath, publicUrl: `/data/uploads/${fileName}`, buffer };
}

async function enrichDraft(draft) {
  const track = await getTrackById(draft.trackId);
  const validation = validateDraft(draft, track);
  const pendingAgentResult = Boolean(await readAgentResultForDraft(draft.id));
  return {
    ...draft,
    validation,
    pendingAgentResult,
  };
}

async function renderDraftCover(draft) {
  const safeId = assertSafeId(draft.id, 'draftId');
  const track = await getTrackById(draft.trackId);
  const outPath = join(RENDERS_DIR, safeId, 'cover-final.png');
  const cfg = {
    ...(draft.coverConfig || {}),
    title: draft.title,
    coverTitle: draft.coverConfig?.coverTitle || draft.title,
    bodyText: draft.body || '',
    imagePath: draft.baseImagePath || '',
    extraImagePaths: (draft.extraImages || []).map((img) => img.filePath).filter(Boolean),
  };
  await renderCoverToPng(cfg, track, outPath);
  draft.renderedCoverPath = `renders/${safeId}/cover-final.png`;
  draft.renderedCoverUrl = `/data/renders/${safeId}/cover-final.png?t=${Date.now()}`;
  return draft;
}

let autoCollectTimer = null;

async function runAutoCollectIfDue(force = false) {
  const settings = await getSettings();
  if (!force && !settings.autoCollect?.enabled) return;
  const last = settings.autoCollect?.lastRunAt ? new Date(settings.autoCollect.lastRunAt).getTime() : 0;
  const intervalMs = Math.max(15, Number(settings.autoCollect?.intervalMinutes) || 120) * 60_000;
  if (!force && Date.now() - last < intervalMs) return;

  try {
    const existing = await getMaterials();
    const res = await collectHotspots({
      sources: settings.autoCollect?.sources,
      trackKeywords: settings.trackKeywords,
      existingMaterials: existing,
    });
    if (res.items.length > 0) {
      await saveMaterials([...res.items, ...existing].slice(0, 500));
    }
    await saveSettings({
      autoCollect: { ...settings.autoCollect, lastRunAt: new Date().toISOString() },
    });
    console.log(`[定时采集] 完成：拉取 ${res.totalFetched} 条，新增入库 ${res.collectedCount} 条`);
  } catch (error) {
    console.error('[定时采集] 失败：', error.message);
  }
}

async function handleApi(req, res, url) {
  const path = url.pathname;
  const method = req.method || 'GET';

  // 1. 概览与基础元数据
  if (method === 'GET' && path === '/api/bootstrap') {
    const [tracks, settings, materials, drafts, logs] = await Promise.all([
      loadTracks(true),
      getSettings(),
      getMaterials(),
      getDrafts(),
      getPublishLogs(),
    ]);
    const enrichedDrafts = await Promise.all(drafts.map(enrichDraft));
    return sendJson(res, 200, {
      tracks: tracks.map((t) => ({
        trackId: t.trackId,
        skillName: t.skillName,
        trackName: t.trackName,
        shortName: t.shortName,
        description: t.description || '',
        scenes: t.scenes || '',
        visualRule: t.visualRule || '',
        persona: t.persona,
        cover: t.cover,
        body: t.body,
        handbookMeta: t.handbookMeta || null,
        skillPath: t.skillPath || '',
        isProtected: Boolean(t.isProtected),
        isCustomEditable: Boolean(t.isCustomEditable),
      })),
      coverStyles: COVER_STYLES,
      coverLayoutModes: COVER_LAYOUT_MODES,
      hotspotSources: HOTSPOT_SOURCES,
      settings: {
        ...settings,
        wechatAccounts: settings.wechatAccounts.map((acc) => ({
          ...acc,
          hasSecret: Boolean(acc.appSecret),
          appSecretMasked: acc.appSecret ? `${acc.appSecret.slice(0, 4)}****${acc.appSecret.slice(-4)}` : '',
        })),
      },
      materials,
      drafts: enrichedDrafts,
      publishLogs: logs,
      stats: {
        totalMaterials: materials.length,
        selectedMaterials: materials.filter((m) => m.status === 'selected' || m.status === 'creating').length,
        pendingReviewDrafts: enrichedDrafts.filter((d) => d.status === 'pending_review').length,
        approvedDrafts: enrichedDrafts.filter((d) => d.status === 'approved').length,
        pushedDrafts: enrichedDrafts.filter((d) => d.status === 'pushed').length,
      },
    });
  }

  // 2. 热点自动采集
  if (method === 'POST' && path === '/api/hotspots/collect') {
    const body = await readBodyJson(req);
    const settings = await getSettings();
    const existing = await getMaterials();
    const result = await collectHotspots({
      sources: Array.isArray(body.sources) && body.sources.length ? body.sources : settings.autoCollect.sources,
      trackKeywords: settings.trackKeywords,
      existingMaterials: existing,
      customKeyword: body.keyword || '',
    });
    const merged = [...result.items, ...existing].slice(0, 500);
    await saveMaterials(merged);
    await saveSettings({
      autoCollect: { ...settings.autoCollect, lastRunAt: new Date().toISOString() },
    });
    return sendJson(res, 200, {
      ...result,
      totalMaterials: merged.length,
    });
  }

  // 2.1 按最新赛道关键词重新给现有热点素材打分归类
  if (method === 'POST' && path === '/api/materials/rescore') {
    const settings = await getSettings();
    const materials = await getMaterials();
    let matchedCount = 0;
    const updated = materials.map((m) => {
      if (m.sourceType === 'manual' && m.trackId && m.trackId !== 'general') {
        matchedCount += 1;
        return m;
      }
      const scored = scoreItemAgainstTracks(m, settings.trackKeywords);
      if (scored.matchedTrackId !== 'general') matchedCount += 1;
      return {
        ...m,
        trackId: scored.matchedTrackId,
        matchedKeywords: scored.matchedKeywords,
        matchScore: scored.matchScore,
        updatedAt: new Date().toISOString(),
      };
    });
    updated.sort((a, b) => (b.matchScore - a.matchScore) || (b.hotValue - a.hotValue));
    await saveMaterials(updated);
    return sendJson(res, 200, { ok: true, total: updated.length, matchedCount });
  }

  // 2.2 赛道可视化管理：新建或更新自定义赛道（同步写入标准技能包）
  if (method === 'POST' && path === '/api/tracks') {
    const body = await readBodyJson(req);
    const created = await createOrUpdateTrackSkill(body);
    if (body.keywords !== undefined) {
      const settings = await getSettings();
      const kwList = Array.isArray(body.keywords)
        ? body.keywords
        : String(body.keywords || '')
            .split(/[,，\n]/u)
            .map((s) => s.trim())
            .filter(Boolean);
      await saveSettings({
        trackKeywords: {
          ...(settings.trackKeywords || {}),
          [created.trackId]: kwList,
        },
      });
    }
    return sendJson(res, 201, { ok: true, track: created });
  }

  const trackMatch = path.match(/^\/api\/tracks\/([^/]+)$/);
  if (trackMatch && method === 'DELETE') {
    const tid = decodeURIComponent(trackMatch[1]);
    const deleted = await deleteTrackSkill(tid);
    const settings = await getSettings();
    if (settings.trackKeywords && settings.trackKeywords[tid]) {
      const nextKw = { ...settings.trackKeywords };
      delete nextKw[tid];
      await saveSettings({ trackKeywords: nextKw });
    }
    return sendJson(res, 200, { ok: true, ...deleted });
  }

  // 3. 解析对标链接
  if (method === 'POST' && path === '/api/materials/parse-url') {
    const body = await readBodyJson(req);
    const parsed = await parseReferenceUrl(body.url);
    return sendJson(res, 200, parsed);
  }

  // 4. 手动新建素材
  if (method === 'POST' && path === '/api/materials') {
    const body = await readBodyJson(req);
    const title = String(body.title || '').trim();
    if (!title) return sendJson(res, 400, { error: '素材标题不能为空' });

    let localImagePath = '';
    let coverUrl = String(body.coverUrl || '').trim();
    if (body.imageDataUrl) {
      const saved = saveBase64DataUrl(body.imageDataUrl, 'ref');
      await writeFile(saved.filePath, saved.buffer);
      localImagePath = saved.relPath;
      coverUrl = saved.publicUrl;
    }

    const settings = await getSettings();
    const scored = scoreItemAgainstTracks(
      { title, summary: body.summary || body.content || '' },
      settings.trackKeywords,
    );
    const now = new Date().toISOString();
    const item = {
      id: createId('mat'),
      title,
      summary: String(body.summary || '').trim(),
      content: String(body.content || '').trim(),
      sourceType: body.url ? 'link' : 'manual',
      sourceId: 'manual',
      sourceName: String(body.sourceName || (body.url ? '链接导入' : '手动录入')).trim(),
      url: String(body.url || '').trim(),
      coverUrl,
      localImagePath,
      hotValue: 0,
      rank: 0,
      trackId: body.trackId || (scored.matchedTrackId !== 'general' ? scored.matchedTrackId : settings.defaultTrackId),
      matchedKeywords: scored.matchedKeywords,
      matchScore: scored.matchScore,
      status: body.status || 'selected',
      draftId: '',
      notes: String(body.notes || '').trim(),
      createdAt: now,
      updatedAt: now,
    };
    const materials = await getMaterials();
    materials.unshift(item);
    await saveMaterials(materials);
    return sendJson(res, 201, item);
  }

  // 5. 更新/删除单条素材
  const matMatch = path.match(/^\/api\/materials\/([^/]+)$/);
  if (matMatch) {
    const id = decodeURIComponent(matMatch[1]);
    const materials = await getMaterials();
    const idx = materials.findIndex((m) => m.id === id);
    if (idx === -1) return sendJson(res, 404, { error: '素材不存在' });

    if (method === 'PATCH') {
      const body = await readBodyJson(req);
      materials[idx] = {
        ...materials[idx],
        ...body,
        id,
        updatedAt: new Date().toISOString(),
      };
      await saveMaterials(materials);
      return sendJson(res, 200, materials[idx]);
    }
    if (method === 'DELETE') {
      materials.splice(idx, 1);
      await saveMaterials(materials);
      return sendJson(res, 200, { deleted: true });
    }
  }

  // 6. 从素材创建稿件并生成 Agent 任务单
  const matToDraftMatch = path.match(/^\/api\/materials\/([^/]+)\/create-draft$/);
  if (method === 'POST' && matToDraftMatch) {
    const matId = decodeURIComponent(matToDraftMatch[1]);
    const body = await readBodyJson(req);
    const materials = await getMaterials();
    const matIdx = materials.findIndex((m) => m.id === matId);
    if (matIdx === -1) return sendJson(res, 404, { error: '素材不存在' });

    const material = materials[matIdx];
    const settings = await getSettings();
    const chosenTrackId =
      body.trackId ||
      (material.trackId && material.trackId !== 'general' ? material.trackId : settings.defaultTrackId);
    const track = await getTrackById(chosenTrackId);
    const now = new Date().toISOString();

    const draft = {
      id: createId('drf'),
      materialId: material.id,
      trackId: track.trackId,
      mode: body.mode || 'standard',
      status: 'waiting_agent', // waiting_agent | pending_review | approved | pushed
      title: material.title.slice(0, 20),
      titleCandidates: [material.title.slice(0, 20)],
      body: material.content || material.summary || '',
      emotion: '',
      keywords: [...(material.matchedKeywords || [])],
      commentHooks: [],
      sourceSummary: `${material.sourceName}：${material.title}`,
      breakdownAnalysis: {},
      baseImagePath: material.localImagePath || '',
      baseImageUrl: material.localImagePath ? material.coverUrl : '',
      extraImages: [],
      coverConfig: {
        overlayMode: 'title',
        textStyle: 'top-gradient',
        palette: track.cover?.defaultPalette || 'slate',
        coverTitle: material.title.slice(0, 20),
        subtitle: '',
        aiSceneLabel: false,
        textStyleOptions: {
          placement: '',
          align: '',
          fontScale: 1,
          offsetY: 0,
          titleColor: '',
          accentColor: '',
          cardColor: '',
        },
      },
      renderedCoverPath: '',
      renderedCoverUrl: '',
      previewStyles: [],
      agentTask: null,
      publishInfo: null,
      reviewNotes: '',
      createdAt: now,
      updatedAt: now,
    };

    const taskInfo = await createAgentTaskPackage({ material, draft, track });
    draft.agentTask = taskInfo;

    const drafts = await getDrafts();
    drafts.unshift(draft);
    await saveDrafts(drafts);

    materials[matIdx] = {
      ...material,
      trackId: track.trackId,
      status: 'creating',
      draftId: draft.id,
      updatedAt: now,
    };
    await saveMaterials(materials);

    return sendJson(res, 201, await enrichDraft(draft));
  }

  // 7. 直接新建空白稿件
  if (method === 'POST' && path === '/api/drafts') {
    const body = await readBodyJson(req);
    const settings = await getSettings();
    const track = await getTrackById(body.trackId || settings.defaultTrackId);
    const now = new Date().toISOString();
    const title = String(body.title || '').trim();
    const draft = {
      id: createId('drf'),
      materialId: '',
      trackId: track.trackId,
      mode: body.mode || 'standard',
      status: 'pending_review',
      title,
      titleCandidates: title ? [title] : [],
      body: String(body.body || '').trim(),
      emotion: '',
      keywords: [],
      commentHooks: [],
      sourceSummary: '手动新建稿件',
      breakdownAnalysis: {},
      baseImagePath: '',
      baseImageUrl: '',
      extraImages: [],
      coverConfig: {
        overlayMode: 'title',
        textStyle: 'top-gradient',
        palette: track.cover?.defaultPalette || 'slate',
        coverTitle: title,
        subtitle: '',
        aiSceneLabel: false,
        textStyleOptions: {
          placement: '',
          align: '',
          fontScale: 1,
          offsetY: 0,
          titleColor: '',
          accentColor: '',
          cardColor: '',
        },
      },
      renderedCoverPath: '',
      renderedCoverUrl: '',
      previewStyles: [],
      agentTask: null,
      publishInfo: null,
      reviewNotes: '',
      createdAt: now,
      updatedAt: now,
    };
    const drafts = await getDrafts();
    drafts.unshift(draft);
    await saveDrafts(drafts);
    return sendJson(res, 201, await enrichDraft(draft));
  }

  // 8. 一键导入历史 output 成品
  if (method === 'POST' && path === '/api/drafts/import-legacy') {
    const existing = await getDrafts();
    const newlyImported = await importLegacyOutputs(existing);
    for (const draft of newlyImported) {
      if (draft.baseImagePath) {
        try {
          await renderDraftCover(draft);
        } catch {
          // 跳过个别无法渲染的图片
        }
      }
    }
    if (newlyImported.length > 0) {
      await saveDrafts([...newlyImported, ...existing]);
    }
    return sendJson(res, 200, {
      importedCount: newlyImported.length,
      drafts: await Promise.all(newlyImported.map(enrichDraft)),
    });
  }

  // 9. 单篇稿件操作
  const draftMatch = path.match(/^\/api\/drafts\/([^/]+)(?:\/([^/]+))?$/);
  if (draftMatch) {
    const id = decodeURIComponent(draftMatch[1]);
    const action = draftMatch[2] || '';
    const drafts = await getDrafts();
    const idx = drafts.findIndex((d) => d.id === id);
    if (idx === -1) return sendJson(res, 404, { error: '稿件不存在' });

    if (!action && method === 'GET') {
      return sendJson(res, 200, await enrichDraft(drafts[idx]));
    }

    if (!action && method === 'PATCH') {
      const body = await readBodyJson(req);
      const current = drafts[idx];
      const next = {
        ...current,
        ...body,
        id,
        coverConfig: body.coverConfig
          ? {
              ...(current.coverConfig || {}),
              ...body.coverConfig,
              textStyleOptions: {
                ...(current.coverConfig?.textStyleOptions || {}),
                ...(body.coverConfig?.textStyleOptions || {}),
              },
            }
          : current.coverConfig,
        updatedAt: new Date().toISOString(),
      };
      drafts[idx] = next;
      await saveDrafts(drafts);
      return sendJson(res, 200, await enrichDraft(next));
    }

    if (!action && method === 'DELETE') {
      drafts.splice(idx, 1);
      await saveDrafts(drafts);
      return sendJson(res, 200, { deleted: true });
    }

    // 上传底图或新增配图
    if (action === 'upload-image' && method === 'POST') {
      const body = await readBodyJson(req);
      const saved = saveBase64DataUrl(body.dataUrl, body.role === 'extra' ? 'extra' : 'base');
      await writeFile(saved.filePath, saved.buffer);
      const draft = drafts[idx];
      if (body.role === 'extra') {
        draft.extraImages = Array.isArray(draft.extraImages) ? draft.extraImages : [];
        draft.extraImages.push({
          id: createId('img'),
          filePath: saved.relPath,
          url: saved.publicUrl,
          caption: String(body.caption || '').trim(),
        });
      } else {
        draft.baseImagePath = saved.relPath;
        draft.baseImageUrl = saved.publicUrl;
        await renderDraftCover(draft);
      }
      draft.updatedAt = new Date().toISOString();
      await saveDrafts(drafts);
      return sendJson(res, 200, await enrichDraft(draft));
    }

    // 删除某张附加配图
    if (action === 'remove-extra-image' && method === 'POST') {
      const body = await readBodyJson(req);
      const draft = drafts[idx];
      draft.extraImages = (draft.extraImages || []).filter((img) => img.id !== body.imageId);
      draft.updatedAt = new Date().toISOString();
      await saveDrafts(drafts);
      return sendJson(res, 200, await enrichDraft(draft));
    }

    // 实时渲染当前封面
    if (action === 'render-cover' && method === 'POST') {
      const body = await readBodyJson(req);
      const draft = drafts[idx];
      if (body.title !== undefined) draft.title = String(body.title);
      if (body.coverConfig) {
        draft.coverConfig = {
          ...(draft.coverConfig || {}),
          ...body.coverConfig,
          textStyleOptions: {
            ...(draft.coverConfig?.textStyleOptions || {}),
            ...(body.coverConfig?.textStyleOptions || {}),
          },
        };
      }
      await renderDraftCover(draft);
      draft.updatedAt = new Date().toISOString();
      await saveDrafts(drafts);
      return sendJson(res, 200, await enrichDraft(draft));
    }

    // 一键生成全部 6 套版式对比预览（5套叠字+1套纯图）
    if (action === 'render-previews' && method === 'POST') {
      const body = await readBodyJson(req);
      const draft = drafts[idx];
      if (body.coverConfig) {
        draft.coverConfig = {
          ...(draft.coverConfig || {}),
          ...body.coverConfig,
          textStyleOptions: {
            ...(draft.coverConfig?.textStyleOptions || {}),
            ...(body.coverConfig?.textStyleOptions || {}),
          },
        };
      }
      const track = await getTrackById(draft.trackId);
      const previews = await renderAllStylePreviews(
        draft.id,
        {
          ...(draft.coverConfig || {}),
          title: draft.title,
          coverTitle: draft.coverConfig?.coverTitle || draft.title,
          bodyText: draft.body || '',
          imagePath: draft.baseImagePath || '',
          extraImagePaths: (draft.extraImages || []).map((img) => img.filePath).filter(Boolean),
        },
        track,
      );
      draft.previewStyles = previews;
      await renderDraftCover(draft);
      draft.updatedAt = new Date().toISOString();
      await saveDrafts(drafts);
      return sendJson(res, 200, await enrichDraft(draft));
    }

    // 重新生成 Agent 派单任务包
    if (action === 'agent-task' && method === 'POST') {
      const draft = drafts[idx];
      const materials = await getMaterials();
      const material = materials.find((m) => m.id === draft.materialId) || null;
      const track = await getTrackById(draft.trackId);
      draft.agentTask = await createAgentTaskPackage({ material, draft, track });
      draft.updatedAt = new Date().toISOString();
      await saveDrafts(drafts);
      return sendJson(res, 200, await enrichDraft(draft));
    }

    // 同步 Agent 回写的 result.json 或直接通过 API 回写结果
    if (action === 'sync-agent-result' && method === 'POST') {
      const body = await readBodyJson(req);
      let data = body && body.title ? body : null;
      if (!data) {
        const loaded = await readAgentResultForDraft(id);
        if (!loaded) {
          return sendJson(res, 404, {
            error: '尚未检测到 Agent 回写结果文件，请先将派单指令发给对话中的 Agent 完成创作',
          });
        }
        data = loaded.data;
      }

      const draft = drafts[idx];
      if (data.title) draft.title = String(data.title).trim();
      if (Array.isArray(data.titleCandidates)) draft.titleCandidates = data.titleCandidates;
      if (data.body) draft.body = String(data.body).trim();
      if (data.mode) draft.mode = data.mode;
      if (data.emotion) draft.emotion = data.emotion;
      if (Array.isArray(data.keywords)) draft.keywords = data.keywords;
      if (Array.isArray(data.commentHooks)) {
        draft.commentHooks = data.commentHooks.map((c) => String(c || '').trim()).filter(Boolean);
      }
      if (data.breakdownAnalysis) draft.breakdownAnalysis = data.breakdownAnalysis;
      if (data.coverConfig) {
        draft.coverConfig = {
          ...(draft.coverConfig || {}),
          ...data.coverConfig,
          coverTitle: data.coverConfig.coverTitle || draft.title,
        };
      } else {
        draft.coverConfig = { ...(draft.coverConfig || {}), coverTitle: draft.title };
      }

      if (data.baseImagePath) {
        try {
          const copied = await copyAssetToUploads(data.baseImagePath, 'agent-base');
          draft.baseImagePath = copied.filePath;
          draft.baseImageUrl = copied.publicUrl;
        } catch (error) {
          return sendJson(res, 400, {
            error: `底图路径校验失败（仅允许 uploads/ 或 tasks/ 授权目录内的相对路径，禁止绝对路径、..、链接与符号链接）：${error.message}`,
          });
        }
      }

      if (Array.isArray(data.extraImagePaths) && data.extraImagePaths.length > 0) {
        const nextExtras = [];
        for (const p of data.extraImagePaths) {
          try {
            const copied = await copyAssetToUploads(p, 'agent-extra');
            nextExtras.push({ id: createId('img'), filePath: copied.filePath, url: copied.publicUrl, caption: '' });
          } catch (error) {
            return sendJson(res, 400, {
              error: `附加配图路径校验失败（仅允许 uploads/ 或 tasks/ 授权目录内的相对路径，禁止绝对路径、..、链接与符号链接）：${error.message}`,
            });
          }
        }
        draft.extraImages = nextExtras;
      }

      draft.status = 'pending_review';
      if (draft.baseImagePath || draft.title) {
        await renderDraftCover(draft);
      }
      draft.updatedAt = new Date().toISOString();
      await saveDrafts(drafts);

      if (draft.materialId) {
        const materials = await getMaterials();
        const mIdx = materials.findIndex((m) => m.id === draft.materialId);
        if (mIdx !== -1) {
          materials[mIdx].status = 'done';
          materials[mIdx].updatedAt = draft.updatedAt;
          await saveMaterials(materials);
        }
      }

      return sendJson(res, 200, await enrichDraft(draft));
    }

    // 推送到微信公众号草稿箱（贴图号 / 图片消息）
    if (action === 'push-wechat' && method === 'POST') {
      const body = await readBodyJson(req);
      const draft = drafts[idx];
      const track = await getTrackById(draft.trackId);
      const validation = validateDraft(draft, track);
      if (!validation.passed && !body.force) {
        return sendJson(res, 400, {
          error: `合规质检未通过：${validation.errors.map((e) => e.message).join('；')}`,
          validation,
        });
      }

      // 确保封面完成图已最新渲染
      if (!draft.renderedCoverPath) {
        await renderDraftCover(draft);
      }

      const settings = await getSettings();
      const account =
        settings.wechatAccounts.find((a) => a.id === body.accountId) ||
        settings.wechatAccounts.find((a) => a.trackId === draft.trackId) ||
        settings.wechatAccounts[0];

      if (!account || !account.appId || !account.appSecret) {
        return sendJson(res, 400, {
          error: '尚未配置微信公众号 AppID / AppSecret，请先到“系统设置”完成配置后再推送',
        });
      }

      const imagePaths = [
        draft.renderedCoverPath || draft.baseImagePath,
        ...(draft.extraImages || []).map((img) => img.filePath),
      ].filter(Boolean);

      try {
        const pushRes = await pushNewspicDraft({
          account,
          title: draft.title,
          content: draft.body,
          imagePaths,
        });

        draft.status = 'pushed';
        draft.publishInfo = {
          accountId: account.id,
          accountName: account.name,
          draftMediaId: pushRes.draftMediaId,
          imageCount: imagePaths.length,
          pushedAt: pushRes.pushedAt,
        };
        draft.updatedAt = pushRes.pushedAt;
        await saveDrafts(drafts);

        await appendPublishLog({
          draftId: draft.id,
          title: draft.title,
          trackId: draft.trackId,
          accountName: account.name,
          status: 'success',
          draftMediaId: pushRes.draftMediaId,
          imageCount: imagePaths.length,
          message: `已推送至「${account.name}」贴图号草稿箱（media_id: ${pushRes.draftMediaId}）`,
        });

        return sendJson(res, 200, {
          ok: true,
          draft: await enrichDraft(draft),
          pushResult: pushRes,
        });
      } catch (error) {
        await appendPublishLog({
          draftId: draft.id,
          title: draft.title,
          trackId: draft.trackId,
          accountName: account.name,
          status: 'failed',
          message: error.message,
        });
        return sendJson(res, 502, { error: error.message });
      }
    }

    // 导出本地交付文件夹
    if (action === 'export-pack' && method === 'POST') {
      const draft = drafts[idx];
      if (!draft.renderedCoverPath) {
        await renderDraftCover(draft);
      }
      const safeId = assertSafeId(draft.id, 'draftId');
      const safeTitle = String(draft.title || safeId).replace(/[\\/:*?"<>|]/g, '_').slice(0, 30);
      const exportDir = join(EXPORTS_DIR, `${safeId}-${safeTitle}`);
      await mkdir(exportDir, { recursive: true });
      const textDoc = [
        `标题（${Array.from(draft.title || '').length}字）：`,
        draft.title,
        '',
        '正文：',
        draft.body,
        '',
        '候选标题：',
        ...(draft.titleCandidates || []).map((c, i) => `${i + 1}. ${c}`),
        ...(Array.isArray(draft.commentHooks) && draft.commentHooks.length > 0
          ? ['', '评论区自然首评参考（助力跨过3条评论广告门槛）：', ...draft.commentHooks.map((c, i) => `${i + 1}. ${c}`)]
          : []),
      ].join('\n');
      await writeFile(join(exportDir, '文案.txt'), textDoc, 'utf8');
      if (draft.renderedCoverPath) {
        const safeCover = await resolveAuthorizedDataAsset(draft.renderedCoverPath, {
          allowedSubdirs: ['renders', 'uploads'],
          defaultSubdir: 'renders',
          allowedExtensions: ALLOWED_IMAGE_EXTS,
        });
        await copyFile(safeCover.fullPath, join(exportDir, '01-封面完成图.png'));
      }
      for (let i = 0; i < (draft.extraImages || []).length; i += 1) {
        const img = draft.extraImages[i];
        const safeImg = await resolveAuthorizedDataAsset(img.filePath, {
          allowedSubdirs: ['uploads', 'tasks', 'renders'],
          defaultSubdir: 'uploads',
          allowedExtensions: ALLOWED_IMAGE_EXTS,
        });
        const ext = extname(safeImg.fullPath) || '.png';
        await copyFile(safeImg.fullPath, join(exportDir, `${String(i + 2).padStart(2, '0')}-配图${ext}`));
      }
      return sendJson(res, 200, { ok: true, exportDir });
    }
  }

  // 10. 系统设置与公众号测试
  if (method === 'PUT' && path === '/api/settings') {
    const body = await readBodyJson(req);
    const current = await getSettings();
    // 保留未重新输入的已有 AppSecret
    if (Array.isArray(body.wechatAccounts)) {
      const prevMap = new Map(current.wechatAccounts.map((a) => [a.id, a]));
      body.wechatAccounts = body.wechatAccounts.map((acc) => {
        const prev = prevMap.get(acc.id);
        return {
          ...acc,
          appSecret: acc.appSecret && !acc.appSecret.includes('****')
            ? acc.appSecret.trim()
            : prev?.appSecret || '',
        };
      });
    }
    const saved = await saveSettings(body);
    return sendJson(res, 200, { ok: true, settings: saved });
  }

  if (method === 'POST' && path === '/api/wechat/test') {
    const body = await readBodyJson(req);
    const settings = await getSettings();
    const existing = settings.wechatAccounts.find((a) => a.id === body.accountId);
    const account = {
      appId: String(body.appId || existing?.appId || '').trim(),
      appSecret:
        body.appSecret && !String(body.appSecret).includes('****')
          ? String(body.appSecret).trim()
          : existing?.appSecret || '',
    };
    const result = await testWechatAccount(account);
    if (existing) {
      existing.lastTestedAt = result.testedAt;
      existing.lastTestStatus = result.draftPermission.note;
      await saveSettings({ wechatAccounts: settings.wechatAccounts });
    }
    return sendJson(res, 200, result);
  }

  return sendJson(res, 404, { error: `未找到接口：${method} ${path}` });
}

function openBrowserSafe(url) {
  if (process.env.OPEN_BROWSER !== '1') return;
  if (!/^http:\/\/127\.0\.0\.1:\d{2,5}$/u.test(url)) return;
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

function listenWithFallback(server, startPort, maxAttempts = 10) {
  return new Promise((resolvePort, rejectPort) => {
    let current = startPort;
    const tryListen = () => {
      const onError = (err) => {
        if (err.code === 'EADDRINUSE' && current < startPort + maxAttempts - 1) {
          console.log(`[提示] 端口 ${current} 已被占用，自动尝试 ${current + 1}...`);
          current += 1;
          tryListen();
        } else {
          rejectPort(err);
        }
      };
      server.once('error', onError);
      server.listen(current, '127.0.0.1', () => {
        server.off('error', onError);
        resolvePort(current);
      });
    };
    tryListen();
  });
}

async function startServer() {
  await ensureWorkbenchDirs();
  const settings = await getSettings();
  const preferredPort = Number(process.env.PORT || settings.port || 3789);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
        return;
      }
      if (url.pathname.startsWith('/data/')) {
        await serveFileSafe(res, DATA_DIR, url.pathname.slice('/data/'.length));
        return;
      }
      const target = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      await serveFileSafe(res, PUBLIC_DIR, target);
    } catch (error) {
      console.error('[Server Error]', error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: error.message || '服务器内部错误' });
      }
    }
  });

  const activePort = await listenWithFallback(server, preferredPort, 10);
  const accessUrl = `http://127.0.0.1:${activePort}`;
  console.log(`\n================================================`);
  console.log(`  微信贴图号全流程本地工作台已启动`);
  console.log(`  访问地址：${accessUrl}`);
  console.log(`================================================\n`);
  openBrowserSafe(accessUrl);

  // 每 5 分钟检查一次定时热点采集计划
  autoCollectTimer = setInterval(() => {
    runAutoCollectIfDue(false);
  }, 5 * 60_000);
  autoCollectTimer.unref();
}

startServer().catch((err) => {
  console.error('工作台启动失败：', err);
  process.exit(1);
});
