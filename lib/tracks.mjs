import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SKILLS_ROOT } from './paths.mjs';

export const DEFAULT_PALETTES = {
  slate: { backgroundStart: '#20292D', backgroundEnd: '#66777A', accent: '#E7B663', text: '#FAF7EF', muted: '#D6DFDE' },
  market: { backgroundStart: '#26343A', backgroundEnd: '#64706E', accent: '#F2B84B', text: '#FFF9ED', muted: '#DCE7DE' },
  clay: { backgroundStart: '#44261D', backgroundEnd: '#9C6044', accent: '#F1C36C', text: '#FFF8E8', muted: '#EFD4B7' },
  leaf: { backgroundStart: '#263B2D', backgroundEnd: '#70865A', accent: '#F5C85A', text: '#FAF7E9', muted: '#D9E2C7' },
};

export const BASE_AI_TONE = {
  blockedPatterns: [
    { label: '真正……从来不是……而是……的绝对化模板', pattern: '真正[^。！？\\n]{0,28}从来不是[^。！？\\n]{0,60}而是' },
    { label: '不仅是……更是……的整齐升华', pattern: '不仅是[^。！？\\n]{0,32}更是' },
  ],
  warningPatterns: [
    { label: '模板祝福或空洞治愈', pattern: '(?:愿(?:你|我们|每个|每一个|所有人)|治愈了?所有|温柔了?时光)' },
    { label: '绝对化鸡汤口号', pattern: '(?:顶级清醒|人间清醒天花板|一辈子受用|一定要转发给)' },
  ],
};

const BUILTIN_PROTECTED_SKILLS = new Set(['tietu-marriage-family', 'tietu-women-growth']);

const FALLBACK_TRACKS = [
  {
    trackId: 'marriage-family',
    skillName: 'tietu-marriage-family',
    trackName: '贴图号·婚姻家庭',
    shortName: '婚姻家庭',
    skillPath: join(SKILLS_ROOT, 'tietu-marriage-family', 'SKILL.md'),
    persona: {
      age: 42,
      gender: '女性',
      identity: '社区行政文员，结婚17年，家有初中孩子',
      values: ['尊重具体处境', '不制造性别对立', '事实与感受分开'],
    },
    body: {
      absoluteMaxChineseChars: 1000,
      modes: {
        standard: { label: '标准模式', minChineseChars: 80, preferredMinChineseChars: 200, preferredMaxChineseChars: 300 },
        story: { label: '故事模式', minChineseChars: 80, preferredMinChineseChars: 600, preferredMaxChineseChars: 900 },
      },
    },
    cover: {
      width: 1200,
      height: 1600,
      defaultPalette: 'slate',
      palettes: DEFAULT_PALETTES,
    },
    aiTone: BASE_AI_TONE,
    contentRisks: { blockedPatterns: [], warningPatterns: [] },
    isCustomEditable: false,
  },
];

let cachedTracks = null;
let cachedAt = 0;

export function invalidateTracksCache() {
  cachedTracks = null;
  cachedAt = 0;
}

export async function loadTracks(force = false) {
  if (!force && cachedTracks && Date.now() - cachedAt < 15_000) {
    return cachedTracks;
  }
  const tracks = [];
  try {
    const entries = await readdir(SKILLS_ROOT, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.name.startsWith('tietu-')) continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const profilePath = join(SKILLS_ROOT, entry.name, 'assets', 'track-profile.json');
      try {
        const raw = await readFile(profilePath, 'utf8');
        const profile = JSON.parse(raw.replace(/^\uFEFF/u, ''));
        const trackName = profile.trackName || entry.name;
        const skillName = profile.skillName || entry.name;
        tracks.push({
          ...profile,
          trackId: profile.trackId || entry.name.replace(/^tietu-/, ''),
          skillName,
          trackName,
          shortName: trackName.replace(/^贴图号[·・\-]\s*/u, ''),
          skillDir: join(SKILLS_ROOT, entry.name),
          skillPath: join(SKILLS_ROOT, entry.name, 'SKILL.md'),
          profilePath,
          isProtected: BUILTIN_PROTECTED_SKILLS.has(skillName),
          isCustomEditable: !BUILTIN_PROTECTED_SKILLS.has(skillName),
        });
      } catch {
        // 忽略未包含完整 track-profile.json 的目录
      }
    }
  } catch {
    // 目录不存在时走兜底赛道
  }

  tracks.sort((a, b) => {
    const order = [
      'social-livelihood',
      'nostalgia-memory',
      'curious-finds',
      'film-entertainment',
      'pets-cute',
      'midlife-real',
      'health-wellness',
      'food-specialty',
      'marriage-family',
      'women-growth',
      'home-gardening',
      'rural-agriculture',
      'senior-life',
      'career-money',
      'mature-emotions',
      'book-cognition',
    ];
    const ia = order.indexOf(a.trackId);
    const ib = order.indexOf(b.trackId);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.shortName.localeCompare(b.shortName, 'zh-CN');
  });

  cachedTracks = tracks.length > 0 ? tracks : structuredClone(FALLBACK_TRACKS);
  cachedAt = Date.now();
  return cachedTracks;
}

