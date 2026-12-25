const MAX_TITLE_CHARS = 20;

const CLICKBAIT_PATTERNS = [
  {
    label: '手册通用底线：少用浮夸标题党词（绝了/震惊等）',
    pattern: '(?:绝了|震惊|惊呆了|吓傻了|全网疯传|不转不是|赶紧转发|看哭了|炸裂|天花板|速看|一定要看)',
  },
];

const FORCED_INTERACTION_PATTERNS = [
  {
    label: '11月手册低质红线：删除强迫互动/硬性催评句（易被平台判低质限流）',
    pattern: '(?:觉得对的扣\\s*1|同意的(?:扣\\s*1|点赞|转发)|评论区(?:扣\\s*1|打出来|告诉我|留个)|点赞收藏(?:防走丢|不迷路)?|转发给(?:家人|朋友|身边)|关注我(?:下期|不迷路)|快在评论区|你怎么看[？?]?$)',
  },
];

const CITATION_TRIGGER_REGEX = /(?:政策|新规|补贴|医保|退休金|卫健委|疾控|医院|判决|法院|通报|月入|年薪|负债|赔偿|统计显示|\d+%)/u;

export function countChars(text) {
  return Array.from(String(text || '').replace(/\r?\n/g, '')).length;
}

export function countChineseChars(text) {
  const matches = String(text || '').match(/[\u4E00-\u9FFF]/gu);
  return matches ? matches.length : 0;
}

function testPatterns(text, patterns = []) {
  const hits = [];
  for (const rule of patterns) {
    if (!rule?.pattern) continue;
    try {
      const regex = new RegExp(rule.pattern, 'gu');
      const found = [...String(text || '').matchAll(regex)].map((m) => m[0]);
      if (found.length > 0) {
        hits.push({
          label: rule.label || rule.pattern,
          matches: [...new Set(found)].slice(0, 5),
        });
      }
    } catch {
      // 忽略异常正则
    }
  }
  return hits;
}

