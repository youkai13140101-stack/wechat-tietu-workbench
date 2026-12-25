const state = {
  tab: 'materials',
  tracks: [],
  coverStyles: [],
  coverLayoutModes: [],
  hotspotSources: [],
  settings: null,
  materials: [],
  drafts: [],
  publishLogs: [],
  matTrackFilter: 'all',
  matStatusFilter: 'all',
  matSearch: '',
  selectedSources: new Set(),
  draftStatusFilter: 'all',
  selectedDraftId: '',
  previewSlideIndex: 0,
  lastModalDraftId: '',
};

const AI_POLICY_META = {
  forbid_ai: { label: '严禁AI假实拍', cls: 'tag-ai-forbid' },
  real_first_no_fake: { label: '实拍/原图优先', cls: 'tag-ai-caution' },
  allow_labeled_ai: { label: '可标明AI示意', cls: 'tag-ai-allow' },
};

const QUADRANT_ORDER = [
  { id: 'q1', title: '一、省心又抓人（做图低 · 爆点高）', hint: '最易冷启动出流量，重在核实事实与时效判断' },
  { id: 'q2', title: '二、费工但抓人（做图中 · 爆点高）', hint: '强视觉/强细节钩子，重在素材真实来路与核查' },
  { id: 'q3', title: '三、省心靠积累（做图低 · 爆点中）', hint: '普通手机实拍或日常记录，稳步积累信任与变现' },
  { id: 'q4', title: '四、费工靠深度（做图中 · 爆点中）', hint: '靠拼图审美、文字共鸣或垂直专业深度沉淀 IP' },
];

const STATUS_LABELS = {
  new: '待筛选',
  selected: '已选中',
  creating: '创作中',
  done: '已完成',
  ignored: '已忽略',
  waiting_agent: '待Agent创作',
  pending_review: '待审核',
  approved: '审核通过',
  pushed: '已推草稿箱',
};

