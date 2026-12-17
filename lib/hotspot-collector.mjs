import { createId } from './store.mjs';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const HOTSPOT_SOURCES = [
  { id: 'baidu-livelihood', name: '百度民生榜', badge: '民生' },
  { id: 'baidu-realtime', name: '百度热搜榜', badge: '热搜' },
  { id: 'thepaper', name: '澎湃热榜', badge: '澎湃' },
];

async function fetchJson(url, timeoutMs = 8000) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

async function fetchBaiduBoard(tab, sourceId, sourceName) {
  const json = await fetchJson(`https://top.baidu.com/api/board?platform=wise&tab=${encodeURIComponent(tab)}`);
  const rawList = json?.data?.cards?.[0]?.content?.[0]?.content || [];
  return rawList
    .filter((item) => item && (item.word || item.query))
    .map((item, idx) => ({
      sourceId,
      sourceName,
      title: String(item.word || item.query).trim(),
      summary: String(item.desc || '').trim(),
      url: item.rawUrl || item.url || `https://www.baidu.com/s?wd=${encodeURIComponent(item.word || item.query)}`,
      coverUrl: item.img || '',
      hotValue: Number(item.hotScore) || Math.max(100000 - idx * 2500, 1000),
      rank: idx + 1,
    }));
}

async function fetchToutiao() {
  const json = await fetchJson('https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc');
  const rawList = Array.isArray(json?.data) ? json.data : [];
  return rawList
    .filter((item) => item && item.Title)
    .map((item, idx) => ({
      sourceId: 'toutiao',
      sourceName: '今日头条热榜',
      title: String(item.Title).trim(),
      summary: String(item.LabelDesc || item.ClusterType || '').trim(),
      url: item.Url || '',
      coverUrl: item.Image?.url || '',
      hotValue: Number(item.HotValue) || Math.max(90000 - idx * 2000, 1000),
      rank: idx + 1,
    }));
}

async function fetchTencent() {
  const json = await fetchJson('https://r.inews.qq.com/gw/event/hot_ranking_list?page_size=40');
  const rawList = json?.idlist?.[0]?.newslist || [];
  return rawList
    .filter((item) => item && item.title && item.url)
    .map((item, idx) => ({
      sourceId: 'tencent',
      sourceName: '腾讯新闻热榜',
      title: String(item.title).trim(),
      summary: String(item.abstract || '').trim(),
      url: item.url || '',
      coverUrl: item.thumbnails?.[0] || item.miniProShareImage || '',
      hotValue: Number(item.hotEvent?.hotScore) || Math.max(85000 - idx * 2000, 1000),
      rank: idx + 1,
    }));
}

async function fetchThePaper() {
  const json = await fetchJson('https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar');
  const rawList = json?.data?.hotNews || [];
  return rawList
    .filter((item) => item && item.name)
    .map((item, idx) => ({
      sourceId: 'thepaper',
      sourceName: '澎湃热榜',
      title: String(item.name).trim(),
      summary: String(item.nodeInfo?.name ? `栏目：${item.nodeInfo.name}` : '').trim(),
      url: item.contId ? `https://www.thepaper.cn/newsDetail_forward_${item.contId}` : '',
      coverUrl: item.pic || '',
      hotValue: Number(item.praiseTimes) * 100 || Math.max(80000 - idx * 2200, 1000),
      rank: idx + 1,
    }));
}

const SOURCE_FETCHERS = {
  'baidu-livelihood': () => fetchBaiduBoard('livelihood', 'baidu-livelihood', '百度民生榜'),
  'baidu-realtime': () => fetchBaiduBoard('realtime', 'baidu-realtime', '百度热搜榜'),
  toutiao: fetchToutiao,
  tencent: fetchTencent,
  thepaper: fetchThePaper,
};

export function scoreItemAgainstTracks(item, trackKeywords = {}) {
  const corpus = `${item.title || ''} ${item.summary || ''}`.toLowerCase();
  let bestTrackId = '';
  let bestHits = [];
  let bestScore = 0;

  for (const [trackId, keywords] of Object.entries(trackKeywords)) {
    if (!Array.isArray(keywords)) continue;
    const hits = [];
    for (const kw of keywords) {
      const cleaned = String(kw || '').trim();
      if (!cleaned) continue;
      if (corpus.includes(cleaned.toLowerCase())) {
        hits.push(cleaned);
      }
    }
    const score = hits.length * 25 + (item.sourceId === 'baidu-livelihood' ? 15 : 0);
    if (hits.length > 0 && score > bestScore) {
      bestScore = score;
      bestTrackId = trackId;
      bestHits = hits;
    }
  }

  return {
    matchedTrackId: bestTrackId || 'general',
    matchedKeywords: bestHits,
    matchScore: bestScore + (item.rank ? Math.max(0, 20 - item.rank) : 0),
  };
}

function normalizeKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[\s，。！？、：；“”‘’"'()（）【】《》\-—·!?,.:;]/gu, '');
}

export async function collectHotspots({
  sources = HOTSPOT_SOURCES.map((s) => s.id),
  trackKeywords = {},
  existingMaterials = [],
  customKeyword = '',
}) {
  const activeSources = sources.filter((id) => Boolean(SOURCE_FETCHERS[id]));
  const results = await Promise.allSettled(activeSources.map((id) => SOURCE_FETCHERS[id]()));

  const report = [];
  const rawItems = [];

  results.forEach((res, idx) => {
    const id = activeSources[idx];
    if (res.status === 'fulfilled') {
      report.push({ sourceId: id, ok: true, count: res.value.length });
      rawItems.push(...res.value);
    } else {
      report.push({ sourceId: id, ok: false, count: 0, error: res.reason?.message || '采集失败' });
    }
  });

  const existingKeys = new Set(existingMaterials.map((m) => normalizeKey(m.title)));
  const seenBatchKeys = new Set();
  const newMaterials = [];
  const now = new Date().toISOString();
  const filterWord = String(customKeyword || '').trim().toLowerCase();

  for (const item of rawItems) {
    const key = normalizeKey(item.title);
    if (!key || seenBatchKeys.has(key)) continue;
    seenBatchKeys.add(key);

    if (filterWord && !`${item.title} ${item.summary}`.toLowerCase().includes(filterWord)) {
      continue;
    }

    if (existingKeys.has(key)) continue;

    const scored = scoreItemAgainstTracks(item, trackKeywords);
    newMaterials.push({
      id: createId('mat'),
      title: item.title,
      summary: item.summary,
      content: '',
      sourceType: 'hotspot',
      sourceId: item.sourceId,
      sourceName: item.sourceName,
      url: item.url,
      coverUrl: item.coverUrl,
      localImagePath: '',
      hotValue: item.hotValue,
      rank: item.rank,
      trackId: scored.matchedTrackId,
      matchedKeywords: scored.matchedKeywords,
      matchScore: scored.matchScore,
      status: 'new', // new | selected | creating | done | ignored
      draftId: '',
      notes: '',
      createdAt: now,
      updatedAt: now,
    });
  }

  newMaterials.sort((a, b) => (b.matchScore - a.matchScore) || (b.hotValue - a.hotValue));

  return {
    collectedCount: newMaterials.length,
    totalFetched: rawItems.length,
    sourceReport: report,
    items: newMaterials,
  };
}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function extractMeta(html, attrName, attrVal) {
  const regex1 = new RegExp(`<meta[^>]+${attrName}=["']${attrVal}["'][^>]+content=["']([^"']+)["']`, 'i');
  const regex2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${attrVal}["']`, 'i');
  const m = html.match(regex1) || html.match(regex2);
  return m ? decodeHtmlEntities(m[1]) : '';
}

export async function parseReferenceUrl(url) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) {
    throw new Error('请输入以 http:// 或 https:// 开头的完整链接');
  }
  const res = await fetch(target, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`页面请求失败（HTTP ${res.status}）`);
  }
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title =
    extractMeta(html, 'property', 'og:title') ||
    extractMeta(html, 'property', 'twitter:title') ||
    (titleMatch ? decodeHtmlEntities(titleMatch[1]) : '') ||
    target;
  const summary =
    extractMeta(html, 'property', 'og:description') ||
    extractMeta(html, 'name', 'description') ||
    '';
  const coverUrl =
    extractMeta(html, 'property', 'og:image') ||
    extractMeta(html, 'property', 'twitter:image') ||
    '';

  const hostname = new URL(target).hostname.replace(/^www\./, '');
  return {
    title: title.slice(0, 120),
    summary: summary.slice(0, 400),
    coverUrl,
    url: target,
    sourceName: hostname.includes('weixin.qq.com') ? '微信公众号' : hostname,
  };
}