export function validateDraft(draft, trackProfile) {
  const errors = [];
  const warnings = [];
  const meta = trackProfile?.handbookMeta || {};
  const compliance = draft.compliance || {};

  // 1. 标题 20 字硬上限
  const title = String(draft.title || '').trim();
  const titleLen = countChars(title);
  if (!title) {
    errors.push({ code: 'TITLE_EMPTY', message: '最终标题不能为空' });
  } else if (titleLen > MAX_TITLE_CHARS) {
    errors.push({
      code: 'TITLE_TOO_LONG',
      message: `最终标题当前 ${titleLen} 字，超出微信贴图号 ${MAX_TITLE_CHARS} 字上限`,
    });
  }

  const coverTitle = String(draft.coverConfig?.coverTitle || title).trim();
  const coverTitleLen = countChars(coverTitle);
  if (draft.coverConfig?.overlayMode !== 'none' && draft.coverConfig?.textStyle !== 'none') {
    if (coverTitleLen > MAX_TITLE_CHARS) {
      errors.push({
        code: 'COVER_TITLE_TOO_LONG',
        message: `封面叠字标题当前 ${coverTitleLen} 字，超出 ${MAX_TITLE_CHARS} 字上限`,
      });
    }
  }

  const candidates = Array.isArray(draft.titleCandidates) ? draft.titleCandidates : [];
  const overCandidates = candidates
    .map((c, idx) => ({ idx: idx + 1, text: String(c || '').trim(), len: countChars(String(c || '').trim()) }))
    .filter((item) => item.len > MAX_TITLE_CHARS);
  if (overCandidates.length > 0) {
    warnings.push({
      code: 'CANDIDATE_TOO_LONG',
      message: `有 ${overCandidates.length} 条候选标题超出 ${MAX_TITLE_CHARS} 字上限（第 ${overCandidates.map((x) => x.idx).join('、')} 条）`,
    });
  }

  // 2. 正文字数区间（新增 one-liner 一句话神评模式，避免强视觉赛道误报）
  const body = String(draft.body || '').trim();
  const bodyChineseCount = countChineseChars(body);
  const modeKey = draft.mode || 'standard';
  const modeRule =
    modeKey === 'one-liner'
      ? {
          minChineseChars: 8,
          preferredMinChineseChars: 12,
          preferredMaxChineseChars: 65,
        }
      : trackProfile?.body?.modes?.[modeKey] ||
        trackProfile?.body?.modes?.standard || {
          minChineseChars: 80,
          preferredMinChineseChars: 200,
          preferredMaxChineseChars: 300,
        };
  const absoluteMax = trackProfile?.body?.absoluteMaxChineseChars || 1000;

  if (!body) {
    errors.push({ code: 'BODY_EMPTY', message: '正文内容不能为空' });
  } else if (bodyChineseCount < (modeRule.minChineseChars || 8)) {
    warnings.push({
      code: 'BODY_TOO_SHORT',
      message: `正文中文仅 ${bodyChineseCount} 字，低于当前模式最低建议 ${modeRule.minChineseChars || 8} 字`,
    });
  } else if (bodyChineseCount > absoluteMax) {
    errors.push({
      code: 'BODY_TOO_LONG',
      message: `正文中文 ${bodyChineseCount} 字，超出贴图号上限 ${absoluteMax} 字`,
    });
  } else if (
    bodyChineseCount < modeRule.preferredMinChineseChars ||
    bodyChineseCount > modeRule.preferredMaxChineseChars
  ) {
    warnings.push({
      code: 'BODY_OUT_OF_PREFERRED',
      message:
        modeKey === 'one-liner'
          ? `一句话神评模式建议 12–65 字（当前 ${bodyChineseCount} 字），图已讲清就别重复描述画面，一句自然吐槽即停`
          : `正文中文 ${bodyChineseCount} 字，本赛道推荐区间为 ${modeRule.preferredMinChineseChars}–${modeRule.preferredMaxChineseChars} 字`,
    });
  }

  // 3. AI 腔、赛道内容风险与通用底线 2（浮夸词）
  const fullText = `${title}\n${body}`;
  for (const hit of testPatterns(fullText, trackProfile?.aiTone?.blockedPatterns)) {
    errors.push({ code: 'AI_TONE_BLOCKED', message: `命中禁用 AI 腔模板：${hit.label}（${hit.matches.join(' / ')}）` });
  }
  for (const hit of testPatterns(fullText, trackProfile?.aiTone?.warningPatterns)) {
    warnings.push({ code: 'AI_TONE_WARN', message: `疑似 AI 模板表述：${hit.label}（${hit.matches.join(' / ')}）` });
  }
  for (const hit of testPatterns(fullText, trackProfile?.contentRisks?.blockedPatterns)) {
    errors.push({ code: 'RISK_BLOCKED', message: `命中赛道内容红线：${hit.label}（${hit.matches.join(' / ')}）` });
  }
  for (const hit of testPatterns(fullText, trackProfile?.contentRisks?.warningPatterns)) {
    warnings.push({ code: 'RISK_WARN', message: `内容边界提醒：${hit.label}（${hit.matches.join(' / ')}）` });
  }
  for (const hit of testPatterns(fullText, CLICKBAIT_PATTERNS)) {
    warnings.push({ code: 'CLICKBAIT_WARN', message: `${hit.label}（命中：${hit.matches.join(' / ')}）` });
  }
  for (const hit of testPatterns(fullText, FORCED_INTERACTION_PATTERNS)) {
    warnings.push({ code: 'FORCED_INTERACTION_WARN', message: `${hit.label}（命中：${hit.matches.join(' / ')}）` });
  }

  // 4. 通用底线 1：图片完整性、拼图张数与赛道 AI 图政策
  const isSelfContainedCard = draft.coverConfig?.textStyle === 'handwritten-note';
  const baseCount = draft.renderedCoverPath || draft.baseImagePath || isSelfContainedCard ? 1 : 0;
  const extraCount = draft.extraImages?.length || 0;
  const totalImages = baseCount + extraCount;
  if (totalImages === 0) {
    errors.push({ code: 'NO_IMAGE', message: '尚未配置封面图或完成图，贴图号至少需要 1 张图片' });
  } else if (totalImages > 20) {
    errors.push({ code: 'TOO_MANY_IMAGES', message: `当前共 ${totalImages} 张图，微信图片消息上限为 20 张` });
  }

  const layoutMode = draft.coverConfig?.layoutMode || 'single';
  const rawPhotoCount = (draft.baseImagePath ? 1 : 0) + extraCount;
  const needForCollage = layoutMode === 'collage-4' ? 4 : layoutMode === 'collage-3' ? 3 : layoutMode === 'collage-2' ? 2 : 1;
  if (needForCollage > 1 && rawPhotoCount < needForCollage) {
    warnings.push({
      code: 'COLLAGE_FEW_IMAGES',
      message: `当前选择了 ${needForCollage} 图拼图封面，但仅有 ${rawPhotoCount} 张素材图（会自动循环补位），建议再上传 ${needForCollage - rawPhotoCount} 张生活照`,
    });
  }

  const imageOrigin = compliance.imageOrigin || '';
  if (meta.aiImagePolicy === 'forbid_ai' && imageOrigin === 'ai_illustration') {
    errors.push({
      code: 'AI_IMAGE_FORBIDDEN',
      message: `「${trackProfile.shortName}」赛道红线禁止使用 AI 假实拍图！${meta.aiImageRule || '请替换为本人实拍或明确授权素材'}`,
    });
  } else if (meta.aiImagePolicy === 'real_first_no_fake' && imageOrigin === 'ai_illustration') {
    warnings.push({
      code: 'AI_IMAGE_CAUTION',
      message: `「${trackProfile.shortName}」赛道优先真实素材：${meta.aiImageRule || 'AI 仅可作设想示意，不可冒充真实成果或证据'}`,
    });
  } else if (!imageOrigin) {
    warnings.push({
      code: 'ORIGIN_UNDECLARED',
      message: '通用底线 1 提醒：请在下方标注图片与经历来源（本人实拍 / 已获授权 / AI 示意）',
    });
  }

  // 5. 通用底线 3：政策、健康、收入、新闻出处核验
  const sourceCitation = String(compliance.sourceCitation || '').trim();
  if ((meta.needsSourceCitation || CITATION_TRIGGER_REGEX.test(fullText)) && !sourceCitation) {
    warnings.push({
      code: 'CITATION_MISSING',
      message: '通用底线 3 提醒：内容涉及政策/健康/数据或新闻，建议在下方填写权威出处或核验来源（查不到出处不写）',
    });
  }

  // 6. 流量主变现提醒：贴图号评论满 3 条展示评论区广告
  const commentHooks = Array.isArray(draft.commentHooks)
    ? draft.commentHooks.map((c) => String(c || '').trim()).filter(Boolean)
    : [];
  if (commentHooks.length === 0) {
    warnings.push({
      code: 'COMMENT_HOOKS_EMPTY',
      message: '流量主提示：贴图号评论区需满 3 条以上留言才展示广告，建议准备 2~3 条自然可接话的首评切入点（切忌硬催扣 1）',
    });
  }

  return {
    passed: errors.length === 0,
    titleLength: titleLen,
    titleLimit: MAX_TITLE_CHARS,
    coverTitleLength: coverTitleLen,
    bodyChineseCount,
    mode: modeKey,
    preferredRange: `${modeRule.preferredMinChineseChars || 12}–${modeRule.preferredMaxChineseChars || 300}`,
    noCornerBadgeGuaranteed: !draft.coverConfig?.aiSceneLabel,
    aiImagePolicy: meta.aiImagePolicy || 'allow_labeled_ai',
    totalImages,
    commentHooksCount: commentHooks.length,
    errors,
    warnings,
  };
}
