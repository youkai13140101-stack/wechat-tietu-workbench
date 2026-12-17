import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { RULES_ROOT, TASKS_DIR, UPLOADS_DIR } from './paths.mjs';
import { createId } from './store.mjs';
import { getTrackById } from './tracks.mjs';

export async function createAgentTaskPackage({ material, draft, track }) {
  const trackProfile = track || (await getTrackById(draft.trackId || material?.trackId));
  await mkdir(TASKS_DIR, { recursive: true });

  const taskPath = join(TASKS_DIR, `${draft.id}.task.json`);
  const resultPath = join(TASKS_DIR, `${draft.id}.result.json`);
  const baseImageOutPath = join(UPLOADS_DIR, `${draft.id}-base.jpg`);

  const taskPayload = {
    schemaVersion: 1,
    draftId: draft.id,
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
      '底线2：文案写图里看得见的具体细节，少用“绝了”“震惊”等浮夸词。',
      '底线3：政策、健康、收入、新闻查不到权威出处就不写，必须注明事实边界。',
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
      resultJsonPath: resultPath,
      suggestedBaseImagePath: baseImageOutPath,
      resultJsonSchema: {
        title: '最终标题（严格 <= 20 字符）',
        titleCandidates: ['5~6条候选标题，每条严格 <= 20 字符'],
        body: '贴图号正文（按赛道规范去AI味、有具体生活细节）',
        mode: 'standard 或 story',
        emotion: '主情绪关键词',
        keywords: ['3~6个具体关键词'],
        baseImagePath: '无字3:4竖版底图绝对路径（严禁底图含中文或水印）',
        extraImagePaths: ['可选：第2~N张配图绝对路径数组'],
        coverConfig: {
          overlayMode: 'title 或 none',
          textStyle: 'top-gradient | white-bars | outlined-center | keyword-accent | note-card',
          palette: 'slate | market | clay | leaf',
          coverTitle: '与最终标题一致，可用 \\n 控制自然断句',
          subtitle: '可选副标题（通常留空）',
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
        ? `3. 创作文案（标题、5~6个候选标题、正文、分析拆解）；本赛道优先真实素材（${meta.aiImageRule || ''}），仅在需要纯背景示意且不冒充真实证据时生成无字底图保存到：${baseImageOutPath}。`
        : `3. 创作文案（标题、5~6个候选标题、正文、分析拆解），并生成 1 张 3:4 竖版无字示意底图保存到：${baseImageOutPath}（不要在底图生成任何中文或角标；若适合拼图也可提示我补充生活照）。`;

  const prompt = [
    `请帮我完成微信贴图号工作台的创作任务（草稿 ID：${draft.id}，赛道：${trackProfile.trackName}）：`,
    `1. 先读取任务单：${taskPath}`,
    `2. 严格按对应赛道技能 ${trackProfile.skillPath}、工作区两条规则（最终标题和全部候选标题 <= 20 字符；封面绝无角标/水印）以及手册三条通用底线（图与经历真实授权、不用绝了/震惊、政策健康收入新闻无出处不写）完成创作。`,
    meta.writingGuide ? `   - 本赛道写法要点：${meta.writingGuide}` : '',
    meta.redlines ? `   - 本赛道红线：${meta.redlines}` : '',
    imageInstruction,
    `4. 将最终结构化结果写入：${resultPath}`,
    `写完后告诉我即可，我会回工作台一键同步并预览封面版式、核验底线后推送微信草稿箱。`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    taskPath,
    resultPath,
    baseImageOutPath,
    prompt,
  };
}

async function fileExists(p) {
  if (!p) return false;
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export async function readAgentResultForDraft(draftId) {
  const resultPath = join(TASKS_DIR, `${draftId}.result.json`);
  if (!(await fileExists(resultPath))) {
    return null;
  }
  const raw = await readFile(resultPath, 'utf8');
  const parsed = JSON.parse(raw.replace(/^\uFEFF/u, ''));
  return { resultPath, data: parsed };
}

export async function copyAssetToUploads(sourcePath, prefix = 'img') {
  const resolved = resolve(sourcePath);
  const ext = extname(resolved).toLowerCase() || '.png';
  const fileName = `${createId(prefix)}${ext}`;
  const target = join(UPLOADS_DIR, fileName);
  await mkdir(UPLOADS_DIR, { recursive: true });
  await copyFile(resolved, target);
  return {
    filePath: target,
    publicUrl: `/data/uploads/${fileName}`,
  };
}
