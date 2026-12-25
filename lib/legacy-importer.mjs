import { readdir, readFile } from 'node:fs/promises';
import { LEGACY_OUTPUT_ROOT } from './paths.mjs';
import { resolveWithinBase } from './safe-path.mjs';
import { createId } from './store.mjs';
import { copyLegacyAssetToUploads } from './agent-bridge.mjs';

function inferTrackId(folderName) {
  if (folderName.includes('women-growth')) return 'women-growth';
  if (folderName.includes('marriage-family')) return 'marriage-family';
  return 'marriage-family';
}

export async function importLegacyOutputs(existingDrafts = []) {
  const imported = [];
  const existingKeys = new Set(existingDrafts.map((d) => d.legacySourceKey).filter(Boolean));

  let entries = [];
  try {
    entries = await readdir(LEGACY_OUTPUT_ROOT, { withFileTypes: true });
  } catch {
    return imported;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('tietu-')) continue;
    const legacyKey = `output/${entry.name}`;
    if (existingKeys.has(legacyKey)) continue;

    const postCandidates = ['post-output.json', 'output.json'];
    let postJson = null;
    for (const f of postCandidates) {
      try {
        const checked = await resolveWithinBase(LEGACY_OUTPUT_ROOT, `${entry.name}/${f}`, {
          allowedExtensions: new Set(['.json']),
          mustBeFile: true,
        });
        postJson = JSON.parse((await readFile(checked.fullPath, 'utf8')).replace(/^\uFEFF/u, ''));
        break;
      } catch {
        // 跳过不存在或损坏的 JSON
      }
    }
    if (!postJson) continue;

    const baseCandidates = ['base-cover.jpg', 'base-cover.png', 'bg_no_text.jpg', 'bg_no_text.png'];
    let baseAsset = null;
    for (const f of baseCandidates) {
      try {
        baseAsset = await copyLegacyAssetToUploads(`${entry.name}/${f}`, 'legacy-base');
        break;
      } catch {
        // 跳过不存在的图片候选
      }
    }

    const coverJsonCandidates = ['cover-final.json', 'cover.json'];
    let coverJson = {};
    for (const f of coverJsonCandidates) {
      try {
        const checked = await resolveWithinBase(LEGACY_OUTPUT_ROOT, `${entry.name}/${f}`, {
          allowedExtensions: new Set(['.json']),
          mustBeFile: true,
        });
        coverJson = JSON.parse((await readFile(checked.fullPath, 'utf8')).replace(/^\uFEFF/u, ''));
        break;
      } catch {
        // 忽略
      }
    }

    const now = new Date().toISOString();
    const trackId = inferTrackId(entry.name);
    const title = String(postJson.title || entry.name).trim();
    const draft = {
      id: createId('drf'),
      legacySourceKey: legacyKey,
      materialId: '',
      trackId,
      mode: postJson.mode || 'standard',
      status: 'pending_review',
      title,
      titleCandidates: Array.isArray(postJson.titleCandidates) ? postJson.titleCandidates : [title],
      body: String(postJson.body || '').trim(),
      emotion: postJson.emotion || '',
      keywords: Array.isArray(postJson.keywords) ? postJson.keywords : [],
      sourceSummary: postJson.sourceBasis?.reported?.[0] || `从历史目录 ${legacyKey} 导入`,
      breakdownAnalysis: postJson.breakdownAnalysis || {},
      baseImagePath: baseAsset?.filePath || '',
      baseImageUrl: baseAsset?.publicUrl || '',
      extraImages: [],
      coverConfig: {
        overlayMode: coverJson.overlayMode || 'title',
        textStyle: coverJson.textStyle || 'top-gradient',
        palette: coverJson.palette || 'slate',
        coverTitle: String(coverJson.title || title).trim(),
        subtitle: String(coverJson.subtitle || '').trim(),
        textStyleOptions: {
          placement: coverJson.textStyleOptions?.placement || '',
          align: coverJson.textStyleOptions?.align || '',
          fontScale: coverJson.textStyleOptions?.fontScale || 1,
          titleColor: coverJson.textStyleOptions?.titleColor || '',
          accentColor: coverJson.textStyleOptions?.accentColor || '',
          cardColor: coverJson.textStyleOptions?.cardColor || '',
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

    imported.push(draft);
  }

  return imported;
}
