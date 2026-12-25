import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RENDERS_DIR, SKILLS_ROOT } from './paths.mjs';
import { ALLOWED_IMAGE_EXTS, assertSafeId, resolveAuthorizedDataAsset } from './safe-path.mjs';

const MIME_BY_EXT = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);

export const COVER_LAYOUT_MODES = [
  { id: 'single', name: '单图封面', minImages: 1, desc: '经典单张 3:4 竖版底图叠字或纯图' },
  { id: 'collage-2', name: '上下双拼', minImages: 2, desc: '2 张生活图上下拼接，适合前后对比或双场景' },
  { id: 'collage-3', name: '三图拼图', minImages: 3, desc: '上 1 下 2 三宫格拼图，适合剧照截帧或生活切片' },
  { id: 'collage-4', name: '四宫格拼图', minImages: 4, desc: '2×2 四宫格生活照拼图（婚姻家庭/女性成长经典款）' },
];

export const COVER_STYLES = [
  {
    id: 'top-gradient',
    name: '顶部渐变大标题',
    desc: '上方柔和暗渐变承托左对齐大字，带短强调线',
    defaultPlacement: 'top',
    defaultAlign: 'left',
  },
  {
    id: 'white-bars',
    name: '白底条分行',
    desc: '每行标题落在独立白色实底条上，画面完整清晰',
    defaultPlacement: 'top',
    defaultAlign: 'left',
  },
  {
    id: 'outlined-center',
    name: '居中描边大字',
    desc: '白色粗体居中深色描边，复杂底图依然高可读',
    defaultPlacement: 'middle',
    defaultAlign: 'center',
  },
  {
    id: 'keyword-accent',
    name: '关键词双色',
    desc: '首行使用强调色突出抓手，其余行洁白清爽',
    defaultPlacement: 'top',
    defaultAlign: 'left',
  },
  {
    id: 'note-card',
    name: '生活便签卡',
    desc: '下部浅色便签卡片配强调竖线，真实日常质感',
    defaultPlacement: 'bottom',
    defaultAlign: 'left',
  },
  {
    id: 'handwritten-note',
    name: '手写横线金句卡',
    desc: '米白横线信纸底+黑字红笔重点波浪线（可零底图直接出图）',
    defaultPlacement: 'top',
    defaultAlign: 'left',
  },
  {
    id: 'knowledge-card',
    name: '单点知识卡片',
    desc: '上标题+中圆角实拍特写框+下一句话解读（科普/美食/奇趣）',
    defaultPlacement: 'top',
    defaultAlign: 'center',
  },
  {
    id: 'stacked-tags',
    name: '叠放判断标签',
    desc: '2~3条高对比判断胶囊叠放底图上（按换行或｜自动拆条）',
    defaultPlacement: 'bottom',
    defaultAlign: 'left',
  },
  {
    id: 'none',
    name: '纯图无字',
    desc: '不叠加标题文字，直接保留原画/底图 1200×1600',
    defaultPlacement: 'top',
    defaultAlign: 'left',
  },
];

let resvgModuleCache = null;

async function getResvg() {
  if (resvgModuleCache) return resvgModuleCache;
  const candidates = [
    '@resvg/resvg-js',
    pathToFileURL(join(SKILLS_ROOT, 'tietu-marriage-family', 'node_modules', '@resvg', 'resvg-js', 'index.js')).href,
    pathToFileURL(join(SKILLS_ROOT, 'tietu-women-growth', 'node_modules', '@resvg', 'resvg-js', 'index.js')).href,
  ];
  let lastError;
  for (const target of candidates) {
    try {
      const mod = await import(target);
      if (mod?.Resvg) {
        resvgModuleCache = mod.Resvg;
        return resvgModuleCache;
      }
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`无法加载 @resvg/resvg-js 渲染引擎：${lastError?.message || '未知错误'}`);
}

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function graphemes(text) {
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'grapheme' });
    return [...segmenter.segment(text)].map((part) => part.segment);
  }
  return Array.from(text);
}

function visualUnits(ch) {
  if (/\s/u.test(ch)) return 0.35;
  if (/^[\u0000-\u00FF]$/u.test(ch)) return 0.56;
  return 1;
}

function lineUnits(line) {
  return graphemes(line).reduce((sum, ch) => sum + visualUnits(ch), 0);
}

function estimatedTextWidth(text, fontSize, letterSpacing = 2) {
  const chars = graphemes(text);
  if (chars.length === 0) return 0;
  return lineUnits(text) * fontSize + (chars.length - 1) * letterSpacing;
}

