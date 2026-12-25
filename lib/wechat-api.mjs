import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { ALLOWED_IMAGE_EXTS, resolveAuthorizedDataAsset } from './safe-path.mjs';

const tokenCache = new Map();

const ERROR_HINTS = {
  40001: 'AppSecret 错误或 AccessToken 无效，请检查公众号开发者配置',
  40007: '无效的 media_id，图片必须通过永久素材接口上传',
  40013: 'AppID 无效，请核对公众号后台“基本配置”中的 AppID',
  40125: 'AppSecret 无效，请确认已在微信公众平台重置并复制最新 AppSecret',
  40164: '当前本机公网 IP 未加入公众号 IP 白名单！请将报错信息里的 IP 地址添加到微信公众平台 → 设置与开发 → 基本配置 → IP白名单',
  45009: '接口调用超过今日频率限制',
  48001: '当前公众号暂无此 API 权限（个人未认证订阅号通常无法调用草稿箱 API，可使用工作台“一键复制+下载完成图”快速手动发布）',
  85095: '草稿箱内图片数量或格式不符合贴图号要求（需 1~20 张 JPG/PNG 图片）',
};

function formatWechatError(data, fallbackMsg) {
  const code = data?.errcode;
  const rawMsg = data?.errmsg || fallbackMsg || '微信接口调用失败';
  const hint = ERROR_HINTS[code];
  if (hint) {
    return `[微信错误码 ${code}] ${hint}（原始信息：${rawMsg}）`;
  }
  return code ? `[微信错误码 ${code}] ${rawMsg}` : rawMsg;
}

export async function getAccessToken(appId, appSecret, forceRefresh = false) {
  const id = String(appId || '').trim();
  const secret = String(appSecret || '').trim();
  if (!id || !secret) {
    throw new Error('请先在“系统设置”中填写公众号 AppID 和 AppSecret');
  }

  const cacheKey = `${id}:${secret.slice(0, 6)}`;
  const cached = tokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + 120_000) {
    return cached.token;
  }

  // 使用微信官方稳定版 access_token 接口，避免打断其他线上服务的 token
  const res = await fetch('https://api.weixin.qq.com/cgi-bin/stable_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credential',
      appid: id,
      secret,
      force_refresh: false,
    }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json();
  if (!data?.access_token) {
    throw new Error(formatWechatError(data, '获取 access_token 失败'));
  }

  const ttlMs = (Number(data.expires_in) || 7200) * 1000;
  tokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAt: Date.now() + ttlMs,
  });
  return data.access_token;
}

export async function testWechatAccount(account) {
  const token = await getAccessToken(account.appId, account.appSecret, true);
  // 顺带探测草稿箱总数接口，确认是否具备草稿箱权限
  let draftPermission = { ok: true, totalCount: null, note: '草稿箱接口权限正常' };
  try {
    const res = await fetch(
      `https://api.weixin.qq.com/cgi-bin/draft/count?access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(10000) },
    );
    const data = await res.json();
    if (data?.errcode) {
      draftPermission = {
        ok: false,
        totalCount: null,
        note: formatWechatError(data, '草稿箱权限探测失败'),
      };
    } else {
      draftPermission = {
        ok: true,
        totalCount: data.total_count ?? 0,
        note: `连接成功，当前草稿箱已有 ${data.total_count ?? 0} 篇草稿`,
      };
    }
  } catch (error) {
    draftPermission = { ok: false, totalCount: null, note: `草稿箱探测异常：${error.message}` };
  }

  return {
    connected: true,
    draftPermission,
    testedAt: new Date().toISOString(),
  };
}

function mimeFromFile(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  return 'image/png';
}

export async function uploadPermanentImage(accessToken, filePath) {
  const checked = await resolveAuthorizedDataAsset(filePath, {
    allowedSubdirs: ['uploads', 'renders', 'tasks'],
    defaultSubdir: 'uploads',
    allowedExtensions: ALLOWED_IMAGE_EXTS,
  });
  const buffer = await readFile(checked.fullPath);
  const fileName = basename(checked.fullPath);
  const mime = mimeFromFile(checked.fullPath);

  const form = new FormData();
  form.append('media', new Blob([buffer], { type: mime }), fileName);

  const res = await fetch(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}&type=image`,
    {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25000),
    },
  );
  const data = await res.json();
  if (!data?.media_id) {
    throw new Error(formatWechatError(data, `上传永久图片素材失败（${fileName}）`));
  }
  return {
    mediaId: data.media_id,
    url: data.url || '',
    fileName,
  };
}

export async function pushNewspicDraft({ account, title, content, imagePaths }) {
  if (!Array.isArray(imagePaths) || imagePaths.length === 0) {
    throw new Error('至少需要 1 张图片才能推送微信公众号图片消息（贴图号）草稿');
  }
  if (imagePaths.length > 20) {
    throw new Error('微信公众号图片消息（贴图号）单篇最多支持 20 张图片');
  }

  const accessToken = await getAccessToken(account.appId, account.appSecret);
  const uploaded = [];
  for (const imgPath of imagePaths) {
    const res = await uploadPermanentImage(accessToken, imgPath);
    uploaded.push(res);
  }

  const payload = {
    articles: [
      {
        article_type: 'newspic',
        title: String(title || '').trim(),
        content: String(content || '').trim(),
        image_info: {
          image_list: uploaded.map((item) => ({ image_media_id: item.mediaId })),
        },
        need_open_comment: account.needOpenComment ? 1 : 0,
        only_fans_can_comment: account.onlyFansCanComment ? 1 : 0,
      },
    ],
  };

  const res = await fetch(
    `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    },
  );
  const data = await res.json();
  if (!data?.media_id) {
    throw new Error(formatWechatError(data, '创建公众号贴图号草稿失败'));
  }

  return {
    draftMediaId: data.media_id,
    uploadedImages: uploaded,
    pushedAt: new Date().toISOString(),
  };
}