export async function getTrackById(trackId) {
  const tracks = await loadTracks();
  return tracks.find((item) => item.trackId === trackId || item.skillName === trackId) || tracks[0];
}

export function sanitizeTrackId(rawId) {
  const cleaned = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/^tietu-/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 36) {
    throw new Error('赛道标识（ID）需为 2~36 位小写英文字母、数字或连字符，例如 parenting-edu');
  }
  return cleaned;
}

export async function createOrUpdateTrackSkill(input) {
  const trackId = sanitizeTrackId(input.trackId);
  const skillName = `tietu-${trackId}`;
  if (BUILTIN_PROTECTED_SKILLS.has(skillName)) {
    throw new Error(`内置原版技能 ${skillName} 受保护，请勿覆盖；你可在设置中编辑其关键词或新建扩展赛道`);
  }

  const shortName = String(input.shortName || '').trim();
  if (!shortName) {
    throw new Error('赛道名称不能为空');
  }
  const trackName = shortName.startsWith('贴图号·') ? shortName : `贴图号·${shortName}`;
  const defaultPalette = DEFAULT_PALETTES[input.defaultPalette] ? input.defaultPalette : 'slate';
  const personaAge = Number(input.personaAge) || 38;
  const personaGender = String(input.personaGender || '通用').trim();
  const personaIdentity = String(input.personaIdentity || `${shortName}赛道真实生活观察者`).trim();
  const personaValues = Array.isArray(input.personaValues)
    ? input.personaValues.map((v) => String(v).trim()).filter(Boolean)
    : String(input.personaValues || '')
        .split(/[\n；;]/u)
        .map((v) => v.trim())
        .filter(Boolean);

  const prefMin = Math.max(80, Number(input.preferredMinChars) || 200);
  const prefMax = Math.max(prefMin + 40, Math.min(1000, Number(input.preferredMaxChars) || 320));
  const coreGoal = String(input.coreGoal || `围绕「${shortName}」领域真实具体的日常处境，输出有信息量、有人味、无AI腔的微信贴图号图文。`).trim();
  const scenes = String(input.scenes || '日常居家、通勤、社区、办公桌、消费与社交真实生活场景').trim();
  const visualRule = String(input.visualRule || '采用匿名纪实感自然光画面或生活物件示意，画面上方或指定区域预留标题留白，严禁底图生成任何中文或角标。').trim();
  const skillDesc = String(input.skillDesc || `Use when 创作、改写或审核贴图号「${shortName}」内容。`).trim();

  const contentRisks = input.contentRisks || {
    blockedPatterns: [],
    warningPatterns: [],
  };

  const skillDir = join(SKILLS_ROOT, skillName);
  const assetsDir = join(skillDir, 'assets');
  await mkdir(assetsDir, { recursive: true });

  const profile = {
    schemaVersion: 1,
    skillName,
    trackId,
    trackName,
    description: coreGoal,
    scenes,
    visualRule,
    handbookMeta: input.handbookMeta || {
      quadrant: input.quadrant || 'q4',
      quadrantLabel: input.quadrantLabel || '自定义扩展赛道',
      imageDifficulty: input.imageDifficulty || '中',
      hookPotential: input.hookPotential || '中',
      aiImagePolicy: input.aiImagePolicy || 'allow_labeled_ai',
      aiImageRule: visualRule,
      coverLayoutRecommendation: input.coverLayoutRecommendation || 'single',
      writingGuide: coreGoal,
      redlines: '遵守三条通用底线：图和经历本人或获授权；少用绝了震惊；政策健康收入新闻有出处再写。',
      monetization: input.monetization || '围绕垂直人群提供对应产品或服务',
      needsSourceCitation: Boolean(input.needsSourceCitation),
    },
    persona: {
      age: personaAge,
      gender: personaGender,
      identity: personaIdentity,
      values: personaValues.length > 0 ? personaValues : ['尊重事实边界', '拒绝空洞说教与AI腔', '提供具体生活细节'],
    },
    body: {
      countUnit: 'CJK ideographs',
      absoluteMaxChineseChars: 1000,
      modes: {
        standard: {
          label: '标准模式',
          minChineseChars: 80,
          maxChineseChars: 1000,
          preferredMinChineseChars: prefMin,
          preferredMaxChineseChars: prefMax,
        },
        story: {
          label: '深度/故事模式',
          minChineseChars: 80,
          maxChineseChars: 1000,
          preferredMinChineseChars: Math.max(prefMax, 450),
          preferredMaxChineseChars: 850,
        },
      },
    },
    images: {
      finishedOutput: {
        directBitmap: true,
        format: 'png',
        defaultOverlayMode: 'title',
        allowedOverlayModes: ['none', 'title'],
        defaultSizeMode: 'portrait',
        allowedSizeModes: ['portrait'],
      },
      defaultMin: 1,
      defaultMax: 2,
      extendedMax: 5,
    },
    aiTone: BASE_AI_TONE,
    contentRisks,
    cover: {
      width: 1200,
      height: 1600,
      defaultPalette,
      palettes: DEFAULT_PALETTES,
    },
  };

  const skillMd = [
    '---',
    `name: ${skillName}`,
    `description: ${skillDesc}`,
    '---',
    '',
    `# ${trackName}`,
    '',
    '## 核心目标',
    '',
    coreGoal,
    '',
    '## 固定人设与立场',
    '',
    `- 观察者：${personaAge}岁（${personaGender}），${personaIdentity}`,
    ...profile.persona.values.map((v) => `- 核心原则：${v}`),
    '',
    '## 创作硬性规范',
    '',
    '1. **标题 20 字硬上限**：最终标题（`title`）与全部 5~6 条候选标题（`titleCandidates`）均必须严格控制在 **20 个字符以内**（含中文、数字、字母与标点），优先按语义自然断句。',
    `2. **去 AI 味与真实细节**：正文推荐 ${prefMin}–${prefMax} 中文字符，优先落到具体生活场景（${scenes}），严禁使用“真正……从来不是……而是……”“不仅是……更是……”等套话。`,
    '3. **事实边界**：区分素材明确提供的事实与未知信息，不把公开转述偷换为本人亲历，不做无依据的法律、金融或医疗定性。',
    '4. **图片与零角标规范**：无字 3:4 竖版底图（严禁底图生成任何中文、水印或角标），最终封面文字由工作台本地代码叠加渲染 1200×1600 PNG，且彻底无左下角赛道角标。',
    `5. **配图方向**：${visualRule}`,
    '',
  ].join('\n');

  await writeFile(join(assetsDir, 'track-profile.json'), JSON.stringify(profile, null, 2) + '\n', 'utf8');
  await writeFile(join(skillDir, 'SKILL.md'), skillMd, 'utf8');
  invalidateTracksCache();

  return getTrackById(trackId);
}

export async function deleteTrackSkill(trackId) {
  const cleaned = sanitizeTrackId(trackId);
  const skillName = `tietu-${cleaned}`;
  if (BUILTIN_PROTECTED_SKILLS.has(skillName)) {
    throw new Error(`内置原版赛道 ${skillName} 不允许删除`);
  }
  const skillDir = join(SKILLS_ROOT, skillName);
  await rm(skillDir, { recursive: true, force: true });
  invalidateTracksCache();
  return { deleted: true, trackId: cleaned };
}