function wrapSingleParagraph(text, maxWidth, fontSize, letterSpacing = 2) {
  const normalized = String(text).replace(/[ \t]+/gu, ' ').trim();
  if (!normalized) return [];
  const lines = [];
  let current = '';
  for (const ch of graphemes(normalized)) {
    const candidate = current + ch;
    if (!current || estimatedTextWidth(candidate, fontSize, letterSpacing) <= maxWidth) {
      current = candidate;
      continue;
    }
    const chars = graphemes(current);
    let nextLine = ch;
    if (/^[，。！？；：、）》】”’]/u.test(ch) && chars.length > 1) {
      nextLine = chars.pop() + ch;
    } else if (/[《（【“‘]$/u.test(current) && chars.length > 1) {
      nextLine = chars.pop() + ch;
    }
    const completed = chars.join('').trimEnd();
    if (completed) lines.push(completed);
    current = nextLine.trimStart();
  }
  if (current) lines.push(current.trim());
  return lines.filter(Boolean);
}

function wrapTextToWidth(text, maxWidth, fontSize, letterSpacing = 2) {
  const segments = String(text || '')
    .split(/\r?\n/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const all = [];
  for (const seg of segments) {
    all.push(...wrapSingleParagraph(seg, maxWidth, fontSize, letterSpacing));
  }
  return all;
}

function chooseTextLayout(text, { maxWidth, fontSizes, preferredMaxLines, absoluteMaxLines, letterSpacing = 2 }) {
  for (const maxLines of [preferredMaxLines, absoluteMaxLines]) {
    for (const fontSize of fontSizes) {
      const lines = wrapTextToWidth(text, maxWidth, fontSize, letterSpacing);
      const widths = lines.map((line) => estimatedTextWidth(line, fontSize, letterSpacing));
      if (lines.length <= maxLines && widths.every((w) => w <= maxWidth + 0.01)) {
        return { lines, widths, fontSize, letterSpacing };
      }
    }
  }
  const fallbackSize = fontSizes[fontSizes.length - 1] || 56;
  const lines = wrapTextToWidth(text, maxWidth, fallbackSize, letterSpacing).slice(0, absoluteMaxLines);
  const widths = lines.map((line) => estimatedTextWidth(line, fallbackSize, letterSpacing));
  return { lines, widths, fontSize: fallbackSize, letterSpacing };
}

function sanitizeHex(val, fallback) {
  if (typeof val === 'string' && /^#[0-9A-Fa-f]{6}$/u.test(val.trim())) {
    return val.trim().toUpperCase();
  }
  return fallback;
}

function resolvePalette(paletteKey, trackProfile) {
  const palettes = trackProfile?.cover?.palettes || {};
  const fallback = {
    backgroundStart: '#20292D',
    backgroundEnd: '#66777A',
    accent: '#E7B663',
    text: '#FAF7EF',
    muted: '#D6DFDE',
  };
  const chosen = palettes[paletteKey] || palettes[trackProfile?.cover?.defaultPalette] || Object.values(palettes)[0] || fallback;
  return {
    backgroundStart: sanitizeHex(chosen.backgroundStart, fallback.backgroundStart),
    backgroundEnd: sanitizeHex(chosen.backgroundEnd, fallback.backgroundEnd),
    accent: sanitizeHex(chosen.accent, fallback.accent),
    text: sanitizeHex(chosen.text, fallback.text),
    muted: sanitizeHex(chosen.muted, fallback.muted),
  };
}

async function loadImageAsDataUrl(imagePath) {
  if (!imagePath) return null;
  const checked = await resolveAuthorizedDataAsset(imagePath, {
    allowedSubdirs: ['uploads', 'tasks', 'renders'],
    defaultSubdir: 'uploads',
    allowedExtensions: ALLOWED_IMAGE_EXTS,
  });
  const ext = extname(checked.fullPath).toLowerCase();
  const mime = MIME_BY_EXT.get(ext);
  if (!mime) {
    throw new Error(`不支持的底图格式：${ext || '未知'}（请使用 PNG/JPG/WebP）`);
  }
  const buf = await readFile(checked.fullPath);
  return {
    mime,
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
  };
}

function resolveStyleLayout(config, palette, width, height, title) {
  const presets = {
    'top-gradient': {
      placement: 'top', align: 'left', fontSizes: [112, 104, 96, 88, 80, 72, 64],
      preferredMaxLines: 3, absoluteMaxLines: 5, decoration: 'gradient', titleColor: palette.text,
    },
    'white-bars': {
      placement: 'top', align: 'left', fontSizes: [104, 96, 88, 80, 72, 64],
      preferredMaxLines: 3, absoluteMaxLines: 5, decoration: 'bars', titleColor: '#20242A',
    },
    'outlined-center': {
      placement: 'middle', align: 'center', fontSizes: [118, 108, 100, 92, 84, 76, 68],
      preferredMaxLines: 3, absoluteMaxLines: 4, decoration: 'outline', titleColor: '#FFFFFF',
    },
    'keyword-accent': {
      placement: 'top', align: 'left', fontSizes: [112, 104, 96, 88, 80, 72, 64],
      preferredMaxLines: 3, absoluteMaxLines: 5, decoration: 'accent', titleColor: palette.text,
    },
    'note-card': {
      placement: 'bottom', align: 'left', fontSizes: [96, 88, 80, 72, 64, 58],
      preferredMaxLines: 3, absoluteMaxLines: 5, decoration: 'card', titleColor: '#20242A',
    },
  };
  const styleId = presets[config.textStyle] ? config.textStyle : 'top-gradient';
  const preset = presets[styleId];
  const opts = config.textStyleOptions || {};
  const placement = ['top', 'middle', 'bottom'].includes(opts.placement) ? opts.placement : preset.placement;
  const align = ['left', 'center'].includes(opts.align) ? opts.align : preset.align;
  const fontScaleRaw = Number(opts.fontScale);
  const fontScale = Number.isFinite(fontScaleRaw) ? Math.min(1.25, Math.max(0.75, fontScaleRaw)) : 1;
  const offsetYRaw = Number(opts.offsetY);
  const offsetY = Number.isFinite(offsetYRaw) ? Math.min(280, Math.max(-280, Math.round(offsetYRaw))) : 0;

  const marginX = 92;
  const maxWidth = width - marginX * 2;
  const fontSizes = preset.fontSizes.map((s) => Math.round(s * fontScale));
  const titleLayout = chooseTextLayout(title, {
    maxWidth,
    fontSizes,
    preferredMaxLines: preset.preferredMaxLines,
    absoluteMaxLines: preset.absoluteMaxLines,
  });

  const lineHeight = Math.round(titleLayout.fontSize * 1.28);
  const blockHeight = titleLayout.fontSize + (titleLayout.lines.length - 1) * lineHeight;
  let y;
  if (placement === 'top') y = 240;
  else if (placement === 'middle') y = Math.round(height * 0.5 - blockHeight / 2 + titleLayout.fontSize);
  else y = Math.round(height - 210 - blockHeight + titleLayout.fontSize);
  y = Math.min(height - 140, Math.max(140, y + offsetY));

  const x = align === 'center' ? width / 2 : marginX;
  return {
    id: styleId,
    decoration: preset.decoration,
    placement,
    align,
    x,
    y,
    offsetY,
    maxWidth,
    lineHeight,
    titleLayout,
    titleColor: sanitizeHex(opts.titleColor, preset.titleColor),
    accentColor: sanitizeHex(opts.accentColor, palette.accent),
    cardColor: sanitizeHex(opts.cardColor, '#FFFDF8'),
  };
}

function renderTitleSvg(style) {
  const { lines, widths, fontSize, letterSpacing } = style.titleLayout;
  const anchor = style.align === 'center' ? 'middle' : 'start';
  const fontAttr = `font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="${fontSize}" font-weight="800" letter-spacing="${letterSpacing}"`;
  const lineEl = (line, index, extra) =>
    `<text x="${style.x}" y="${style.y + index * style.lineHeight}" text-anchor="${anchor}" ${fontAttr} ${extra}>${escapeXml(line)}</text>`;

  if (style.decoration === 'bars') {
    return lines
      .map((line, index) => {
        const baseline = style.y + index * style.lineHeight;
        const boxWidth = Math.min(style.maxWidth + 36, widths[index] + 52);
        const boxX = style.align === 'center' ? style.x - boxWidth / 2 : style.x - 18;
        const boxY = baseline - fontSize * 1.02;
        return `<rect x="${boxX}" y="${boxY}" width="${boxWidth}" height="${fontSize * 1.26}" rx="12" fill="${style.cardColor}" fill-opacity="0.94"/>${lineEl(line, index, `fill="${style.titleColor}"`)}`;
      })
      .join('');
  }
  if (style.decoration === 'outline') {
    return lines
      .map((line, index) =>
        lineEl(line, index, `fill="${style.titleColor}" stroke="#111111" stroke-width="6" stroke-linejoin="round" paint-order="stroke"`),
      )
      .join('');
  }
  if (style.decoration === 'accent') {
    return lines
      .map((line, index) => lineEl(line, index, `fill="${index === 0 ? style.accentColor : style.titleColor}"`))
      .join('');
  }
  if (style.decoration === 'card') {
    const cardWidth = Math.min(style.maxWidth + 40, Math.max(...widths) + 112);
    const cardX = style.align === 'center' ? style.x - cardWidth / 2 : style.x - 28;
    const cardY = style.y - fontSize - 46;
    const cardHeight = fontSize + (lines.length - 1) * style.lineHeight + 92;
    return [
      `<rect x="${cardX}" y="${cardY}" width="${cardWidth}" height="${cardHeight}" rx="26" fill="${style.cardColor}" fill-opacity="0.95" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="2"/>`,
      `<rect x="${cardX}" y="${cardY}" width="14" height="${cardHeight}" rx="7" fill="${style.accentColor}"/>`,
      ...lines.map((line, index) => lineEl(line, index, `fill="${style.titleColor}"`)),
    ].join('');
  }
  return lines.map((line, index) => lineEl(line, index, `fill="${style.titleColor}"`)).join('');
}

async function loadImagesForLayout(config) {
  const layoutMode = ['single', 'collage-2', 'collage-3', 'collage-4'].includes(config.layoutMode)
    ? config.layoutMode
    : 'single';
  const rawPaths = [];
  if (config.imagePath) rawPaths.push(config.imagePath);
  if (Array.isArray(config.extraImagePaths)) {
    for (const p of config.extraImagePaths) {
      if (p && !rawPaths.includes(p)) rawPaths.push(p);
    }
  }
  const maxNeeded =
    layoutMode === 'collage-4' ? 4 : layoutMode === 'collage-3' ? 3 : layoutMode === 'collage-2' ? 2 : 1;
  const loaded = [];
  for (const p of rawPaths.slice(0, maxNeeded)) {
    try {
      const data = await loadImageAsDataUrl(p);
      if (data) loaded.push(data);
    } catch {
      // 跳过无效图片路径
    }
  }
  return { layoutMode, images: loaded };
}

function buildCollageBackground(layoutMode, images, width, height, palette) {
  if (!images || images.length === 0) {
    return {
      defs: '',
      layer: `<rect width="${width}" height="${height}" fill="url(#themeBackground)"/>
       <circle cx="1060" cy="250" r="330" fill="${palette.accent}" opacity="0.10"/>
       <path d="M0 1260 C260 1140 420 1390 690 1250 C900 1140 1060 1210 1200 1110 L1200 1600 L0 1600 Z" fill="${palette.backgroundStart}" opacity="0.42"/>`,
    };
  }

  if (layoutMode === 'single' || images.length === 1) {
    return {
      defs: '',
      layer: `<image x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" href="${images[0].dataUrl}"/>`,
    };
  }

  const gap = 10;
  let slots = [];
  if (layoutMode === 'collage-2' || images.length === 2) {
    const h = (height - gap) / 2;
    slots = [
      { x: 0, y: 0, w: width, h },
      { x: 0, y: h + gap, w: width, h },
    ];
  } else if (layoutMode === 'collage-3' || images.length === 3) {
    const topH = Math.round(height * 0.52);
    const botH = height - topH - gap;
    const halfW = (width - gap) / 2;
    slots = [
      { x: 0, y: 0, w: width, h: topH },
      { x: 0, y: topH + gap, w: halfW, h: botH },
      { x: halfW + gap, y: topH + gap, w: halfW, h: botH },
    ];
  } else {
    const halfW = (width - gap) / 2;
    const halfH = (height - gap) / 2;
    slots = [
      { x: 0, y: 0, w: halfW, h: halfH },
      { x: halfW + gap, y: 0, w: halfW, h: halfH },
      { x: 0, y: halfH + gap, w: halfW, h: halfH },
      { x: halfW + gap, y: halfH + gap, w: halfW, h: halfH },
    ];
  }

  const defs = slots
    .map(
      (s, i) =>
        `<clipPath id="collage-clip-${i}"><rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}"/></clipPath>`,
    )
    .join('\n    ');

  const imgs = slots
    .map((s, i) => {
      const img = images[i % images.length];
      return `<image x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#collage-clip-${i})" href="${img.dataUrl}"/>`;
    })
    .join('\n  ');

  return {
    defs,
    layer: `<rect width="${width}" height="${height}" fill="#FFFFFF"/>\n  ${imgs}`,
  };
}

function buildAiSceneLabelSvg(config, height) {
  if (!config?.aiSceneLabel) return '';
  return `<g opacity="0.86">
    <rect x="44" y="${height - 86}" width="194" height="44" rx="10" fill="#111827" fill-opacity="0.62"/>
    <text x="141" y="${height - 56}" text-anchor="middle" font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="23" font-weight="600" fill="#F8FAFC" letter-spacing="1">AI 场景示意</text>
  </g>`;
}

/**
 * 模板 7：手写横线金句卡（11月手册主推，零底图可直出，横线信纸 + 黑字红笔重点波浪线）
 */
function buildHandwrittenNoteSvg({ width, height, title, subtitle, bodyText, opts, aiLabelSvg }) {
  const fontScaleRaw = Number(opts?.fontScale);
  const fontScale = Number.isFinite(fontScaleRaw) ? Math.min(1.18, Math.max(0.8, fontScaleRaw)) : 1;
  const offsetYRaw = Number(opts?.offsetY);
  const offsetY = Number.isFinite(offsetYRaw) ? Math.min(180, Math.max(-120, Math.round(offsetYRaw))) : 0;

  const fontFamily = 'KaiTi, STKaiti, FangSong, PingFang SC, Microsoft YaHei, serif';
  const lineGap = 112;
  const firstRuleY = 230;
  const maxTextW = width - 232;

  const titlePick = chooseTextLayout(title || '生活里最实在的几句话', {
    maxWidth: maxTextW,
    fontSizes: [76, 68, 62, 56].map((s) => Math.round(s * fontScale)),
    preferredMaxLines: 1,
    absoluteMaxLines: 2,
    letterSpacing: 3,
  });
  const titleFontSize = titlePick.fontSize;
  const titleLines = titlePick.lines;

  const bodyFontSize = Math.round(48 * fontScale);
  const rawBody = String(subtitle || bodyText || '').trim();
  const sentences = rawBody
    ? rawBody
        .split(/\r?\n+/u)
        .map((s) => s.trim())
        .filter(Boolean)
    : ['慢慢来，把每一件小事过踏实。', '不跟人攀比，只把自家日子理顺。'];

  const bodyLines = [];
  for (const seg of sentences) {
    const wrapped = wrapTextToWidth(seg, maxTextW, bodyFontSize, 2);
    for (const ln of wrapped) {
      if (bodyLines.length < 9) bodyLines.push(ln);
    }
    if (bodyLines.length >= 9) break;
  }

  // 生成温暖米白信纸横线（随 offsetY 同步对齐，确保每行字稳落横线上方）
  const ruleLines = [];
  for (let ry = firstRuleY + offsetY; ry <= height - 120; ry += lineGap) {
    if (ry >= 130) {
      ruleLines.push(`<line x1="92" y1="${ry}" x2="${width - 92}" y2="${ry}" stroke="#D9CEBC" stroke-width="2.5"/>`);
    }
  }

  const titleStartY = firstRuleY + offsetY - 22;
  const titleSvg = titleLines
    .map(
      (ln, idx) =>
        `<text x="116" y="${titleStartY + idx * lineGap}" font-family="${fontFamily}" font-size="${titleFontSize}" font-weight="800" fill="#B91C1C" letter-spacing="3">${escapeXml(ln)}</text>`,
    )
    .join('\n  ');

  const bodyStartRow = Math.max(1, titleLines.length) + 1;
  const bodyStartY = firstRuleY + offsetY + bodyStartRow * lineGap - 20;
  const highlightIdx = bodyLines.length > 2 ? bodyLines.length - 1 : 0;
  const bodySvg = bodyLines
    .map((ln, idx) => {
      const y = bodyStartY + idx * lineGap;
      const isHighlight = idx === highlightIdx || (bodyLines.length >= 4 && idx === Math.floor(bodyLines.length / 2));
      const fill = isHighlight ? '#B91C1C' : '#26231F';
      const w = Math.min(maxTextW, estimatedTextWidth(ln, bodyFontSize, 2));
      const wave =
        idx === highlightIdx
          ? `<path d="M116 ${y + 18} Q ${116 + w * 0.25} ${y + 8} ${116 + w * 0.5} ${y + 18} T ${116 + w} ${y + 18}" fill="none" stroke="#DC2626" stroke-width="5" stroke-linecap="round"/>`
          : '';
      return `<text x="116" y="${y}" font-family="${fontFamily}" font-size="${bodyFontSize}" font-weight="${isHighlight ? '700' : '600'}" fill="${fill}" letter-spacing="2">${escapeXml(ln)}</text>${wave}`;
    })
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="paperBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#FDF9F0"/>
      <stop offset="100%" stop-color="#F5ECDC"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#paperBg)"/>
  <rect x="44" y="44" width="${width - 88}" height="${height - 88}" rx="28" fill="#FFFDF8" stroke="#E5DAC6" stroke-width="3"/>
  <line x1="92" y1="92" x2="92" y2="${height - 92}" stroke="#E7B3AE" stroke-width="3" stroke-opacity="0.7"/>
  ${ruleLines.join('\n  ')}
  ${titleSvg}
  ${bodySvg}
  ${aiLabelSvg}
</svg>`;
}

/**
 * 模板 8：单点知识卡片（11月手册主推：上标题 + 中圆角实拍特写框 + 下一句话白话解读）
 */
function buildKnowledgeCardSvg({ width, height, title, subtitle, bodyText, bg, palette, opts, aiLabelSvg }) {
  const fontScaleRaw = Number(opts?.fontScale);
  const fontScale = Number.isFinite(fontScaleRaw) ? Math.min(1.2, Math.max(0.8, fontScaleRaw)) : 1;
  const titleLayout = chooseTextLayout(title || '一张图看懂这个关键细节', {
    maxWidth: width - 176,
    fontSizes: [76, 68, 60, 54].map((s) => Math.round(s * fontScale)),
    preferredMaxLines: 2,
    absoluteMaxLines: 2,
  });
  const noteRaw =
    String(subtitle || '').trim() ||
    String(bodyText || '')
      .split(/\r?\n+/u)
      .map((s) => s.trim())
      .filter(Boolean)[0] ||
    '把最关键的一处细节拍清楚，一张卡只讲明白这一件事。';
  const noteLayout = chooseTextLayout(noteRaw.slice(0, 48), {
    maxWidth: width - 216,
    fontSizes: [44, 40, 36, 32],
    preferredMaxLines: 2,
    absoluteMaxLines: 2,
  });

  const accent = sanitizeHex(opts?.accentColor, palette.accent === '#E7B663' ? '#0284C7' : palette.accent);
  const titleSvg = titleLayout.lines
    .map(
      (ln, idx) =>
        `<text x="${width / 2}" y="${164 + idx * Math.round(titleLayout.fontSize * 1.28)}" text-anchor="middle" font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="${titleLayout.fontSize}" font-weight="900" fill="#18202A" letter-spacing="2">${escapeXml(ln)}</text>`,
    )
    .join('\n  ');
  const noteSvg = noteLayout.lines
    .map(
      (ln, idx) =>
        `<text x="112" y="${1384 + idx * Math.round(noteLayout.fontSize * 1.42)}" font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="${noteLayout.fontSize}" font-weight="700" fill="#273240" letter-spacing="1">${escapeXml(ln)}</text>`,
    )
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="themeBackground" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.backgroundStart}"/>
      <stop offset="100%" stop-color="${palette.backgroundEnd}"/>
    </linearGradient>
    <clipPath id="kcPhotoClip"><rect x="76" y="316" width="${width - 152}" height="926" rx="28"/></clipPath>
    ${bg.defs}
  </defs>
  <rect width="${width}" height="${height}" fill="#F4F6F9"/>
  <rect x="44" y="44" width="${width - 88}" height="${height - 88}" rx="34" fill="#FFFFFF" stroke="#DFE5EE" stroke-width="3"/>
  <rect x="${width / 2 - 64}" y="76" width="128" height="10" rx="5" fill="${accent}"/>
  ${titleSvg}
  <g clip-path="url(#kcPhotoClip)">
    <g transform="translate(76, 316) scale(${((width - 152) / width).toFixed(4)}, ${(926 / height).toFixed(4)})">
      ${bg.layer}
    </g>
  </g>
  <rect x="76" y="316" width="${width - 152}" height="926" rx="28" fill="none" stroke="#E2E8F0" stroke-width="3"/>
  <rect x="76" y="1286" width="${width - 152}" height="218" rx="22" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="2"/>
  <rect x="76" y="1286" width="12" height="218" rx="6" fill="${accent}"/>
  ${noteSvg}
  ${aiLabelSvg}
</svg>`;
}

/**
 * 模板 9：叠放判断标签（11月手册主推：2~3条短判断/步骤胶囊叠放底图上）
 */
function buildStackedTagsSvg({ width, height, title, subtitle, bg, palette, opts, aiLabelSvg }) {
  const fontScaleRaw = Number(opts?.fontScale);
  const fontScale = Number.isFinite(fontScaleRaw) ? Math.min(1.2, Math.max(0.8, fontScaleRaw)) : 1;
  const offsetYRaw = Number(opts?.offsetY);
  const offsetY = Number.isFinite(offsetYRaw) ? Math.min(260, Math.max(-260, Math.round(offsetYRaw))) : 0;

  const rawText = [title, subtitle].filter(Boolean).join('\n');
  let tags = rawText
    .split(/[\r\n｜|]+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  if (tags.length === 1 && tags[0].length > 12) {
    tags = wrapTextToWidth(tags[0], width - 300, Math.round(58 * fontScale), 2);
  }
  tags = tags.slice(0, 3);
  if (tags.length === 0) tags = ['核心判断一', '核心判断二'];

  const fontSize = Math.round(58 * fontScale);
  const pillH = Math.round(fontSize * 1.95);
  const gap = 28;
  const totalH = tags.length * pillH + (tags.length - 1) * gap;
  const placement = ['top', 'middle', 'bottom'].includes(opts?.placement) ? opts.placement : 'bottom';
  let startY =
    placement === 'top'
      ? 180
      : placement === 'middle'
        ? Math.round((height - totalH) / 2)
        : height - totalH - 180;
  startY = Math.min(height - totalH - 100, Math.max(110, startY + offsetY));

  const accent = sanitizeHex(opts?.accentColor, palette.accent);
  const cardColor = sanitizeHex(opts?.cardColor, '#FFFDF8');
  const titleColor = sanitizeHex(opts?.titleColor, '#1E242B');

  const pillsSvg = tags
    .map((line, idx) => {
      const py = startY + idx * (pillH + gap);
      const textW = estimatedTextWidth(line, fontSize, 2);
      const pw = Math.min(width - 144, Math.max(420, Math.round(textW + 132)));
      const px = opts?.align === 'center' ? Math.round((width - pw) / 2) : 72;
      const isPrimary = idx === 0;
      const fillBg = isPrimary ? accent : cardColor;
      const fillTxt = isPrimary ? '#14191F' : titleColor;
      return `
        <rect x="${px}" y="${py}" width="${pw}" height="${pillH}" rx="20" fill="${fillBg}" fill-opacity="0.95" stroke="#FFFFFF" stroke-opacity="0.65" stroke-width="2"/>
        <circle cx="${px + 42}" cy="${py + pillH / 2}" r="11" fill="${isPrimary ? '#14191F' : accent}"/>
        <text x="${px + 74}" y="${py + Math.round(pillH * 0.64)}" font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="${fontSize}" font-weight="800" fill="${fillTxt}" letter-spacing="2">${escapeXml(line)}</text>
      `;
    })
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="themeBackground" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.backgroundStart}"/>
      <stop offset="100%" stop-color="${palette.backgroundEnd}"/>
    </linearGradient>
    <linearGradient id="tagMask" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.18"/>
      <stop offset="60%" stop-color="#000000" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.52"/>
    </linearGradient>
    <filter id="tagShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.32"/>
    </filter>
    ${bg.defs}
  </defs>
  ${bg.layer}
  <rect width="${width}" height="${height}" fill="url(#tagMask)"/>
  <g filter="url(#tagShadow)">
    ${pillsSvg}
  </g>
  ${aiLabelSvg}
</svg>`;
}

/**
 * 构建 1200×1600 封面 SVG（支持 4 种拼图 × 9 种叠字/卡片版式）。
 * 默认严格遵循 no-corner-badge 规则：实拍图绝不渲染角标或水印；
 * 仅当用户主动勾选合规开关 aiSceneLabel 时，才在左下角绘制轻量“AI 场景示意”提示。
 */
export async function buildCoverSvg(config, trackProfile) {
  const width = trackProfile?.cover?.width || 1200;
  const height = trackProfile?.cover?.height || 1600;
  const palette = resolvePalette(config.palette, trackProfile);
  const { layoutMode, images } = await loadImagesForLayout(config);
  const bg = buildCollageBackground(layoutMode, images, width, height, palette);
  const overlayMode = config.overlayMode === 'none' || config.textStyle === 'none' ? 'none' : 'title';
  const title = String(config.coverTitle || config.title || '').trim();
  const subtitle = String(config.subtitle || '').trim();
  const aiLabelSvg = buildAiSceneLabelSvg(config, height);

  if (config.textStyle === 'handwritten-note') {
    return buildHandwrittenNoteSvg({
      width,
      height,
      title,
      subtitle,
      bodyText: config.bodyText || '',
      opts: config.textStyleOptions || {},
      aiLabelSvg,
    });
  }

  if (config.textStyle === 'knowledge-card') {
    return buildKnowledgeCardSvg({
      width,
      height,
      title,
      subtitle,
      bodyText: config.bodyText || '',
      bg,
      palette,
      opts: config.textStyleOptions || {},
      aiLabelSvg,
    });
  }

  if (config.textStyle === 'stacked-tags') {
    return buildStackedTagsSvg({
      width,
      height,
      title,
      subtitle,
      bg,
      palette,
      opts: config.textStyleOptions || {},
      aiLabelSvg,
    });
  }

  if (overlayMode === 'none') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="themeBackground" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.backgroundStart}"/>
      <stop offset="100%" stop-color="${palette.backgroundEnd}"/>
    </linearGradient>
    ${bg.defs}
  </defs>
  ${bg.layer}
  ${aiLabelSvg}
</svg>
`;
  }

  const effectiveTitle = title || '请输入封面标题（20字以内）';
  const style = resolveStyleLayout(config, palette, width, height, effectiveTitle);
  const subtitleLayout = subtitle
    ? chooseTextLayout(subtitle, {
        maxWidth: style.maxWidth,
        fontSizes: [44, 40, 36, 32],
        preferredMaxLines: 2,
        absoluteMaxLines: 2,
      })
    : { lines: [], fontSize: 40, letterSpacing: 2 };

  const titleEndY = style.y + (style.titleLayout.lines.length - 1) * style.lineHeight;
  const subtitleY = Math.min(titleEndY + 96, height - 120);
  const subAnchor = style.align === 'center' ? 'middle' : 'start';
  const subtitleBlock = subtitleLayout.lines.length > 0
    ? subtitleLayout.lines
        .map(
          (line, idx) =>
            `<text x="${style.x}" y="${subtitleY + idx * Math.round(subtitleLayout.fontSize * 1.4)}" text-anchor="${subAnchor}" fill="${palette.muted}" font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="${subtitleLayout.fontSize}" font-weight="500" letter-spacing="${subtitleLayout.letterSpacing}">${escapeXml(line)}</text>`,
        )
        .join('')
    : '';

  const readabilityLayer = ['top-gradient', 'keyword-accent'].includes(style.id)
    ? `<rect width="${width}" height="${height}" fill="url(#readabilityMask)"/>`
    : '';

  const accentMarker =
    style.id === 'top-gradient' && style.placement === 'top'
      ? `<rect x="${style.align === 'center' ? width / 2 - 59 : 92}" y="162" width="118" height="12" rx="6" fill="${style.accentColor}"/>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="themeBackground" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.backgroundStart}"/>
      <stop offset="100%" stop-color="${palette.backgroundEnd}"/>
    </linearGradient>
    <linearGradient id="readabilityMask" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.72"/>
      <stop offset="56%" stop-color="#000000" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.44"/>
    </linearGradient>
    <filter id="softShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000000" flood-opacity="0.52"/>
    </filter>
    ${bg.defs}
  </defs>
  ${bg.layer}
  ${readabilityLayer}
  ${accentMarker}
  <g filter="url(#softShadow)">
    ${renderTitleSvg(style)}
    ${subtitleBlock}
  </g>
  ${aiLabelSvg}
</svg>
`;
}

