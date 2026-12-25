import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { LEGACY_OUTPUT_ROOT, RULES_ROOT, TASKS_DIR, UPLOADS_DIR } from './paths.mjs';
import {
  ALLOWED_IMAGE_EXTS,
  assertSafeId,
  resolveAuthorizedDataAsset,
  resolveWithinBase,
} from './safe-path.mjs';
import { createId } from './store.mjs';
import { getTrackById } from './tracks.mjs';

export async function createAgentTaskPackage({ material, draft, track }) {
  const safeDraftId = assertSafeId(draft.id, 'draftId');
  const trackProfile = track || (await getTrackById(draft.trackId || material?.trackId));
  await mkdir(TASKS_DIR, { recursive: true });
  await mkdir(UPLOADS_DIR, { recursive: true });

  const taskPath = join(TASKS_DIR, `${safeDraftId}.task.json`);
  const resultPath = join(TASKS_DIR, `${safeDraftId}.result.json`);
  const baseImageRelPath = `uploads/${safeDraftId}-base.jpg`;
  const baseImageOutPath = join(UPLOADS_DIR, `${safeDraftId}-base.jpg`);

  const taskPayload = {
    schemaVersion: 1,
    draftId: safeDraftId,
    materialId: material?.id || draft.materialId || '',
    createdAt: new Date().toISOString(),
    track: {
      trackId: trackProfile.trackId,
      skillName: trackProfile.skillName,
      trackName: trackProfile.trackName,
      skillPath: trackProfile.skillPath,
      profilePath: trackProfile.profilePath,
      handbookMeta: trackProfile.handbookMeta || null,
    },
    universalBottomLines: [
      '底线1：图和经历必须是自己的或拿到明确授权；严禁在禁AI赛道生成AI假实拍图。',
      '底线2：文案写图里看得见的具体细节，少用“绝了”“震惊”等浮夸词；禁止硬性催评/强迫互动句（如“觉得对的扣1/点赞转发”）。',
      '底线3：政策、健康、收入、新闻查不到权威出处就不写，必须注明事实边界。',
      '底线4：强视觉反差题材（奇葩/萌宠/怀旧等）优先用一句话神评（one-liner），不逐项复读图片画面。',
    ],
    rules: [
      join(RULES_ROOT, 'wechat-tietu-title-limit.md'),
      join(RULES_ROOT, 'no-corner-badge.md'),
    ],
    sourceMaterial: {
      title: material?.title || draft.title || '',
      summary: material?.summary || '',
      content: material?.content || '',
      url: material?.url || '',
      sourceName: material?.sourceName || '',
      coverUrl: material?.coverUrl || '',
      localImagePath: material?.localImagePath || '',
      notes: material?.notes || '',
    },
    expectedOutputs: {
      resultJsonPath: `tasks/${safeDraftId}.result.json`,
      suggestedBaseImagePath: baseImageRelPath,
      resultJsonSchema: {
        title: '最终标题（严格 <= 20 字符）',
        titleCandidates: ['5~6条候选标题，每条严格 <= 20 字符'],
        body: '贴图号正文（按赛道规范去AI味、有具体生活细节；强视觉题材可用 one-liner 一句话自然吐槽，勿复读画面、勿写硬催互动句）',
        mode: 'standard、story 或 one-liner（一句话神评模式，12~65字）',
        emotion: '主情绪关键词',
        keywords: ['3~6个具体关键词'],
        commentHooks: ['2~3条自然、非强迫、好接话的评论区首评/讨论切入点（助力贴图号跨过3条评论广告展示门槛）'],
        baseImagePath: '无字3:4竖版底图相对路径（仅限 uploads/ 或 tasks/ 授权目录内，如 uploads/xxx.jpg；若选用 handwritten-note 手写金句卡可留空）',
        extraImagePaths: ['可选：第2~N张配图相对路径数组（仅限 uploads/ 或 tasks/ 授权目录内）'],
        coverConfig: {
          overlayMode: 'title 或 none',
          textStyle: 'top-gradient | white-bars | outlined-center | keyword-accent | note-card | handwritten-note | knowledge-card | stacked-tags | none',
          palette: 'slate | market | clay | leaf',
          coverTitle: '与最终标题一致，可用 \\n 控制自然断句（stacked-tags 可用换行或｜拆2~3条判断）',
          subtitle: '可选副标题（knowledge-card 中作底部单句解读；handwritten-note 中作手写正文）',
          aiSceneLabel: '布尔值，默认 false；仅当底图为 AI 示意画面时设为 true',
        },
        breakdownAnalysis: {
          angle: '切入角度',
          titleStructure: '标题结构',
          emotionLanding: '情绪落点',
          factBoundary: '事实边界说明',
          imageStrategy: '配图策略',
        },
      },
    },
  };

  await writeFile(taskPath, JSON.stringify(taskPayload, null, 2) + '\n', 'utf8');

  const meta = trackProfile.handbookMeta || {};
  const imageInstruction =
    meta.aiImagePolicy === 'forbid_ai'
      ? `3. 【本赛道严禁 AI 假实拍图！】只完成文案创作、事实核验与实拍/选图建议，不要调用生图工具伪造实拍图（${meta.aiImageRule || '由作者本人上传实拍图'}）。`
      : meta.aiImagePolicy === 'real_first_no_fake'
        ? `3. 创作文案（标题、5~6个候选标题、正文、分析拆解）；本赛道优先真实素材（${meta.aiImageRule || ''}），仅在需要纯背景示意且不冒充真实证据时生成无字底图保存到工作台 data/${baseImageRelPath}，并在 result.json 中填写相对路径 "${baseImageRelPath}"。`
        : `3. 创作文案（标题、5~6个候选标题、正文、分析拆解），并生成 1 张 3:4 竖版无字示意底图保存到工作台 data/${baseImageRelPath}（不要在底图生成任何中文或角标），并在 result.json 的 baseImagePath 中填写相对路径 "${baseImageRelPath}"。`;

  const prompt = [
    `请帮我完成微信贴图号工作台的创作任务（草稿 ID：${safeDraftId}，赛道：${trackProfile.trackName}）：`,
    `1. 先读取任务单：data/tasks/${safeDraftId}.task.json`,
    `2. 严格按对应赛道技能 ${trackProfile.skillName}、工作台底线（最终标题和全部候选标题 <= 20 字符；实拍图零角标；禁止“绝了/震惊”和“觉得对的扣1/转发给家人”等强迫互动低质句；政策健康收入新闻无出处不写）完成创作，并附上 2~3 条自然可接话的 commentHooks 首评切入点。`,
    meta.writingGuide ? `   - 本赛道写法要点：${meta.writingGuide}` : '',
    meta.redlines ? `   - 本赛道红线：${meta.redlines}` : '',
    imageInstruction,
    `4. 将最终结构化结果写入：data/tasks/${safeDraftId}.result.json（所有图片路径仅填 uploads/ 或 tasks/ 内的相对路径，禁止绝对路径、.. 或链接）。`,
    `写完后告诉我即可，我会回工作台一键同步并预览封面版式、核验底线后推送微信草稿箱。`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    taskPath: `tasks/${safeDraftId}.task.json`,
    resultPath: `tasks/${safeDraftId}.result.json`,
    baseImageOutPath: baseImageRelPath,
    prompt,
    localAbsoluteHint: baseImageOutPath,
  };
}

