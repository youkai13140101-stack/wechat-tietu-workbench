import { lstat, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DATA_DIR, RENDERS_DIR, TASKS_DIR, UPLOADS_DIR } from './paths.mjs';

export const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const SCHEME_OR_DRIVE_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/u;

/**
 * 校验用户输入为严格的安全相对路径：
 * 1. 拒绝空值、空字节、URL/协议链接（http:/https:/file: 等）与 Windows 盘符路径；
 * 2. 拒绝任何绝对路径（/ 或 \ 开头）与 UNC 路径；
 * 3. 拒绝包含 `..` 或 `.` 的路径段，彻底阻断路径穿越。
 */
export function parseSafeRelativeSegments(rawPath) {
  if (typeof rawPath !== 'string') {
    throw new Error('路径必须是字符串');
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('路径不能为空');
  }
  if (trimmed.includes('\0')) {
    throw new Error('路径包含非法空字节');
  }
  if (SCHEME_OR_DRIVE_REGEX.test(trimmed)) {
    throw new Error('禁止使用外部链接、协议或带盘符的绝对路径，请仅提供授权目录内的相对路径');
  }
  if (isAbsolute(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new Error('禁止使用绝对路径，请仅提供授权目录内的相对路径');
  }

  const rawParts = trimmed.split(/[/\\]+/u);
  const segments = [];
  for (const part of rawParts) {
    if (!part) continue;
    if (part === '..' || part === '.') {
      throw new Error('禁止在路径中使用 ".." 或 "."');
    }
    segments.push(part);
  }
  if (segments.length === 0) {
    throw new Error('无效的相对路径');
  }
  return segments;
}

/**
 * 使用 path.relative 做精确边界校验（避免 startsWith 缺路径分隔符导致的前缀绕过）。
 */
export function isWithinBaseDir(baseDir, candidatePath) {
  const normalizedBase = resolve(baseDir);
  const normalizedCandidate = resolve(candidatePath);
  const rel = relative(normalizedBase, normalizedCandidate);
  if (!rel || rel === '') return false;
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || rel.startsWith('..\\')) {
    return false;
  }
  if (isAbsolute(rel)) return false;
  return true;
}

/**
 * 逐级检查目标路径及其位于 baseDir 内的父目录，拒绝任何符号链接（symlink）。
 */
async function assertNoSymlinkChain(baseDir, segments) {
  let cursor = resolve(baseDir);
  for (const seg of segments) {
    cursor = join(cursor, seg);
    const info = await lstat(cursor);
    if (info.isSymbolicLink()) {
      throw new Error('安全拦截：禁止访问符号链接');
    }
  }
}

/**
 * 在指定授权目录 baseDir 内安全解析相对路径，完成：
 * - 拒绝绝对路径、`..` 与 URL 链接
 * - path.relative 精确目录边界校验
 * - 逐级 lstat 拒绝符号链接 + realpath 二次边界校验
 * - 可选扩展名白名单与普通文件校验
 */
export async function resolveWithinBase(baseDir, rawRelPath, options = {}) {
  const { allowedExtensions = null, mustBeFile = true } = options;
  const segments = parseSafeRelativeSegments(rawRelPath);
  const resolvedBase = resolve(baseDir);
  const targetPath = resolve(resolvedBase, ...segments);

  if (!isWithinBaseDir(resolvedBase, targetPath)) {
    throw new Error('安全拦截：路径超出授权目录边界');
  }

  if (allowedExtensions) {
    const ext = extname(targetPath).toLowerCase();
    if (!allowedExtensions.has(ext)) {
      throw new Error(`不支持的文件类型：${ext || '无扩展名'}`);
    }
  }

  // 校验目录链无符号链接，且目标是真实普通文件
  await assertNoSymlinkChain(resolvedBase, segments);
  const targetLstat = await lstat(targetPath);
  if (targetLstat.isSymbolicLink()) {
    throw new Error('安全拦截：禁止访问符号链接');
  }
  if (mustBeFile && !targetLstat.isFile()) {
    throw new Error('目标路径不是普通文件');
  }

  // realpath 二次相对路径边界校验，彻底杜绝挂载/链接逃逸
  const [realBase, realTarget] = await Promise.all([realpath(resolvedBase), realpath(targetPath)]);
  if (!isWithinBaseDir(realBase, realTarget)) {
    throw new Error('安全拦截：真实路径超出授权目录边界');
  }

  return {
    fullPath: realTarget,
    relPath: segments.join('/'),
  };
}

/**
 * 校验草稿 / 任务 ID 仅含安全标识符字符，防止通过 ID 注入路径穿越。
 */
export function assertSafeId(rawId, label = 'ID') {
  const id = String(rawId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,80}$/u.test(id)) {
    throw new Error(`非法的 ${label}`);
  }
  return id;
}

/**
 * 解析工作台 data/ 授权子目录内的资源相对路径。
 * 仅允许：
 * - 以 allowedSubdirs 中授权前缀开头的相对路径（如 uploads/xxx.png、tasks/xxx.png、renders/drf_1/cover.png）
 * - 或位于默认子目录（defaultSubdir，如 uploads）内的单层文件名（如 xxx.png）
 * 严格拒绝绝对路径、`..`、链接协议及符号链接。
 */
export async function resolveAuthorizedDataAsset(rawInput, options = {}) {
  const {
    allowedSubdirs = ['uploads', 'tasks'],
    defaultSubdir = 'uploads',
    allowedExtensions = ALLOWED_IMAGE_EXTS,
  } = options;

  let normalizedInput = String(rawInput ?? '').trim();
  // 兼容工作台内部公开访问路径前缀 `/data/uploads/...` -> `uploads/...`
  if (normalizedInput.startsWith('/data/')) {
    normalizedInput = normalizedInput.slice('/data/'.length);
  } else if (normalizedInput.startsWith('data/')) {
    normalizedInput = normalizedInput.slice('data/'.length);
  }

  const segments = parseSafeRelativeSegments(normalizedInput);

  let subDirName;
  let innerSegments;
  if (allowedSubdirs.includes(segments[0]) && segments.length >= 2) {
    subDirName = segments[0];
    innerSegments = segments.slice(1);
  } else if (segments.length === 1 && defaultSubdir && allowedSubdirs.includes(defaultSubdir)) {
    subDirName = defaultSubdir;
    innerSegments = segments;
  } else {
    throw new Error(
      `安全拦截：资源路径必须位于授权目录（${allowedSubdirs.join('/')}）内的相对路径`,
    );
  }

  const dirMap = {
    uploads: UPLOADS_DIR,
    tasks: TASKS_DIR,
    renders: RENDERS_DIR,
  };
  const baseDir = dirMap[subDirName];
  if (!baseDir) {
    throw new Error('未授权的资源目录');
  }

  const checked = await resolveWithinBase(baseDir, innerSegments.join('/'), {
    allowedExtensions,
    mustBeFile: true,
  });

  // 再校验最终路径位于 DATA_DIR 边界内
  const realDataDir = await realpath(DATA_DIR);
  if (!isWithinBaseDir(realDataDir, checked.fullPath)) {
    throw new Error('安全拦截：资源超出工作台 data 目录');
  }

  return {
    fullPath: checked.fullPath,
    dataRelPath: `${subDirName}/${checked.relPath}`,
    publicUrl: `/data/${subDirName}/${checked.relPath}`,
  };
}