export async function renderCoverToPng(config, trackProfile, outputPath) {
  const Resvg = await getResvg();
  const svg = await buildCoverSvg(config, trackProfile);
  const renderer = new Resvg(svg, { fitTo: { mode: 'original' } });
  const pngBuffer = renderer.render().asPng();
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, pngBuffer);
  return {
    outputPath,
    bytes: pngBuffer.length,
    width: trackProfile?.cover?.width || 1200,
    height: trackProfile?.cover?.height || 1600,
  };
}

export async function renderAllStylePreviews(draftId, config, trackProfile) {
  const safeId = assertSafeId(draftId, 'draftId');
  const outDir = join(RENDERS_DIR, safeId, 'previews');
  await mkdir(outDir, { recursive: true });
  const results = [];
  for (const style of COVER_STYLES) {
    const fileName = `${style.id}.png`;
    const filePath = join(outDir, fileName);
    await renderCoverToPng(
      {
        ...config,
        overlayMode: style.id === 'none' ? 'none' : 'title',
        textStyle: style.id,
        textStyleOptions: {
          ...(config.textStyleOptions || {}),
          placement: style.defaultPlacement,
          align: style.defaultAlign,
        },
      },
      trackProfile,
      filePath,
    );
    results.push({
      styleId: style.id,
      name: style.name,
      desc: style.desc,
      filePath: `renders/${safeId}/previews/${fileName}`,
      url: `/data/renders/${safeId}/previews/${fileName}?t=${Date.now()}`,
    });
  }
  return results;
}