export async function readAgentResultForDraft(draftId) {
  const safeDraftId = assertSafeId(draftId, 'draftId');
  try {
    const checked = await resolveWithinBase(TASKS_DIR, `${safeDraftId}.result.json`, {
      allowedExtensions: new Set(['.json']),
      mustBeFile: true,
    });
    const raw = await readFile(checked.fullPath, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, ''));
    return { resultPath: `tasks/${checked.relPath}`, data: parsed };
  } catch {
    return null;
  }
}

/**
 * 仅允许从工作台授权目录（data/uploads 或 data/tasks）内复制非符号链接图片到 data/uploads，
 * 严格拒绝绝对路径、`..` 穿越、外部链接与符号链接。
 */
export async function copyAssetToUploads(sourceRelPath, prefix = 'img') {
  const checked = await resolveAuthorizedDataAsset(sourceRelPath, {
    allowedSubdirs: ['uploads', 'tasks'],
    defaultSubdir: 'uploads',
    allowedExtensions: ALLOWED_IMAGE_EXTS,
  });

  const ext = extname(checked.fullPath).toLowerCase() || '.png';
  const fileName = `${createId(prefix)}${ext}`;
  const target = join(UPLOADS_DIR, fileName);
  await mkdir(UPLOADS_DIR, { recursive: true });
  await copyFile(checked.fullPath, target);
  return {
    filePath: `uploads/${fileName}`,
    publicUrl: `/data/uploads/${fileName}`,
  };
}

/**
 * 仅用于从工作台受控 legacy-output 目录内导入历史相对路径图片（同样拒绝绝对路径、`..` 与符号链接）。
 */
export async function copyLegacyAssetToUploads(legacyRelPath, prefix = 'legacy-base') {
  const checked = await resolveWithinBase(LEGACY_OUTPUT_ROOT, legacyRelPath, {
    allowedExtensions: ALLOWED_IMAGE_EXTS,
    mustBeFile: true,
  });

  const ext = extname(checked.fullPath).toLowerCase() || '.png';
  const fileName = `${createId(prefix)}${ext}`;
  const target = join(UPLOADS_DIR, fileName);
  await mkdir(UPLOADS_DIR, { recursive: true });
  await copyFile(checked.fullPath, target);
  return {
    filePath: `uploads/${fileName}`,
    publicUrl: `/data/uploads/${fileName}`,
  };
}
