import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RENDERS_DIR, SKILLS_ROOT } from './paths.mjs';

const MIME_BY_EXT = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);

export const COVER_LAYOUT_MODES = [
  { id: 'single', name: '单图封面', minImages: 1, desc: '经典单张 3:4 竖版底图叠字或纯图' },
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
  const resolved = resolve(imagePath);
  const ext = extname(resolved).toLowerCase();
  const mime = MIME_BY_EXT.get(ext);
  if (!mime) {
    throw new Error(`不支持的底图格式：${ext || '未知'}（请使用 PNG/JPG/WebP）`);
  }
  const buf = await readFile(resolved);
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

  const x = align === 'center' ? width / 2 : marginX;
  return {
    id: styleId,
    decoration: preset.decoration,
    placement,
    align,
    x,
    y,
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

/**
 * 构建 1200×1600 封面 SVG（支持单图及 2/3/4 宫格拼图）。
 * 严格遵循 no-corner-badge 规则：绝不渲染左下角赛道小字、角标或水印。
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
  const outDir = join(RENDERS_DIR, draftId, 'previews');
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
      filePath,
      url: `/data/renders/${draftId}/previews/${fileName}?t=${Date.now()}`,
    });
  }
  return results;
}
