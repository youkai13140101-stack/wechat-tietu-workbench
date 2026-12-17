import { readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import {
  DRAFTS_FILE,
  LOGS_FILE,
  MATERIALS_FILE,
  SETTINGS_FILE,
  ensureWorkbenchDirs,
} from './paths.mjs';

const writeLocks = new Map();

export function createId(prefix) {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const rand = randomBytes(3).toString('hex');
  return `${prefix}_${stamp}_${rand}`;
}

async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/u, ''));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return structuredClone(fallback);
    }
    throw error;
  }
}

async function writeJsonAtomic(filePath, data) {
  const previous = writeLocks.get(filePath) || Promise.resolve();
  const next = previous.then(async () => {
    await ensureWorkbenchDirs();
    const tmpPath = `${filePath}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
    await rename(tmpPath, filePath);
  });
  writeLocks.set(filePath, next.catch(() => {}));
  return next;
}

export const DEFAULT_SETTINGS = {
  port: 3789,
  defaultTrackId: 'social-livelihood',
  focusTrackId: '',
  autoCollect: {
    enabled: false,
    intervalMinutes: 120,
    sources: ['baidu-livelihood', 'baidu-realtime', 'thepaper'],
    lastRunAt: null,
  },
  trackKeywords: {
    'marriage-family': [
      '夫妻', '婚姻', '结婚', '离婚', '婆媳', '婆婆', '公婆', '老公', '丈夫', '妻子', '媳妇',
      '家务', '带娃', '育儿', '亲子', '孩子', '家长', '初中', '学校', '家庭', '彩礼', '伴侣',
      '吵架', '冷战', '亲戚', '一家人', '姑嫂', '娘家', '过年', '探亲',
    ],
    'women-growth': [
      '女性', '女人', '妈妈', '宝妈', '35岁', '40岁', '中年女性', '大龄', '空档期', '重启',
      '独立', '边界', '清醒', '自救', '成长', '自律', '独处', '断舍离', '焦虑', '内耗',
      '熬夜', '体检', '闺蜜', '独居女生', '安全感', '自我成长',
    ],
    'senior-life': [
      '退休', '养老', '养老金', '退休金', '老人', '中老年', '银发', '隔代带娃', '带孙', '孙子',
      '孙女', '老伴', '独居老人', '赡养', '遗产', '老年', '广场舞', '公园', '体检', '医保',
      '慢性病', '晚年', '空巢', '长寿', '敬老院', '养老院', '50岁', '60岁',
    ],
    'career-money': [
      '职场', '工资', '薪资', '裁员', '降薪', '加班', '裸辞', '求职', '面试', '跳槽', '副业',
      '自由职业', '搞钱', '攒钱', '存钱', '存款', '理财', '房贷', '消费', '省钱', '记账',
      '打工人', '35岁职场', '创业', '一人公司', '年终奖', '社保', '公积金', '现金流',
    ],
    'mature-emotions': [
      '感情', '情感', '孤独', '寂寞', '情绪', '抑郁', '治愈', '人际关系', '社交', '断联',
      '朋友', '友情', '告别', '释怀', '心寒', '沉默', '委屈', '原生家庭', '共情', '失眠',
      '成年人', '中年', '体面', '分寸感', '关系', '真诚', '人心',
    ],
    'book-cognition': [
      '读书', '书单', '书评', '阅读', '好书', '文学', '作家', '诺贝尔', '哲学', '历史',
      '心理学', '认知', '思维', '金句', '随笔', '图书馆', '经典', '名著', '传记', '笔记',
      '反思', '洞见', '文化', '艺术', '纪录片', '电影',
    ],
    'social-livelihood': [
      '民生', '消费', '维权', '诈骗', '取空', '银行', '物业', '小区', '邻居', '社区', '房价',
      '租房', '医院', '看病', '医保', '食品安全', '外卖', '快递', '交通', '高铁', '春运',
      '政策', '新规', '补贴', '法院', '判决', '通报', '曝光', '避坑', '价格', '涨价', '物价',
    ],
  },
  wechatAccounts: [
    {
      id: 'default',
      name: '默认贴图公众号',
      trackId: 'all',
      appId: '',
      appSecret: '',
      needOpenComment: 1,
      onlyFansCanComment: 0,
      lastTestedAt: null,
      lastTestStatus: '',
    },
  ],
};

export async function getSettings() {
  const saved = await readJsonSafe(SETTINGS_FILE, DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    autoCollect: {
      ...DEFAULT_SETTINGS.autoCollect,
      ...(saved.autoCollect || {}),
    },
    trackKeywords: {
      ...DEFAULT_SETTINGS.trackKeywords,
      ...(saved.trackKeywords || {}),
    },
    wechatAccounts: Array.isArray(saved.wechatAccounts) && saved.wechatAccounts.length > 0
      ? saved.wechatAccounts
      : structuredClone(DEFAULT_SETTINGS.wechatAccounts),
  };
}

export async function saveSettings(nextSettings) {
  const current = await getSettings();
  const merged = {
    ...current,
    ...nextSettings,
    autoCollect: {
      ...current.autoCollect,
      ...(nextSettings.autoCollect || {}),
    },
    trackKeywords: {
      ...current.trackKeywords,
      ...(nextSettings.trackKeywords || {}),
    },
    wechatAccounts: Array.isArray(nextSettings.wechatAccounts)
      ? nextSettings.wechatAccounts
      : current.wechatAccounts,
  };
  await writeJsonAtomic(SETTINGS_FILE, merged);
  return merged;
}

export async function getMaterials() {
  const data = await readJsonSafe(MATERIALS_FILE, { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

export async function saveMaterials(items) {
  await writeJsonAtomic(MATERIALS_FILE, { updatedAt: new Date().toISOString(), items });
  return items;
}

export async function getDrafts() {
  const data = await readJsonSafe(DRAFTS_FILE, { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

export async function saveDrafts(items) {
  await writeJsonAtomic(DRAFTS_FILE, { updatedAt: new Date().toISOString(), items });
  return items;
}

export async function getPublishLogs() {
  const data = await readJsonSafe(LOGS_FILE, { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

export async function appendPublishLog(entry) {
  const logs = await getPublishLogs();
  const item = {
    id: createId('log'),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  logs.unshift(item);
  await writeJsonAtomic(LOGS_FILE, { updatedAt: new Date().toISOString(), items: logs.slice(0, 300) });
  return item;
}