function $(selector) {
  return document.querySelector(selector);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function countChars(str) {
  return Array.from(String(str || '').replace(/\r?\n/g, '')).length;
}

function toast(message, type = 'info') {
  const container = $('#toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

async function copyText(text, okMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(okMsg, 'success');
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function trackNameById(trackId) {
  if (trackId === 'general') return '全网热榜';
  const t = state.tracks.find((item) => item.trackId === trackId);
  return t ? t.shortName : trackId || '未分类';
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function bootstrap(preserveSelection = true) {
  const data = await api('/api/bootstrap');
  state.tracks = data.tracks || [];
  state.coverStyles = data.coverStyles || [];
  state.coverLayoutModes = data.coverLayoutModes || [];
  state.hotspotSources = data.hotspotSources || [];
  state.settings = data.settings;
  state.materials = data.materials || [];
  state.drafts = data.drafts || [];
  state.publishLogs = data.publishLogs || [];

  if (state.selectedSources.size === 0) {
    const defaults = data.settings?.autoCollect?.sources || state.hotspotSources.map((s) => s.id);
    defaults.forEach((s) => state.selectedSources.add(s));
  }

  if (!preserveSelection || !state.drafts.some((d) => d.id === state.selectedDraftId)) {
    state.selectedDraftId = state.drafts[0]?.id || '';
  }

  renderSidebar();
  renderMaterialsPanel();
  renderStudioPanel();
  renderLogsPanel();
  renderSettingsPanel();
  populateManualMaterialTracks();
}

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#mainNav .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${tab}`);
  });
}

function renderSidebar() {
  $('#badgeMaterials').textContent = state.materials.filter((m) => m.status !== 'ignored').length;
  $('#badgeDrafts').textContent = state.drafts.length;
  $('#badgePushed').textContent = state.drafts.filter((d) => d.status === 'pushed').length;

  const focusId = state.settings?.focusTrackId || '';
  const focusTrack = state.tracks.find((t) => t.trackId === focusId);
  $('#sidebarTracks').innerHTML = focusTrack
    ? `<div class="focus-pill">主攻赛道：${escapeHtml(focusTrack.shortName)}</div><div style="margin-top:6px">共加载 ${state.tracks.length} 个标准赛道</div>`
    : `<div>共加载 <strong>${state.tracks.length}</strong> 个手册与扩展赛道</div><div style="margin-top:3px;color:#7ee3ad">可在「04 赛道矩阵」做三问自测锁定主攻</div>`;
}

/* ==================== 01 热点素材池 ==================== */
function renderMaterialsPanel() {
  const trackContainer = $('#matTrackFilters');
  const countByTrack = {};
  state.materials.forEach((m) => {
    if (m.status === 'ignored') return;
    countByTrack[m.trackId] = (countByTrack[m.trackId] || 0) + 1;
  });
  const focusId = state.settings?.focusTrackId || '';
  const orderedTracks = [...state.tracks].sort((a, b) => {
    if (a.trackId === focusId) return -1;
    if (b.trackId === focusId) return 1;
    return (countByTrack[b.trackId] || 0) - (countByTrack[a.trackId] || 0);
  });
  const trackBtns = [
    { id: 'all', label: `全部赛道 (${state.materials.filter((m) => m.status !== 'ignored').length})` },
    ...orderedTracks.map((t) => {
      const cnt = countByTrack[t.trackId] || 0;
      const prefix = t.trackId === focusId ? '★ ' : '';
      return { id: t.trackId, label: `${prefix}${t.shortName}${cnt > 0 ? ` (${cnt})` : ''}` };
    }),
    { id: 'general', label: `其他热榜 (${countByTrack.general || 0})` },
  ];
  trackContainer.innerHTML = trackBtns
    .map(
      (b) =>
        `<button class="chip ${state.matTrackFilter === b.id ? 'active' : ''}" data-track="${escapeHtml(b.id)}">${escapeHtml(b.label)}</button>`,
    )
    .join('');

  $('#collectSourceChecks').innerHTML = state.hotspotSources
    .map(
      (s) => `
      <label>
        <input type="checkbox" data-source-id="${escapeHtml(s.id)}" ${state.selectedSources.has(s.id) ? 'checked' : ''} />
        ${escapeHtml(s.name)}
      </label>
    `,
    )
    .join('');

  const q = state.matSearch.trim().toLowerCase();
  const filtered = state.materials.filter((m) => {
    if (state.matTrackFilter !== 'all' && m.trackId !== state.matTrackFilter) return false;
    if (state.matStatusFilter !== 'all' && m.status !== state.matStatusFilter) return false;
    if (q) {
      const hay = `${m.title} ${m.summary} ${(m.matchedKeywords || []).join(' ')} ${m.sourceName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const grid = $('#materialGrid');
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <p style="font-size:15px;font-weight:600;color:var(--text);margin:0 0 6px">当前筛选下还没有素材</p>
        <p style="margin:0 0 14px">点击右上角「采集全网热点」自动拉取最新民生/热搜榜单，或手动导入对标文章链接。</p>
        <button class="btn btn-primary" onclick="document.getElementById('btnCollectHotspots').click()">立即采集全网热点</button>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((m) => {
      const isMatched = m.trackId && m.trackId !== 'general';
      const kws = (m.matchedKeywords || [])
        .slice(0, 4)
        .map((k) => `<span class="tag tag-kw">#${escapeHtml(k)}</span>`)
        .join('');
      const selectedTrackId = isMatched ? m.trackId : (state.settings?.defaultTrackId || state.tracks[0]?.trackId || 'marriage-family');
      const trackPicker = !m.draftId
        ? `<select class="mat-track-select" data-mat-track-select="${escapeHtml(m.id)}" title="选择派单赛道">
            ${state.tracks.map((t) => `<option value="${escapeHtml(t.trackId)}" ${t.trackId === selectedTrackId ? 'selected' : ''}>${escapeHtml(t.shortName)}</option>`).join('')}
          </select>`
        : '';
      const openDraftBtn = m.draftId
        ? `<button class="btn btn-secondary btn-sm" data-action="open-draft" data-draft-id="${escapeHtml(m.draftId)}">查看稿件</button>`
        : `${trackPicker}<button class="btn btn-primary btn-sm" data-action="create-draft" data-id="${escapeHtml(m.id)}">派单给 Agent →</button>`;

      return `
        <article class="mat-card ${isMatched ? 'is-matched' : ''}">
          <div class="mat-meta">
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <span class="tag tag-source">${escapeHtml(m.sourceName || '热点')}${m.rank ? ` #${m.rank}` : ''}</span>
              <span class="tag ${isMatched ? 'tag-track' : 'tag-general'}">${escapeHtml(trackNameById(m.trackId))}</span>
            </div>
            <span class="tag tag-status-${escapeHtml(m.status)}">${escapeHtml(STATUS_LABELS[m.status] || m.status)}</span>
          </div>
          <h3 class="mat-title">${escapeHtml(m.title)}</h3>
          ${m.summary ? `<p class="mat-summary">${escapeHtml(m.summary)}</p>` : ''}
          ${kws ? `<div class="mat-keywords">${kws}</div>` : ''}
          <div class="mat-actions">
            <div class="mat-actions-left">
              ${m.url ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(m.url)}" target="_blank" rel="noopener">原链接 ↗</a>` : ''}
              ${m.status === 'new' ? `<button class="btn btn-ghost btn-sm" data-action="select-mat" data-id="${escapeHtml(m.id)}">标为备选</button>` : ''}
              ${m.status !== 'ignored' ? `<button class="btn btn-ghost btn-sm" data-action="ignore-mat" data-id="${escapeHtml(m.id)}">忽略</button>` : ''}
            </div>
            <div class="mat-actions-right">
              ${openDraftBtn}
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

/* ==================== 02 创作与审核台 ==================== */
function getSelectedDraft() {
  return state.drafts.find((d) => d.id === state.selectedDraftId) || null;
}

function renderStudioPanel() {
  const filtered = state.drafts.filter((d) => state.draftStatusFilter === 'all' || d.status === state.draftStatusFilter);
  const listEl = $('#draftList');
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state" style="padding:26px 12px;font-size:12.5px">暂无该状态稿件<br/>可从热点池派单或导入历史成品</div>`;
  } else {
    listEl.innerHTML = filtered
      .map((d) => {
        const thumb = d.renderedCoverUrl || d.baseImageUrl;
        return `
          <div class="draft-item ${d.id === state.selectedDraftId ? 'active' : ''}" data-draft-id="${escapeHtml(d.id)}">
            ${thumb ? `<img class="draft-thumb" src="${escapeHtml(thumb)}" alt="" />` : `<div class="draft-thumb-placeholder">无图</div>`}
            <div class="draft-item-body">
              <div class="draft-item-title">${escapeHtml(d.title || '未命名稿件')}</div>
              <div class="draft-item-meta">
                <span class="tag tag-track">${escapeHtml(trackNameById(d.trackId))}</span>
                <span class="tag tag-status-${escapeHtml(d.status)}">${escapeHtml(STATUS_LABELS[d.status] || d.status)}</span>
                ${d.pendingAgentResult ? `<span class="tag tag-kw">有新产出</span>` : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  renderStudioEditor();
  renderPhonePreview();
}

function renderStudioEditor() {
  const editor = $('#studioEditor');
  const draft = getSelectedDraft();
  if (!draft) {
    editor.innerHTML = `
      <div class="empty-state">
        <p style="font-size:15px;font-weight:600;color:var(--text)">请选择左侧一篇稿件，或点击「导入历史成品」/ 从热点池派单</p>
        <div style="display:flex;gap:10px;justify-content:center;margin-top:14px">
          <button class="btn btn-secondary" onclick="document.getElementById('btnImportLegacy').click()">导入工作区已有成品</button>
          <button class="btn btn-primary" onclick="document.getElementById('btnNewBlankDraft').click()">新建空白贴图稿</button>
        </div>
      </div>
    `;
    return;
  }

  const v = draft.validation || { errors: [], warnings: [], titleLength: countChars(draft.title), titleLimit: 20, bodyChineseCount: 0, preferredRange: '200–300', totalImages: 0 };
  const coverCfg = draft.coverConfig || {};
  const opts = coverCfg.textStyleOptions || {};
  const compliance = draft.compliance || {};
  const track = state.tracks.find((t) => t.trackId === draft.trackId) || state.tracks[0];
  const meta = track?.handbookMeta || {};
  const aiMeta = AI_POLICY_META[meta.aiImagePolicy] || AI_POLICY_META.allow_labeled_ai;
  const palettes = Object.keys(track?.cover?.palettes || { slate: {}, market: {}, clay: {}, leaf: {} });
  const accounts = state.settings?.wechatAccounts || [];
  const rawPhotoCount = (draft.baseImagePath ? 1 : 0) + (draft.extraImages?.length || 0);

  const titleCount = countChars(draft.title);
  const coverTitle = coverCfg.coverTitle || draft.title || '';

  const alertsHtml = [
    ...v.errors.map((e) => `<div class="qa-alert err">✕ ${escapeHtml(e.message)}</div>`),
    ...v.warnings.map((w) => `<div class="qa-alert warn">! ${escapeHtml(w.message)}</div>`),
    v.errors.length === 0 ? `<div class="qa-alert ok">✓ 所有硬性规范（20字标题上限、无角标水印、安全红线、图片完整度）均已通过，可审核发布。</div>` : '',
  ].join('');

  const candidateHtml = (draft.titleCandidates || [])
    .map((c) => {
      const len = countChars(c);
      return `<button type="button" class="candidate-chip ${len > 20 ? 'over' : ''}" data-pick-title="${escapeHtml(c)}">${escapeHtml(c)} <strong>(${len}字)</strong></button>`;
    })
    .join('');

  const previewGridHtml = (draft.previewStyles || []).length > 0
    ? `<div class="style-preview-grid">
        ${draft.previewStyles
          .map(
            (p) => `
          <div class="style-card ${coverCfg.textStyle === p.styleId ? 'active' : ''}" data-pick-style="${escapeHtml(p.styleId)}">
            <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.name)}" />
            <div class="style-card-info">${escapeHtml(p.name)}</div>
          </div>
        `,
          )
          .join('')}
      </div>`
    : `<div class="muted-text" style="margin:0">点击上方「生成 9 套版式对比预览」，一次性查看 8 套叠字/卡片版式（含手写金句卡、单点知识卡、叠放标签）+ 纯图无字效果并直接点选。</div>`;

  const extraImgsHtml = (draft.extraImages || [])
    .map(
      (img) => `
      <div class="extra-img-box">
        <img src="${escapeHtml(img.url)}" alt="" />
        <button class="extra-img-del" data-del-extra="${escapeHtml(img.id)}" title="删除此配图">✕</button>
      </div>
    `,
    )
    .join('');

  const breakdown = draft.breakdownAnalysis || {};
  const hasBreakdown = Object.values(breakdown).some(Boolean);

  editor.innerHTML = `
    <div class="editor-topbar">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <select id="edTrack" class="input" style="width:auto">
          ${state.tracks.map((t) => `<option value="${escapeHtml(t.trackId)}" ${t.trackId === draft.trackId ? 'selected' : ''}>${escapeHtml(t.shortName)}</option>`).join('')}
        </select>
        <span class="tag tag-status-${escapeHtml(draft.status)}">${escapeHtml(STATUS_LABELS[draft.status] || draft.status)}</span>
        ${draft.publishInfo?.draftMediaId ? `<span class="tag tag-track">草稿ID: ${escapeHtml(draft.publishInfo.draftMediaId.slice(0, 12))}...</span>` : ''}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="btnSaveDraft">保存修改</button>
        <button class="btn btn-secondary btn-sm" id="btnApproveDraft">${draft.status === 'approved' ? '已审核通过 ✓' : '标记审核通过'}</button>
        <button class="btn btn-secondary btn-sm" id="btnExportPack">导出交付包</button>
        <button class="btn btn-primary btn-sm" id="btnPushWechat">推送微信草稿箱</button>
        <button class="btn btn-danger-ghost btn-sm" id="btnDeleteDraft">删除</button>
      </div>
    </div>

    <div class="agent-banner">
      <div class="agent-banner-text">
        <strong>Agent 半自动协同：</strong>
        ${draft.pendingAgentResult ? '检测到 Agent 已写回最新创作结果，点击右侧立即同步并渲染封面！' : '可生成派单指令发给对话中的我创作文案与底图，写完后一键同步回工作台。'}
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-secondary btn-sm" id="btnShowAgentPrompt">查看/生成派单指令</button>
        <button class="btn btn-accent btn-sm" id="btnSyncAgentResult">同步 Agent 产出</button>
      </div>
    </div>

    ${meta.writingGuide ? `
    <div class="track-guide-banner">
      <div class="track-guide-head">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <strong>${escapeHtml(track.trackName)} · 实战锦囊</strong>
          ${meta.quadrantLabel ? `<span class="tag tag-source">${escapeHtml(meta.quadrantLabel)}</span>` : ''}
          <span class="tag ${aiMeta.cls}">${aiMeta.label}</span>
          ${meta.coverLayoutRecommendation === 'collage-4' ? `<span class="tag tag-kw">推荐 3~4 图拼图叠字</span>` : ''}
        </div>
      </div>
      <div><strong>写法要点：</strong>${escapeHtml(meta.writingGuide)}</div>
      <div><strong>素材与做图：</strong>${escapeHtml(meta.aiImageRule || '')}</div>
      <div style="color:#a82022"><strong>赛道红线：</strong>${escapeHtml(meta.redlines || '')}</div>
    </div>` : ''}

    <div class="qa-card">
      <div class="qa-metrics">
        <div class="qa-metric">
          <div class="qa-metric-label">最终标题字数</div>
          <div class="qa-metric-val ${titleCount > 20 || titleCount === 0 ? 'err' : 'ok'}">${titleCount} / 20 字</div>
        </div>
        <div class="qa-metric">
          <div class="qa-metric-label">正文中文数（推荐 ${escapeHtml(v.preferredRange)}）</div>
          <div class="qa-metric-val ${v.bodyChineseCount < 80 || v.bodyChineseCount > 1000 ? 'warn' : 'ok'}">${v.bodyChineseCount} 字</div>
        </div>
        <div class="qa-metric">
          <div class="qa-metric-label">贴图号配图数</div>
          <div class="qa-metric-val ${v.totalImages === 0 ? 'err' : 'ok'}">${v.totalImages} / 20 张</div>
        </div>
        <div class="qa-metric">
          <div class="qa-metric-label">封面无角标保护</div>
          <div class="qa-metric-val ok">已强制锁定</div>
        </div>
      </div>
      <div class="qa-alerts">${alertsHtml}</div>

      <div class="compliance-box">
        <div class="form-row-2">
          <div class="form-group">
            <label><span>底线 1 · 图片与经历来源声明</span></label>
            <select id="edImageOrigin" class="input">
              <option value="" ${!compliance.imageOrigin ? 'selected' : ''}>请选择图片/经历来源...</option>
              <option value="self_shot" ${compliance.imageOrigin === 'self_shot' ? 'selected' : ''}>本人实拍 / 亲身真实经历</option>
              <option value="authorized" ${compliance.imageOrigin === 'authorized' ? 'selected' : ''}>已获明确授权素材 / 实名核对</option>
              <option value="official_media" ${compliance.imageOrigin === 'official_media' ? 'selected' : ''}>官方原文 / 公开报道 / 合规剧照</option>
              <option value="ai_illustration" ${compliance.imageOrigin === 'ai_illustration' ? 'selected' : ''}>AI 匿名示意底图（非真实证据）</option>
            </select>
          </div>
          <div class="form-group">
            <label><span>底线 3 · 政策/健康/数据/新闻权威出处</span></label>
            <input type="text" id="edSourceCitation" class="input" value="${escapeHtml(compliance.sourceCitation || '')}" placeholder="如：卫健委科普 / 官方通报日期 / 原著书名（查不到不写）" />
          </div>
        </div>
        <div class="bottom-line-checks">
          <label><input type="checkbox" id="edCheckBL1" ${compliance.checkedOrigin ? 'checked' : ''} /> ① 已确认图和经历是本人或有授权</label>
          <label><input type="checkbox" id="edCheckBL2" ${compliance.checkedVisible ? 'checked' : ''} /> ② 文案写图里可见细节，无“绝了/震惊”</label>
          <label><input type="checkbox" id="edCheckBL3" ${compliance.checkedCitation ? 'checked' : ''} /> ③ 政策/健康/收入/新闻均已核实出处</label>
        </div>
      </div>
    </div>

    <div class="section-card">
      <div class="section-card-header">
        <h3>文案审核与微调</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <select id="edMode" class="input" style="width:auto;padding:4px 8px;font-size:12.5px" title="选择贴图号内容字数模式">
            <option value="standard" ${(draft.mode || 'standard') === 'standard' ? 'selected' : ''}>标准模式（推荐区间）</option>
            <option value="one-liner" ${draft.mode === 'one-liner' ? 'selected' : ''}>一句话神评（12~65字·不复读图）</option>
            <option value="story" ${draft.mode === 'story' ? 'selected' : ''}>故事长文模式</option>
          </select>
          <select id="edWechatAccount" class="input" style="width:auto;padding:4px 8px;font-size:12.5px" title="选择推送目标公众号">
            ${accounts.map((a) => `<option value="${escapeHtml(a.id)}">推送到：${escapeHtml(a.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-group">
        <label>
          <span>最终标题（严格 ≤ 20 字符，微信贴图号硬上限）</span>
          <span class="char-counter ${titleCount > 20 ? 'over' : 'ok'}" id="edTitleCounter">${titleCount} / 20</span>
        </label>
        <input type="text" id="edTitle" class="input" value="${escapeHtml(draft.title || '')}" placeholder="输入 20 字以内的贴图号标题..." />
      </div>

      ${candidateHtml ? `
      <div class="form-group">
        <label><span>候选标题（点击一键应用到最终标题与封面）</span></label>
        <div class="candidate-list">${candidateHtml}</div>
      </div>` : ''}

      <div class="form-group">
        <label>
          <span>贴图号正文</span>
          <span class="muted-text" style="margin:0">空行分段；强视觉赛道可切换上方「一句话神评」模式，勿写强迫扣 1 句</span>
        </label>
        <textarea id="edBody" class="input textarea" rows="8" placeholder="编写或由 Agent 同步正文内容...">${escapeHtml(draft.body || '')}</textarea>
      </div>

      <div class="form-group">
        <label>
          <span>评论区 3 条自然首评切入点（每行一条 · 助力跨过评论区广告 3 留言门槛）</span>
          <button type="button" class="btn btn-ghost btn-sm" id="btnCopyCommentHooks" style="padding:2px 8px;font-size:12px">一键复制首评</button>
        </label>
        <textarea id="edCommentHooks" class="input textarea" rows="3" placeholder="放 2~3 条自然、好接话的留言或补充细节（非强迫催评），发布后可先留言暖场...">${escapeHtml((draft.commentHooks || []).join('\n'))}</textarea>
      </div>
    </div>

    <div class="section-card">
      <div class="section-card-header">
        <h3>封面实时叠字与新图式工坊（1200×1600 PNG · 4×9 引擎）</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <label class="btn btn-secondary btn-sm" style="cursor:pointer">
            上传/替换无字底图
            <input type="file" id="edBaseImageUpload" accept="image/png,image/jpeg,image/webp" hidden />
          </label>
          <button class="btn btn-secondary btn-sm" id="btnRenderPreviews">生成 9 套版式对比预览</button>
          <button class="btn btn-primary btn-sm" id="btnRenderCover">立即渲染完成图</button>
        </div>
      </div>

      ${previewGridHtml}

      <div class="form-row-2">
        <div class="form-group">
          <label>
            <span>封面底图版面形态（支持 3~4 图生活照拼图叠字）</span>
            <span class="muted-text" style="margin:0">当前可用素材图：${rawPhotoCount} 张</span>
          </label>
          <select id="edLayoutMode" class="input">
            ${(state.coverLayoutModes.length ? state.coverLayoutModes : [{ id: 'single', name: '单图封面' }, { id: 'collage-2', name: '上下双拼' }, { id: 'collage-3', name: '三图拼图' }, { id: 'collage-4', name: '四宫格拼图' }])
              .map((m) => `<option value="${escapeHtml(m.id)}" ${(coverCfg.layoutMode || 'single') === m.id ? 'selected' : ''}>${escapeHtml(m.name)}${meta.coverLayoutRecommendation === m.id ? '（本赛道推荐）' : ''}</option>`)
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label><span>可选副标题 / 知识卡解读 / 手写卡正文</span></label>
          <input type="text" id="edSubtitle" class="input" value="${escapeHtml(coverCfg.subtitle || '')}" placeholder="普通版式可留空；知识卡作底部解读，手写卡作正文" />
        </div>
      </div>

      <div class="form-group">
        <label><span>封面叠字文本（可按 Enter 主动控制语义断句）</span></label>
        <textarea id="edCoverTitle" class="input textarea" rows="2">${escapeHtml(coverTitle)}</textarea>
      </div>

      <div class="form-row-3">
        <div class="form-group">
          <label>叠字版式</label>
          <select id="edTextStyle" class="input">
            ${state.coverStyles.map((s) => `<option value="${escapeHtml(s.id)}" ${(coverCfg.textStyle || 'top-gradient') === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>位置</label>
          <select id="edPlacement" class="input">
            <option value="" ${!opts.placement ? 'selected' : ''}>跟随版式默认</option>
            <option value="top" ${opts.placement === 'top' ? 'selected' : ''}>上方</option>
            <option value="middle" ${opts.placement === 'middle' ? 'selected' : ''}>居中</option>
            <option value="bottom" ${opts.placement === 'bottom' ? 'selected' : ''}>下方</option>
          </select>
        </div>
        <div class="form-group">
          <label>对齐方式</label>
          <select id="edAlign" class="input">
            <option value="" ${!opts.align ? 'selected' : ''}>跟随版式默认</option>
            <option value="left" ${opts.align === 'left' ? 'selected' : ''}>左对齐</option>
            <option value="center" ${opts.align === 'center' ? 'selected' : ''}>居中对齐</option>
          </select>
        </div>
      </div>

      <div class="form-row-3">
        <div class="form-group">
          <label>配色预设</label>
          <select id="edPalette" class="input">
            ${palettes.map((p) => `<option value="${escapeHtml(p)}" ${(coverCfg.palette || 'slate') === p ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label><span>字号缩放</span><span id="edFontScaleVal">${opts.fontScale || 1}x</span></label>
          <input type="range" id="edFontScale" min="0.75" max="1.25" step="0.05" value="${opts.fontScale || 1}" />
        </div>
        <div class="form-group">
          <label><span>垂直微调（防挡脸）</span><span id="edOffsetYVal">${opts.offsetY || 0}px</span></label>
          <input type="range" id="edOffsetY" min="-280" max="280" step="10" value="${opts.offsetY || 0}" />
        </div>
      </div>

      <div class="form-row-2" style="align-items:center">
        <div class="form-group">
          <label>自定义主字色（可选 #HEX）</label>
          <input type="text" id="edTitleColor" class="input" value="${escapeHtml(opts.titleColor || '')}" placeholder="留空用默认，如 #FFFFFF" />
        </div>
        <div class="form-group" style="padding-top:16px">
          <label class="switch-label" style="font-size:12.5px;cursor:pointer">
            <input type="checkbox" id="edAiSceneLabel" ${coverCfg.aiSceneLabel ? 'checked' : ''} />
            <span>合规标注：在左下角加轻量「AI 场景示意」（实拍图保持不勾选）</span>
          </label>
        </div>
      </div>

      <div class="form-group">
        <label><span>附加轮播配图（贴图号第 2~20 张，可选）</span></label>
        <div class="extra-images-strip">
          ${extraImgsHtml}
          <label class="btn btn-secondary btn-sm" style="cursor:pointer">
            + 添加轮播配图
            <input type="file" id="edExtraImageUpload" accept="image/png,image/jpeg,image/webp" hidden />
          </label>
        </div>
      </div>
    </div>

    ${hasBreakdown ? `
    <div class="section-card">
      <div class="section-card-header"><h3>创作拆解与事实边界说明</h3></div>
      <div style="font-size:12.5px;color:var(--text-muted);display:flex;flex-direction:column;gap:6px">
        ${breakdown.angle ? `<div><strong>切入角度：</strong>${escapeHtml(breakdown.angle)}</div>` : ''}
        ${breakdown.titleStructure ? `<div><strong>标题结构：</strong>${escapeHtml(breakdown.titleStructure)}</div>` : ''}
        ${breakdown.emotionLanding ? `<div><strong>情绪落点：</strong>${escapeHtml(breakdown.emotionLanding)}</div>` : ''}
        ${breakdown.factBoundary ? `<div><strong>事实边界：</strong>${escapeHtml(breakdown.factBoundary)}</div>` : ''}
        ${breakdown.imageStrategy ? `<div><strong>配图策略：</strong>${escapeHtml(breakdown.imageStrategy)}</div>` : ''}
      </div>
    </div>` : ''}
  `;

  bindStudioEditorEvents(draft);
}

function collectEditorFormValues(draft) {
  const title = $('#edTitle').value.trim();
  const body = $('#edBody').value;
  const trackId = $('#edTrack').value;
  const mode = $('#edMode')?.value || draft.mode || 'standard';
  const textStyle = $('#edTextStyle').value;
  const commentHooks = ($('#edCommentHooks')?.value || '')
    .split(/\r?\n/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    trackId,
    mode,
    title,
    body,
    commentHooks,
    compliance: {
      imageOrigin: $('#edImageOrigin')?.value || '',
      sourceCitation: $('#edSourceCitation')?.value.trim() || '',
      checkedOrigin: Boolean($('#edCheckBL1')?.checked),
      checkedVisible: Boolean($('#edCheckBL2')?.checked),
      checkedCitation: Boolean($('#edCheckBL3')?.checked),
    },
    coverConfig: {
      ...(draft.coverConfig || {}),
      layoutMode: $('#edLayoutMode')?.value || 'single',
      overlayMode: textStyle === 'none' ? 'none' : 'title',
      textStyle,
      palette: $('#edPalette').value,
      coverTitle: $('#edCoverTitle').value.trim() || title,
      subtitle: $('#edSubtitle').value.trim(),
      aiSceneLabel: Boolean($('#edAiSceneLabel')?.checked),
      textStyleOptions: {
        placement: $('#edPlacement').value,
        align: $('#edAlign').value,
        fontScale: Number($('#edFontScale').value) || 1,
        offsetY: Number($('#edOffsetY')?.value) || 0,
        titleColor: $('#edTitleColor').value.trim(),
        accentColor: draft.coverConfig?.textStyleOptions?.accentColor || '',
        cardColor: draft.coverConfig?.textStyleOptions?.cardColor || '',
      },
    },
  };
}

function bindStudioEditorEvents(draft) {
  $('#edTitle').addEventListener('input', (e) => {
    const val = e.target.value;
    const len = countChars(val);
    const counter = $('#edTitleCounter');
    counter.textContent = `${len} / 20`;
    counter.className = `char-counter ${len > 20 ? 'over' : 'ok'}`;
    const phoneTitle = $('#phonePreviewTitle');
    if (phoneTitle) phoneTitle.textContent = val || '未填写标题';
  });

  $('#edBody').addEventListener('input', (e) => {
    const phoneBody = $('#phonePreviewBody');
    if (phoneBody) phoneBody.textContent = e.target.value || '暂无正文内容';
  });

  $('#edFontScale').addEventListener('input', (e) => {
    $('#edFontScaleVal').textContent = `${e.target.value}x`;
  });

  $('#edOffsetY')?.addEventListener('input', (e) => {
    $('#edOffsetYVal').textContent = `${e.target.value}px`;
  });

  $('#btnCopyCommentHooks')?.addEventListener('click', () => {
    const txt = ($('#edCommentHooks')?.value || '').trim();
    if (!txt) return toast('请先填写 2~3 条自然首评切入点', 'error');
    copyText(txt, '已复制评论区首评切入点');
  });

  document.querySelectorAll('[data-pick-title]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picked = btn.dataset.pickTitle;
      $('#edTitle').value = picked;
      $('#edCoverTitle').value = picked;
      $('#edTitle').dispatchEvent(new Event('input'));
      toast('已切换标题，点击「立即渲染完成图」即可同步封面', 'success');
    });
  });

  document.querySelectorAll('[data-pick-style]').forEach((card) => {
    card.addEventListener('click', async () => {
      const styleId = card.dataset.pickStyle;
      $('#edTextStyle').value = styleId;
      $('#edPlacement').value = '';
      $('#edAlign').value = '';
      await handleRenderCover(draft);
    });
  });

  document.querySelectorAll('[data-del-extra]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const updated = await api(`/api/drafts/${draft.id}/remove-extra-image`, {
          method: 'POST',
          body: { imageId: btn.dataset.delExtra },
        });
        replaceDraftInState(updated);
        toast('已移除配图', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  $('#edBaseImageUpload').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      toast('正在上传底图并重新渲染封面...');
      const dataUrl = await fileToDataUrl(file);
      const updated = await api(`/api/drafts/${draft.id}/upload-image`, {
        method: 'POST',
        body: { role: 'base', dataUrl },
      });
      replaceDraftInState(updated);
      toast('底图上传成功，已完成 1200×1600 封面渲染', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#edExtraImageUpload').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const updated = await api(`/api/drafts/${draft.id}/upload-image`, {
        method: 'POST',
        body: { role: 'extra', dataUrl },
      });
      replaceDraftInState(updated);
      toast('已添加轮播配图', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnSaveDraft').addEventListener('click', async () => {
    try {
      const payload = collectEditorFormValues(draft);
      const updated = await api(`/api/drafts/${draft.id}`, { method: 'PATCH', body: payload });
      replaceDraftInState(updated);
      toast('稿件已保存', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnRenderCover').addEventListener('click', () => handleRenderCover(draft));

  $('#btnRenderPreviews').addEventListener('click', async () => {
    const btn = $('#btnRenderPreviews');
    btn.disabled = true;
    btn.textContent = '渲染 9 套版式中...';
    try {
      const payload = collectEditorFormValues(draft);
      await api(`/api/drafts/${draft.id}`, { method: 'PATCH', body: payload });
      const updated = await api(`/api/drafts/${draft.id}/render-previews`, {
        method: 'POST',
        body: { coverConfig: payload.coverConfig },
      });
      replaceDraftInState(updated);
      toast('9 套版式对比预览已全部生成！', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '生成 9 套版式对比预览';
    }
  });

  $('#btnApproveDraft').addEventListener('click', async () => {
    try {
      const payload = collectEditorFormValues(draft);
      payload.status = 'approved';
      const updated = await api(`/api/drafts/${draft.id}`, { method: 'PATCH', body: payload });
      replaceDraftInState(updated);
      toast('已标记为「审核通过」', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnShowAgentPrompt').addEventListener('click', async () => {
    try {
      let current = draft;
      if (!current.agentTask) {
        current = await api(`/api/drafts/${draft.id}/agent-task`, { method: 'POST' });
        replaceDraftInState(current);
      }
      openAgentTaskModal(current);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnSyncAgentResult').addEventListener('click', async () => {
    try {
      const updated = await api(`/api/drafts/${draft.id}/sync-agent-result`, { method: 'POST', body: {} });
      replaceDraftInState(updated);
      toast('已成功同步 Agent 创作文案与封面！', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnPushWechat').addEventListener('click', async () => {
    const btn = $('#btnPushWechat');
    btn.disabled = true;
    btn.textContent = '推送中...';
    try {
      const payload = collectEditorFormValues(draft);
      await api(`/api/drafts/${draft.id}`, { method: 'PATCH', body: payload });
      const accountId = $('#edWechatAccount')?.value || '';
      const res = await api(`/api/drafts/${draft.id}/push-wechat`, {
        method: 'POST',
        body: { accountId },
      });
      replaceDraftInState(res.draft);
      await bootstrap(true);
      toast(`已推送到公众号贴图号草稿箱！草稿 ID：${res.pushResult.draftMediaId}`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '推送微信草稿箱';
    }
  });

  $('#btnExportPack').addEventListener('click', async () => {
    try {
      const payload = collectEditorFormValues(draft);
      await api(`/api/drafts/${draft.id}`, { method: 'PATCH', body: payload });
      const res = await api(`/api/drafts/${draft.id}/export-pack`, { method: 'POST', body: {} });
      toast(`已导出交付包到：${res.exportDir}`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnDeleteDraft').addEventListener('click', async () => {
    if (!confirm(`确定删除稿件「${draft.title || draft.id}」吗？`)) return;
    try {
      await api(`/api/drafts/${draft.id}`, { method: 'DELETE' });
      await bootstrap(false);
      toast('稿件已删除', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

async function handleRenderCover(draft) {
  try {
    const payload = collectEditorFormValues(draft);
    await api(`/api/drafts/${draft.id}`, { method: 'PATCH', body: payload });
    const updated = await api(`/api/drafts/${draft.id}/render-cover`, {
      method: 'POST',
      body: { title: payload.title, coverConfig: payload.coverConfig },
    });
    replaceDraftInState(updated);
    toast('1200×1600 无角标封面完成图已更新', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function replaceDraftInState(updated) {
  const idx = state.drafts.findIndex((d) => d.id === updated.id);
  if (idx !== -1) state.drafts[idx] = updated;
  else state.drafts.unshift(updated);
  state.selectedDraftId = updated.id;
  renderSidebar();
  renderStudioPanel();
}

function renderPhonePreview() {
  const container = $('#studioPreview');
  const draft = getSelectedDraft();
  if (!draft) {
    container.innerHTML = '';
    return;
  }

  const slides = [];
  if (draft.renderedCoverUrl) slides.push(draft.renderedCoverUrl);
  else if (draft.baseImageUrl) slides.push(draft.baseImageUrl);
  (draft.extraImages || []).forEach((img) => slides.push(img.url));

  if (state.previewSlideIndex >= slides.length) state.previewSlideIndex = 0;
  const currentImg = slides[state.previewSlideIndex] || '';

  container.innerHTML = `
    <div class="phone-frame">
      <div class="phone-screen">
        <div class="phone-statusbar">
          <span>14:20</span>
          <span>5G · 92%</span>
        </div>
        <div class="phone-topbar">
          <span>‹</span>
          <span>${escapeHtml(trackNameById(draft.trackId))} · 贴图号预览</span>
          <span>•••</span>
        </div>
        <div class="phone-content">
          <div class="phone-carousel">
            ${
              currentImg
                ? `<img src="${escapeHtml(currentImg)}" alt="封面预览" />`
                : `<div class="carousel-empty">尚未生成封面图<br/>上传底图或点击「立即渲染完成图」</div>`
            }
            ${
              slides.length > 1
                ? `
                  <button class="carousel-nav carousel-prev" id="btnSlidePrev">‹</button>
                  <button class="carousel-nav carousel-next" id="btnSlideNext">›</button>
                `
                : ''
            }
          </div>
          ${
            slides.length > 1
              ? `<div class="carousel-dots">${slides.map((_, i) => `<span class="carousel-dot ${i === state.previewSlideIndex ? 'active' : ''}"></span>`).join('')}</div>`
              : ''
          }
          <div class="phone-article">
            <h4 class="phone-title" id="phonePreviewTitle">${escapeHtml(draft.title || '未填写标题')}</h4>
            <div class="phone-body" id="phonePreviewBody">${escapeHtml(draft.body || '暂无正文内容')}</div>
          </div>
        </div>
        <div class="phone-bottom-bar">
          <span>写留言...</span>
          <span>♡ 赞 · ☆ 收藏 · ↗ 转发</span>
        </div>
      </div>
    </div>
    <div class="preview-quick-actions">
      <button class="btn btn-secondary btn-sm" id="btnCopyTitle">复制标题</button>
      <button class="btn btn-secondary btn-sm" id="btnCopyBody">复制正文</button>
      ${
        (draft.commentHooks || []).length > 0
          ? `<button class="btn btn-secondary btn-sm" style="grid-column:1/-1" id="btnQuickCopyHooks">复制 3 条自然首评（破评论广告门槛）</button>`
          : ''
      }
      ${
        currentImg
          ? `<a class="btn btn-secondary btn-sm" style="grid-column:1/-1;text-decoration:none" href="${escapeHtml(currentImg)}" download="${escapeHtml(draft.title || draft.id)}.png">下载当前 1200×1600 完成图</a>`
          : ''
      }
    </div>
    <div class="one-second-test-card">
      <div class="one-second-title">手机信息流 · 一秒缩略图测试</div>
      <div class="one-second-desc">模拟真实双列推荐流大小：看主体和字能否 1 秒看清、不挡人脸</div>
      <div class="one-second-feed-card">
        ${
          currentImg
            ? `<img src="${escapeHtml(currentImg)}" alt="一秒缩略图测试" />`
            : `<div class="one-second-empty">暂无封面图</div>`
        }
        <div class="one-second-feed-title">${escapeHtml(draft.title || '未填写标题')}</div>
      </div>
    </div>
  `;

  $('#btnSlidePrev')?.addEventListener('click', () => {
    state.previewSlideIndex = (state.previewSlideIndex - 1 + slides.length) % slides.length;
    renderPhonePreview();
  });
  $('#btnSlideNext')?.addEventListener('click', () => {
    state.previewSlideIndex = (state.previewSlideIndex + 1) % slides.length;
    renderPhonePreview();
  });
  $('#btnCopyTitle')?.addEventListener('click', () => copyText($('#edTitle')?.value || draft.title || '', '已复制最终标题'));
  $('#btnCopyBody')?.addEventListener('click', () => copyText($('#edBody')?.value || draft.body || '', '已复制贴图号正文'));
  $('#btnQuickCopyHooks')?.addEventListener('click', () =>
    copyText((draft.commentHooks || []).join('\n'), '已复制自然首评参考'),
  );
}

/* ==================== 03 推送记录 ==================== */
function renderLogsPanel() {
  const el = $('#publishLogsList');
  if (state.publishLogs.length === 0) {
    el.innerHTML = `<div class="empty-state" style="border:none">还没有推送记录。在「创作与审核台」审核完稿件后点击「推送微信草稿箱」即可记录于此。</div>`;
    return;
  }
  el.innerHTML = state.publishLogs
    .map(
      (log) => `
      <div class="log-row">
        <div>
          <div style="font-weight:700;margin-bottom:4px">
            <span class="tag ${log.status === 'success' ? 'tag-status-pushed' : 'tag-status-ignored'}" style="margin-right:6px">
              ${log.status === 'success' ? '推送成功' : '推送失败'}
            </span>
            ${escapeHtml(log.title || log.draftId)}
          </div>
          <div class="muted-text" style="margin:0">${escapeHtml(log.message)}</div>
        </div>
        <div style="text-align:right;font-size:12px;color:var(--text-muted);white-space:nowrap">
          <div>${escapeHtml(log.accountName || '公众号')}</div>
          <div>${formatTime(log.createdAt)}</div>
        </div>
      </div>
    `,
    )
    .join('');
}

/* ==================== 04 系统设置 ==================== */
function renderSettingsPanel() {
  const s = state.settings;
  if (!s) return;

  $('#setAutoCollectEnabled').checked = Boolean(s.autoCollect?.enabled);
  $('#setAutoCollectInterval').value = s.autoCollect?.intervalMinutes || 120;
  $('#lastAutoCollectInfo').textContent = s.autoCollect?.lastRunAt
    ? `上次热点采集时间：${new Date(s.autoCollect.lastRunAt).toLocaleString('zh-CN')}`
    : '尚未执行过自动采集';

  const accEl = $('#wechatAccountsEditor');
  accEl.innerHTML = (s.wechatAccounts || [])
    .map(
      (acc, i) => `
      <div class="wechat-acc-card" data-acc-index="${i}" data-acc-id="${escapeHtml(acc.id)}">
        <div class="form-row-2">
          <div class="form-group">
            <label>公众号备注名</label>
            <input type="text" class="input acc-name" value="${escapeHtml(acc.name || '')}" />
          </div>
          <div class="form-group">
            <label>绑定赛道</label>
            <select class="input acc-track">
              <option value="all" ${acc.trackId === 'all' ? 'selected' : ''}>全部赛道通用</option>
              ${state.tracks.map((t) => `<option value="${escapeHtml(t.trackId)}" ${acc.trackId === t.trackId ? 'selected' : ''}>${escapeHtml(t.shortName)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>开发者 AppID</label>
            <input type="text" class="input acc-appid" value="${escapeHtml(acc.appId || '')}" placeholder="wx..." />
          </div>
          <div class="form-group">
            <label>开发者 AppSecret ${acc.hasSecret ? '（已保存，留空则保持不变）' : ''}</label>
            <input type="password" class="input acc-secret" value="" placeholder="${acc.hasSecret ? acc.appSecretMasked : '请输入 AppSecret'}" />
          </div>
        </div>
        <div class="form-row-inline" style="margin:0">
          <div style="display:flex;gap:14px;flex-wrap:wrap">
            <label class="switch-label" style="font-size:12.5px">
              <input type="checkbox" class="acc-comment" ${acc.needOpenComment ? 'checked' : ''} /> 开启留言
            </label>
            <label class="switch-label" style="font-size:12.5px">
              <input type="checkbox" class="acc-fans" ${acc.onlyFansCanComment ? 'checked' : ''} /> 仅关注后可留言
            </label>
          </div>
          <div style="display:flex;gap:6px">
            <button class="btn btn-secondary btn-sm btn-test-acc" data-acc-index="${i}">测试连接</button>
            ${s.wechatAccounts.length > 1 ? `<button class="btn btn-danger-ghost btn-sm btn-remove-acc" data-acc-index="${i}">移除</button>` : ''}
          </div>
        </div>
        ${acc.lastTestStatus ? `<div class="muted-text" style="margin:0">最近测试：${escapeHtml(acc.lastTestStatus)}</div>` : ''}
      </div>
    `,
    )
    .join('');

  accEl.querySelectorAll('.btn-test-acc').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.accIndex);
      const card = accEl.querySelector(`[data-acc-index="${idx}"]`);
      const accountId = card.dataset.accId;
      const appId = card.querySelector('.acc-appid').value.trim();
      const appSecret = card.querySelector('.acc-secret').value.trim();
      btn.disabled = true;
      btn.textContent = '测试中...';
      try {
        const res = await api('/api/wechat/test', {
          method: 'POST',
          body: { accountId, appId, appSecret },
        });
        toast(res.draftPermission.note, res.draftPermission.ok ? 'success' : 'error');
        await bootstrap(true);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '测试连接';
      }
    });
  });

  accEl.querySelectorAll('.btn-remove-acc').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.accIndex);
      state.settings.wechatAccounts.splice(idx, 1);
      renderSettingsPanel();
    });
  });

  const kwEl = $('#trackKeywordsEditor');
  kwEl.innerHTML = state.tracks
    .map((t) => {
      const kws = (s.trackKeywords?.[t.trackId] || []).join('，');
      return `
        <div class="form-group" style="margin-bottom:12px">
          <label>${escapeHtml(t.trackName)} 匹配关键词（用逗号分隔）</label>
          <textarea class="input textarea track-kw-input" data-track-id="${escapeHtml(t.trackId)}" rows="2">${escapeHtml(kws)}</textarea>
        </div>
      `;
    })
    .join('');

  renderTrackManageGrid();
}

function renderThreeQuestionsTool() {
  const sel = $('#tqTrackSelect');
  if (!sel || state.tracks.length === 0) return;
  const currentVal = sel.value || state.settings?.focusTrackId || state.tracks[0].trackId;
  sel.innerHTML = state.tracks
    .map((t) => {
      const m = t.handbookMeta || {};
      return `<option value="${escapeHtml(t.trackId)}" ${t.trackId === currentVal ? 'selected' : ''}>${escapeHtml(t.shortName)}（做图${m.imageDifficulty || '中'} · 爆点${m.hookPotential || '中'}）</option>`;
    })
    .join('');

  const focusId = state.settings?.focusTrackId || '';
  const focusTrack = state.tracks.find((t) => t.trackId === focusId);
  $('#focusTrackBadgeWrap').innerHTML = focusTrack
    ? `<span class="tag tag-track" style="font-size:12.5px;padding:5px 10px">★ 当前主攻赛道：${escapeHtml(focusTrack.shortName)}</span>`
    : `<span class="tag tag-general" style="font-size:12px;padding:4px 10px">尚未锁定主攻赛道</span>`;

  updateThreeQuestionsSummary();
}

function updateThreeQuestionsSummary() {
  const sel = $('#tqTrackSelect');
  const box = $('#tqTrackSummary');
  if (!sel || !box) return;
  const t = state.tracks.find((item) => item.trackId === sel.value) || state.tracks[0];
  if (!t) return;
  const m = t.handbookMeta || {};
  const aiMeta = AI_POLICY_META[m.aiImagePolicy] || AI_POLICY_META.allow_labeled_ai;
  box.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:2px">
      <span class="tag tag-source">${escapeHtml(m.quadrantLabel || '扩展赛道')}</span>
      <span class="tag ${aiMeta.cls}">${aiMeta.label}</span>
    </div>
    <div><strong>素材与做图：</strong>${escapeHtml(m.aiImageRule || t.visualRule || '—')}</div>
    <div><strong>写法要点：</strong>${escapeHtml(m.writingGuide || t.description || '—')}</div>
    <div><strong>变现与 IP：</strong>${escapeHtml(m.monetization || '—')}</div>
    <div style="color:#a82022"><strong>红线：</strong>${escapeHtml(m.redlines || '—')}</div>
  `;
}

function updateThreeQuestionsLockState() {
  const allChecked = $('#tqQ1')?.checked && $('#tqQ2')?.checked && $('#tqQ3')?.checked;
  const btn = $('#btnLockFocusTrack');
  const hint = $('#tqHintText');
  if (btn) btn.disabled = !allChecked;
  if (hint) {
    hint.textContent = allChecked
      ? '三问全部答“能”！可以锁定为你现阶段的唯一主攻赛道'
      : '需三问全答“能”才建议定方向，避免中途断更';
  }
}

function renderTrackManageGrid() {
  const grid = $('#trackManageGrid');
  if (!grid) return;
  const countEl = $('#trackTotalCount');
  if (countEl) countEl.textContent = String(state.tracks.length);

  renderThreeQuestionsTool();

  const focusId = state.settings?.focusTrackId || '';
  const grouped = { q1: [], q2: [], q3: [], q4: [] };
  state.tracks.forEach((t) => {
    const q = t.handbookMeta?.quadrant;
    if (grouped[q]) grouped[q].push(t);
    else grouped.q4.push(t);
  });

  grid.innerHTML = QUADRANT_ORDER.map((q) => {
    const list = grouped[q.id] || [];
    if (list.length === 0) return '';
    return `
      <div class="quadrant-block ${q.id}">
        <div class="quadrant-header">
          <span>${escapeHtml(q.title)}（${list.length}）</span>
          <span style="font-size:12px;font-weight:500;opacity:0.85">${escapeHtml(q.hint)}</span>
        </div>
        <div class="track-manage-grid" style="margin-top:0">
          ${list
            .map((t) => {
              const kwCount = (state.settings?.trackKeywords?.[t.trackId] || []).length;
              const m = t.handbookMeta || {};
              const aiMeta = AI_POLICY_META[m.aiImagePolicy] || AI_POLICY_META.allow_labeled_ai;
              const isFocus = t.trackId === focusId;
              return `
                <div class="track-card ${isFocus ? 'is-focus' : ''}">
                  <div class="track-card-head">
                    <span class="track-card-title">${isFocus ? '★ ' : ''}${escapeHtml(t.shortName)}</span>
                    <span class="tag ${aiMeta.cls}">${aiMeta.label}</span>
                  </div>
                  <div class="track-card-meta">
                    <div><strong>写法：</strong>${escapeHtml(m.writingGuide || t.description || '—')}</div>
                    <div><strong>红线：</strong>${escapeHtml(m.redlines || '遵守三条通用底线')}</div>
                    <div><strong>变现/IP：</strong>${escapeHtml(m.monetization || '—')}</div>
                    <div style="margin-top:3px">关键词 ${kwCount} 个 · 推荐封面：${m.coverLayoutRecommendation === 'collage-4' ? '3~4图拼图' : m.coverLayoutRecommendation === 'collage-3' ? '3图拼图' : '单图'}</div>
                  </div>
                  <div class="track-card-actions">
                    <button class="btn btn-ghost btn-sm" data-eval-track="${escapeHtml(t.trackId)}">${isFocus ? '已为主攻 ★' : '三问评估'}</button>
                    <div style="display:flex;gap:4px">
                      ${
                        t.isCustomEditable
                          ? `<button class="btn btn-secondary btn-sm" data-edit-track="${escapeHtml(t.trackId)}">编辑</button>
                             <button class="btn btn-danger-ghost btn-sm" data-del-track="${escapeHtml(t.trackId)}">删除</button>`
                          : `<span class="tag tag-source">内置原版</span>`
                      }
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('[data-eval-track]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sel = $('#tqTrackSelect');
      if (sel) {
        sel.value = btn.dataset.evalTrack;
        updateThreeQuestionsSummary();
        document.querySelector('.three-questions-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });

  grid.querySelectorAll('[data-edit-track]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = state.tracks.find((item) => item.trackId === btn.dataset.editTrack);
      if (t) openTrackModal(t);
    });
  });

  grid.querySelectorAll('[data-del-track]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tid = btn.dataset.delTrack;
      const t = state.tracks.find((item) => item.trackId === tid);
      if (!confirm(`确定删除赛道「${t?.shortName || tid}」及其技能目录 ${t?.skillName || ''} 吗？`)) return;
      try {
        await api(`/api/tracks/${encodeURIComponent(tid)}`, { method: 'DELETE' });
        await bootstrap(true);
        toast('已删除自定义赛道及对应技能包', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
}

function openTrackModal(track = null) {
  const isEdit = Boolean(track);
  $('#trackModalTitle').textContent = isEdit ? `编辑赛道：${track.shortName}` : '新建自定义赛道';
  $('#trShortName').value = track?.shortName || '';
  $('#trTrackId').value = track?.trackId || '';
  $('#trTrackId').disabled = isEdit;
  $('#trPalette').value = track?.cover?.defaultPalette || 'slate';
  $('#trAge').value = track?.persona?.age || 38;
  $('#trGender').value = track?.persona?.gender || '通用';
  const stdMode = track?.body?.modes?.standard || {};
  $('#trMinChars').value = stdMode.preferredMinChineseChars || 200;
  $('#trMaxChars').value = stdMode.preferredMaxChineseChars || 340;
  $('#trIdentity').value = track?.persona?.identity || '';
  $('#trCoreGoal').value = track?.description || '';
  $('#trValues').value = (track?.persona?.values || []).join('\n');
  $('#trScenes').value = track?.scenes || '';
  if ($('#trAiPolicy')) $('#trAiPolicy').value = track?.handbookMeta?.aiImagePolicy || 'allow_labeled_ai';
  if ($('#trQuadrant')) $('#trQuadrant').value = track?.handbookMeta?.quadrant || 'q4';
  $('#trKeywords').value = (state.settings?.trackKeywords?.[track?.trackId] || []).join('，');
  openModal('modalTrackEditor');
}

/* ==================== 弹窗与全局事件 ==================== */
function openModal(id) {
  $(`#${id}`).classList.remove('hidden');
}

function closeModal(id) {
  $(`#${id}`).classList.add('hidden');
}

function openAgentTaskModal(draft) {
  state.lastModalDraftId = draft.id;
  $('#agentPromptBox').value = draft.agentTask?.prompt || '';
  $('#agentTaskPaths').innerHTML = `
    <div><strong>任务单路径：</strong>${escapeHtml(draft.agentTask?.taskPath || '')}</div>
    <div><strong>Agent 回写结果路径：</strong>${escapeHtml(draft.agentTask?.resultPath || '')}</div>
    <div><strong>建议无字底图路径：</strong>${escapeHtml(draft.agentTask?.baseImageOutPath || '')}</div>
  `;
  openModal('modalAgentTask');
}

function populateManualMaterialTracks() {
  const sel = $('#mmTrack');
  if (!sel) return;
  sel.innerHTML = state.tracks
    .map((t) => `<option value="${escapeHtml(t.trackId)}">${escapeHtml(t.trackName)}</option>`)
    .join('');
}

function bindGlobalEvents() {
  document.querySelectorAll('#mainNav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  $('#matTrackFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-track]');
    if (!btn) return;
    state.matTrackFilter = btn.dataset.track;
    renderMaterialsPanel();
  });

  $('#matStatusFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    state.matStatusFilter = btn.dataset.status;
    document.querySelectorAll('#matStatusFilters .chip').forEach((c) => c.classList.toggle('active', c === btn));
    renderMaterialsPanel();
  });

  $('#matSearchInput').addEventListener('input', (e) => {
    state.matSearch = e.target.value;
    renderMaterialsPanel();
  });

  $('#collectSourceChecks').addEventListener('change', (e) => {
    const id = e.target.dataset.sourceId;
    if (!id) return;
    if (e.target.checked) state.selectedSources.add(id);
    else state.selectedSources.delete(id);
  });

  $('#btnCollectHotspots').addEventListener('click', async () => {
    const btn = $('#btnCollectHotspots');
    btn.disabled = true;
    btn.textContent = '采集中...';
    try {
      const res = await api('/api/hotspots/collect', {
        method: 'POST',
        body: { sources: [...state.selectedSources], keyword: state.matSearch },
      });
      await bootstrap(true);
      toast(`采集完成：共扫描 ${res.totalFetched} 条热点，新增入库 ${res.collectedCount} 条`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '采集全网热点';
    }
  });

  $('#materialGrid').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;

    try {
      if (action === 'select-mat') {
        await api(`/api/materials/${id}`, { method: 'PATCH', body: { status: 'selected' } });
        await bootstrap(true);
        toast('已标记为备选素材', 'success');
      } else if (action === 'ignore-mat') {
        await api(`/api/materials/${id}`, { method: 'PATCH', body: { status: 'ignored' } });
        await bootstrap(true);
      } else if (action === 'open-draft') {
        state.selectedDraftId = btn.dataset.draftId;
        renderStudioPanel();
        switchTab('studio');
      } else if (action === 'create-draft') {
        btn.disabled = true;
        const sel = document.querySelector(`[data-mat-track-select="${CSS.escape(id)}"]`);
        const chosenTrackId = sel ? sel.value : '';
        const draft = await api(`/api/materials/${id}/create-draft`, {
          method: 'POST',
          body: chosenTrackId ? { trackId: chosenTrackId } : {},
        });
        await bootstrap(true);
        state.selectedDraftId = draft.id;
        renderStudioPanel();
        openAgentTaskModal(draft);
      }
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  });

  $('#btnRescoreMaterials').addEventListener('click', async () => {
    const btn = $('#btnRescoreMaterials');
    btn.disabled = true;
    btn.textContent = '重新匹配中...';
    try {
      const res = await api('/api/materials/rescore', { method: 'POST', body: {} });
      await bootstrap(true);
      toast(`已按全部 ${state.tracks.length} 个赛道重新匹配 ${res.total} 条热点，共命中 ${res.matchedCount} 条高相关选题！`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '按赛道重新匹配';
    }
  });

  $('#btnOpenTrackModal').addEventListener('click', () => openTrackModal(null));

  $('#tqTrackSelect')?.addEventListener('change', updateThreeQuestionsSummary);
  ['#tqQ1', '#tqQ2', '#tqQ3'].forEach((id) => {
    $(id)?.addEventListener('change', updateThreeQuestionsLockState);
  });

  $('#btnLockFocusTrack')?.addEventListener('click', async () => {
    const tid = $('#tqTrackSelect')?.value;
    if (!tid) return;
    try {
      await api('/api/settings', { method: 'PUT', body: { focusTrackId: tid, defaultTrackId: tid } });
      await bootstrap(true);
      toast(`已锁定唯一主攻赛道：${trackNameById(tid)}！热点池和新建稿件将默认优先该赛道`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnClearFocusTrack')?.addEventListener('click', async () => {
    try {
      await api('/api/settings', { method: 'PUT', body: { focusTrackId: '' } });
      ['#tqQ1', '#tqQ2', '#tqQ3'].forEach((id) => {
        if ($(id)) $(id).checked = false;
      });
      updateThreeQuestionsLockState();
      await bootstrap(true);
      toast('已取消主攻赛道锁定', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnSubmitTrack').addEventListener('click', async () => {
    const btn = $('#btnSubmitTrack');
    btn.disabled = true;
    try {
      const payload = {
        shortName: $('#trShortName').value.trim(),
        trackId: $('#trTrackId').value.trim(),
        defaultPalette: $('#trPalette').value,
        personaAge: Number($('#trAge').value) || 38,
        personaGender: $('#trGender').value,
        preferredMinChars: Number($('#trMinChars').value) || 200,
        preferredMaxChars: Number($('#trMaxChars').value) || 340,
        personaIdentity: $('#trIdentity').value.trim(),
        coreGoal: $('#trCoreGoal').value.trim(),
        personaValues: $('#trValues').value.trim(),
        scenes: $('#trScenes').value.trim(),
        aiImagePolicy: $('#trAiPolicy')?.value || 'allow_labeled_ai',
        quadrant: $('#trQuadrant')?.value || 'q4',
        keywords: $('#trKeywords').value.trim(),
      };
      await api('/api/tracks', { method: 'POST', body: payload });
      closeModal('modalTrackEditor');
      await bootstrap(true);
      toast(`赛道「${payload.shortName}」已保存并同步生成标准技能包！`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#btnOpenManualMaterial').addEventListener('click', () => {
    $('#mmUrl').value = '';
    $('#mmTitle').value = '';
    $('#mmContent').value = '';
    $('#mmSourceName').value = '';
    $('#mmImageFile').value = '';
    openModal('modalManualMaterial');
  });

  $('#btnParseRefUrl').addEventListener('click', async () => {
    const url = $('#mmUrl').value.trim();
    if (!url) return toast('请先粘贴链接', 'error');
    const btn = $('#btnParseRefUrl');
    btn.disabled = true;
    btn.textContent = '抓取中...';
    try {
      const info = await api('/api/materials/parse-url', { method: 'POST', body: { url } });
      $('#mmTitle').value = info.title || '';
      $('#mmContent').value = info.summary || '';
      $('#mmSourceName').value = info.sourceName || '';
      toast('链接元信息抓取成功', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '抓取元信息';
    }
  });

  $('#btnSubmitManualMaterial').addEventListener('click', async () => {
    try {
      const title = $('#mmTitle').value.trim();
      if (!title) return toast('请填写素材标题', 'error');
      let imageDataUrl = '';
      const file = $('#mmImageFile').files?.[0];
      if (file) imageDataUrl = await fileToDataUrl(file);
      await api('/api/materials', {
        method: 'POST',
        body: {
          title,
          url: $('#mmUrl').value.trim(),
          trackId: $('#mmTrack').value,
          sourceName: $('#mmSourceName').value.trim(),
          summary: $('#mmContent').value.trim().slice(0, 180),
          content: $('#mmContent').value.trim(),
          imageDataUrl,
        },
      });
      closeModal('modalManualMaterial');
      await bootstrap(true);
      toast('素材已入库', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#draftStatusFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    state.draftStatusFilter = btn.dataset.status;
    document.querySelectorAll('#draftStatusFilters .mini-tab').forEach((b) => b.classList.toggle('active', b === btn));
    renderStudioPanel();
  });

  $('#draftList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-draft-id]');
    if (!item) return;
    state.selectedDraftId = item.dataset.draftId;
    state.previewSlideIndex = 0;
    renderStudioPanel();
  });

  $('#btnImportLegacy').addEventListener('click', async () => {
    try {
      const res = await api('/api/drafts/import-legacy', { method: 'POST', body: {} });
      await bootstrap(true);
      if (res.importedCount > 0) {
        state.selectedDraftId = res.drafts[0].id;
        renderStudioPanel();
        toast(`成功导入 ${res.importedCount} 篇历史贴图成品！`, 'success');
      } else {
        toast('output/ 目录下所有历史贴图成品均已导入');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnNewBlankDraft').addEventListener('click', async () => {
    try {
      const draft = await api('/api/drafts', { method: 'POST', body: { title: '新建贴图稿件' } });
      await bootstrap(true);
      state.selectedDraftId = draft.id;
      renderStudioPanel();
      toast('已新建空白稿件', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#btnCopyAgentPrompt').addEventListener('click', () => {
    copyText($('#agentPromptBox').value, '派单指令已复制，快去聊天框粘贴发给我吧！');
  });

  $('#btnGoToTaskDraft').addEventListener('click', () => {
    closeModal('modalAgentTask');
    if (state.lastModalDraftId) {
      state.selectedDraftId = state.lastModalDraftId;
      renderStudioPanel();
    }
    switchTab('studio');
  });

  $('#btnAddWechatAccount').addEventListener('click', () => {
    state.settings.wechatAccounts.push({
      id: `acc_${Date.now().toString(36)}`,
      name: '新公众号',
      trackId: 'all',
      appId: '',
      appSecret: '',
      needOpenComment: 1,
      onlyFansCanComment: 0,
    });
    renderSettingsPanel();
  });

  $('#btnSaveSettings').addEventListener('click', async () => {
    try {
      const accounts = [...document.querySelectorAll('.wechat-acc-card')].map((card) => ({
        id: card.dataset.accId,
        name: card.querySelector('.acc-name').value.trim() || '公众号',
        trackId: card.querySelector('.acc-track').value,
        appId: card.querySelector('.acc-appid').value.trim(),
        appSecret: card.querySelector('.acc-secret').value.trim(),
        needOpenComment: card.querySelector('.acc-comment').checked ? 1 : 0,
        onlyFansCanComment: card.querySelector('.acc-fans').checked ? 1 : 0,
      }));

      const trackKeywords = { ...(state.settings.trackKeywords || {}) };
      document.querySelectorAll('.track-kw-input').forEach((ta) => {
        const tid = ta.dataset.trackId;
        trackKeywords[tid] = ta.value
          .split(/[,，\n]/u)
          .map((s) => s.trim())
          .filter(Boolean);
      });

      await api('/api/settings', {
        method: 'PUT',
        body: {
          autoCollect: {
            ...state.settings.autoCollect,
            enabled: $('#setAutoCollectEnabled').checked,
            intervalMinutes: Number($('#setAutoCollectInterval').value) || 120,
            sources: [...state.selectedSources],
          },
          wechatAccounts: accounts,
          trackKeywords,
        },
      });
      await bootstrap(true);
      toast('设置已保存生效', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

bindGlobalEvents();
bootstrap(false).catch((err) => toast(`初始化失败：${err.message}`, 'error'));
