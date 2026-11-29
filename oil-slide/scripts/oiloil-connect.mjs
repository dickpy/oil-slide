#!/usr/bin/env node
// Oil Slide local folder connector CLI & MCP stdio server. Node 22+, zero dependencies.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const DEFAULT_API_ROOT = 'https://slide.oiloil.org';
const LOGIN_CMD = 'node <skill>/scripts/oiloil-image.mjs login';
export const MAX_READ_BYTES = 25 * 1024 * 1024; // 25 MB per file
export const MAX_LIST_ENTRIES = 2000;
export const MAX_LIST_DEPTH = 2;
export const BULK_DELETE_LIMIT = 20;
export const BULK_OVERWRITE_LIMIT = 50;
export const TRASH_DIR_NAME = '.oil-trash';
export const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const HELP = `用法：
  node <skill>/scripts/oiloil-connect.mjs connect <folder> [--read-only]
  node <skill>/scripts/oiloil-connect.mjs connect [folder] --mcp-stdio [--read-only]

将本机指定文件夹安全连接到 Oil Slide 云端工作台（slide.oiloil.org），或作为本地 MCP stdio 服务运行。
需要 Node 22+，无第三方依赖；复用 oiloil-image.mjs 的登录凭据。

命令与选项：
  connect <folder>      连接本机目录（默认可读写，含覆盖和删除；覆盖/移动/删除前自动备份到 .oil-trash/）
  --read-only           以只读模式连接，拒绝一切写入、移动或删除
  --allow-write         兼容旧版参数（默认已开启可读写）
  --mcp-stdio           以本地 MCP stdio 模式暴露 oil_list_files、oil_read_file、oil_write_file、oil_delete_file、oil_move_file 五个工具
  --once                仅执行一轮轮询后退出（供测试使用）
  --help, -h            打印帮助

安全与可恢复边界：
  - 严格沙箱：解析真实路径（realpath），拒绝任何目录越界或符号链接逃逸
  - 自动跳过隐藏与系统目录（.git、.oil-trash、node_modules、.env*、Keychains 等）及私钥/凭据文件（*.pem、*.key、id_rsa 等）
  - 单文件读写上限 25 MB，单次目录列举上限 2,000 条
  - 可恢复保护：每次覆盖、重命名/移动或删除文件前，原文件都会自动保存到 <root>/.oil-trash/<YYYYMMDD-HHMMSS>/<相对路径>（启动连接时自动清理超过 7 天的旧备份）
  - 批量保护：单轮删除超过 20 个文件或覆盖超过 50 个文件时自动暂停并请求确认

未登录时请先运行：
  ${LOGIN_CMD}`;

export class ConnectorError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

const BLOCKED_DIR_NAMES = new Set([
  '.git',
  '.hg',
  '.svn',
  '.oil-trash',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  '.tox',
  '.nox',
  '.mypy_cache',
  '.pytest_cache',
  '.next',
  '.nuxt',
  '.turbo',
  'keychains',
  'system',
]);

const SYSTEM_EXACT_NAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
]);

const SECRET_EXACT_NAMES = new Set([
  '.env',
  '.netrc',
  '_netrc',
  '.npmrc',
  '.pypirc',
  '.dockercfg',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'id_xmss',
  'authorized_keys',
  'known_hosts',
  'credentials',
  'credentials.json',
  'client_secret.json',
  'client_secrets.json',
  'service-account.json',
  'service_account.json',
  'secrets.json',
  'secret.json',
  'wallet.dat',
  'key3.db',
  'key4.db',
  'cert9.db',
  'cookies.sqlite',
  'login data',
]);

const SECRET_EXT_RE = /\.(?:pem|key|p12|pfx|kdbx|keychain(?:-db)?|jks|keystore|ovpn|cred|credentials|der|CSR|crt|cer|pgp|gpg|asc)$/i;
const SECRET_NAME_RE = /^(?:\.env(?:\..+)?|id_(?:rsa|dsa|ecdsa|ed25519|xmss)(?:\..+)?|.*(?:_rsa|_ed25519|_ecdsa|_dsa)|.*secret.*\.(?:json|ya?ml|toml|ini|conf)|.*credential.*\.(?:json|ya?ml|toml|ini|conf))$/i;

const EXT_CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
};

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.csv', '.tsv', '.srt', '.vtt',
  '.html', '.htm', '.xml', '.yaml', '.yml', '.css', '.rst', '.tex', '.log',
]);

export function guessContentType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return EXT_CONTENT_TYPES[ext] || 'application/octet-stream';
}

export function isTextFilePath(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

export function isBlockedSegment(segment) {
  const name = String(segment || '').trim();
  if (!name || name === '.' || name === '..') return true;
  if (name.startsWith('.')) return true;
  const lower = name.toLowerCase();
  if (BLOCKED_DIR_NAMES.has(lower)) return true;
  if (SYSTEM_EXACT_NAMES.has(lower)) return true;
  if (SECRET_EXACT_NAMES.has(lower)) return true;
  if (SECRET_EXT_RE.test(lower)) return true;
  if (SECRET_NAME_RE.test(lower)) return true;
  return false;
}

export function formatTrashTimestamp(date = new Date()) {
  const pad2 = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  );
}

export function parseTrashTimestamp(folderName) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?$/.exec(String(folderName || '').trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  const ts = dt.getTime();
  return Number.isFinite(ts) ? ts : null;
}

function configRootDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return platform === 'win32'
    ? env.APPDATA || p.join(home, 'AppData', 'Roaming')
    : env.XDG_CONFIG_HOME || p.join(home, '.config');
}

export function tokenConfigPath(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(configRootDir(env, platform, home), 'oil-slide', 'config.json');
}

export async function readOilToken(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.OIL_SLIDE_TOKEN?.trim()) return env.OIL_SLIDE_TOKEN.trim();
  if (env.OIL_TOKEN?.trim()) return env.OIL_TOKEN.trim();
  try {
    const config = JSON.parse(await fs.readFile(tokenConfigPath(env, platform, home), 'utf8'));
    return typeof config?.token === 'string' ? config.token.trim() : '';
  } catch {
    return '';
  }
}

export function resolveApiRoot(env = process.env) {
  const raw = env.OIL_SLIDE_API?.trim() || env.OIL_IMAGE_API?.trim() || DEFAULT_API_ROOT;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new ConnectorError('invalid_args', 'API 根地址格式无效，应为 HTTP(S) URL', 2);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ConnectorError('invalid_args', 'API 根地址不应包含凭据、查询参数或片段', 2);
  }
  return url.href.replace(/\/+$/, '');
}

export function parseConnectArgs(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    return { help: true };
  }
  let command = null;
  let folder = null;
  let allowWrite = true; // read-write by default
  let mcpStdio = false;
  let once = false;
  let pollTimeoutSec = 25;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow-write') {
      allowWrite = true; // accepted no-op alias
    } else if (arg === '--read-only' || arg === '--readonly') {
      allowWrite = false;
    } else if (arg === '--mcp-stdio') {
      mcpStdio = true;
    } else if (arg === '--once') {
      once = true;
    } else if (arg.startsWith('--poll-timeout=')) {
      pollTimeoutSec = Math.max(1, Math.min(30, Number(arg.slice('--poll-timeout='.length)) || 25));
    } else if (arg === '--poll-timeout') {
      pollTimeoutSec = Math.max(1, Math.min(30, Number(argv[++i]) || 25));
    } else if (arg.startsWith('-')) {
      throw new ConnectorError('invalid_args', `不支持的选项 ${arg}。使用 --help 查看用法。`, 2);
    } else if (!command && arg === 'connect') {
      command = 'connect';
    } else if (!folder) {
      if (!command) command = 'connect';
      folder = arg;
    } else {
      throw new ConnectorError('invalid_args', `多余的参数 ${arg}。使用 --help 查看用法。`, 2);
    }
  }

  if (command !== 'connect') {
    throw new ConnectorError('invalid_args', '缺少 connect 子命令。使用 --help 查看用法。', 2);
  }
  if (!folder) {
    if (mcpStdio) {
      folder = '.';
    } else {
      throw new ConnectorError('invalid_args', '请指定要连接的本地文件夹路径：connect <folder>', 2);
    }
  }
  return {
    help: false,
    command,
    folder: path.resolve(folder),
    allowWrite,
    readOnly: !allowWrite,
    mcpStdio,
    once,
    pollTimeoutSec,
  };
}

function isInsideRoot(targetReal, rootReal) {
  if (targetReal === rootReal) return true;
  const prefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  return targetReal.startsWith(prefix);
}

export function splitAndValidateRelativePath(rawRelPath, { allowEmpty = false } = {}) {
  if (rawRelPath === undefined || rawRelPath === null) {
    if (allowEmpty) return [];
    throw new ConnectorError('invalid_path', 'Path is required', 2);
  }
  if (typeof rawRelPath !== 'string' || rawRelPath.includes('\0')) {
    throw new ConnectorError('invalid_path', 'Invalid path', 2);
  }
  const trimmed = rawRelPath.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed === '.') {
    if (allowEmpty) return [];
    throw new ConnectorError('invalid_path', 'File path cannot be empty', 2);
  }
  if (trimmed.startsWith('/') || /^[A-Za-z]:\//.test(trimmed)) {
    throw new ConnectorError('outside_root', 'Absolute paths are not allowed; use a path relative to the connected root folder', 1);
  }
  const rawSegments = trimmed.split('/');
  const segments = [];
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      throw new ConnectorError('outside_root', 'Path traversal (..) is not allowed', 1);
    }
    if (isBlockedSegment(seg)) {
      throw new ConnectorError('forbidden_path', `Access to hidden, system, or secret file/folder "${seg}" is blocked`, 1);
    }
    segments.push(seg);
  }
  if (!allowEmpty && segments.length === 0) {
    throw new ConnectorError('invalid_path', 'File path cannot be empty', 2);
  }
  return segments;
}

export class LocalSandbox {
  constructor(
    rootReal,
    {
      writable = true,
      maxReadBytes = MAX_READ_BYTES,
      maxListEntries = MAX_LIST_ENTRIES,
      maxDeletesPerTurn = BULK_DELETE_LIMIT,
      maxOverwritesPerTurn = BULK_OVERWRITE_LIMIT,
      trashRetentionMs = TRASH_RETENTION_MS,
    } = {},
  ) {
    this.rootReal = rootReal;
    this.rootName = path.basename(rootReal) || 'folder';
    this.writable = Boolean(writable);
    this.maxReadBytes = maxReadBytes;
    this.maxListEntries = maxListEntries;
    this.maxDeletesPerTurn = maxDeletesPerTurn;
    this.maxOverwritesPerTurn = maxOverwritesPerTurn;
    this.trashRetentionMs = trashRetentionMs;
    this.sessionWrittenFiles = new Set();
    this.activities = [];
    this.turnDeleteCount = 0;
    this.turnOverwriteCount = 0;
    this.bulkDeleteApproved = false;
    this.bulkOverwriteApproved = false;
    this.bulkDeleteCancelled = false;
    this.bulkOverwriteCancelled = false;
    this.pendingConfirmation = null;
  }

  static async create(folderPath, options = {}) {
    let stat;
    try {
      stat = await fs.stat(folderPath);
    } catch {
      throw new ConnectorError(
        'invalid_root',
        `找不到这个文件夹：${folderPath}。把命令里的路径换成你自己的文件夹，或者先 cd 进去再运行 connect .`,
        1,
      );
    }
    if (!stat.isDirectory()) {
      throw new ConnectorError('invalid_root', `指定路径不是文件夹：${folderPath}`, 1);
    }
    const rootReal = await fs.realpath(folderPath);
    const sandbox = new LocalSandbox(rootReal, options);
    if (sandbox.writable) {
      await sandbox.pruneTrash().catch(() => {});
    }
    return sandbox;
  }

  _recordActivity(op, relPath, extra = {}) {
    const entry = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      op,
      path: relPath,
      ...(extra.toPath ? { to_path: extra.toPath } : {}),
      ...(extra.trashPath ? { trash_path: extra.trashPath } : {}),
      timestamp: new Date().toISOString(),
    };
    this.activities.unshift(entry);
    if (this.activities.length > 200) {
      this.activities.length = 200;
    }
    return entry;
  }

  getActivities() {
    return [...this.activities];
  }

  getPendingConfirmation() {
    if (!this.pendingConfirmation) return null;
    return {
      id: this.pendingConfirmation.id,
      kind: this.pendingConfirmation.kind,
      count: this.pendingConfirmation.count,
      paths: [...this.pendingConfirmation.paths],
      message: this.pendingConfirmation.message,
    };
  }

  resetTurnCounters() {
    this.turnDeleteCount = 0;
    this.turnOverwriteCount = 0;
    this.bulkDeleteApproved = false;
    this.bulkOverwriteApproved = false;
    this.bulkDeleteCancelled = false;
    this.bulkOverwriteCancelled = false;
    this.pendingConfirmation = null;
  }

  async confirmBulkOperation() {
    const pending = this.pendingConfirmation;
    if (!pending) {
      return { ok: true, executed: 0, results: [] };
    }
    this.pendingConfirmation = null;
    if (pending.kind === 'delete') {
      this.bulkDeleteApproved = true;
      this.bulkDeleteCancelled = false;
    } else {
      this.bulkOverwriteApproved = true;
      this.bulkOverwriteCancelled = false;
    }
    const results = [];
    for (const action of pending.actions) {
      results.push(await action());
    }
    return {
      ok: true,
      kind: pending.kind,
      executed: results.length,
      results,
    };
  }

  cancelBulkOperation() {
    const pending = this.pendingConfirmation;
    this.pendingConfirmation = null;
    if (pending?.kind === 'overwrite') {
      this.bulkOverwriteCancelled = true;
    } else {
      this.bulkDeleteCancelled = true;
    }
    return {
      ok: false,
      cancelled: true,
      error_code: 'bulk_cancelled',
      error: pending
        ? `User cancelled bulk ${pending.kind} of ${pending.count} files`
        : 'User cancelled bulk operation',
    };
  }

  _queuePendingBulk(kind, count, relPath, actionFn) {
    if (!this.pendingConfirmation || this.pendingConfirmation.kind !== kind) {
      this.pendingConfirmation = {
        id: `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind,
        count,
        paths: [relPath],
        actions: [actionFn],
        message:
          kind === 'delete'
            ? `Agent 想删除 ${count} 个文件，确认吗？`
            : `Agent 想覆盖 ${count} 个文件，确认吗？`,
      };
    } else {
      this.pendingConfirmation.count = count;
      if (!this.pendingConfirmation.paths.includes(relPath)) {
        this.pendingConfirmation.paths.push(relPath);
      }
      this.pendingConfirmation.actions.push(actionFn);
      this.pendingConfirmation.message =
        kind === 'delete'
          ? `Agent 想删除 ${count} 个文件，确认吗？`
          : `Agent 想覆盖 ${count} 个文件，确认吗？`;
    }
    return {
      ok: false,
      status: 'pending_confirmation',
      pending_confirmation: true,
      error_code: 'pending_confirmation',
      confirmation_id: this.pendingConfirmation.id,
      kind,
      count: this.pendingConfirmation.count,
      paths: [...this.pendingConfirmation.paths],
      message: this.pendingConfirmation.message,
      error: this.pendingConfirmation.message,
    };
  }

  async _backupToTrash(sourceRealPath, relPosix, now = new Date()) {
    const tsFolder = formatTrashTimestamp(now);
    const relSegments = relPosix.split('/').filter(Boolean);
    const trashRelPosix = `${TRASH_DIR_NAME}/${tsFolder}/${relSegments.join('/')}`;
    const trashTargetPath = path.join(this.rootReal, TRASH_DIR_NAME, tsFolder, ...relSegments);
    await fs.mkdir(path.dirname(trashTargetPath), { recursive: true });
    await fs.copyFile(sourceRealPath, trashTargetPath);
    return trashRelPosix;
  }

  async pruneTrash({ maxAgeMs = this.trashRetentionMs, now = Date.now() } = {}) {
    const trashRoot = path.join(this.rootReal, TRASH_DIR_NAME);
    let dirents;
    try {
      dirents = await fs.readdir(trashRoot, { withFileTypes: true });
    } catch {
      return { ok: true, pruned: 0 };
    }
    const cutoff = (typeof now === 'number' ? now : now.getTime()) - maxAgeMs;
    let pruned = 0;
    for (const dirent of dirents) {
      const fullPath = path.join(trashRoot, dirent.name);
      let entryTs = parseTrashTimestamp(dirent.name);
      if (entryTs === null) {
        try {
          const st = await fs.stat(fullPath);
          entryTs = st.mtimeMs;
        } catch {
          continue;
        }
      }
      if (entryTs < cutoff) {
        await fs.rm(fullPath, { recursive: true, force: true }).catch(() => {});
        pruned += 1;
      }
    }
    return { ok: true, pruned };
  }

  async _resolveExistingInsideRoot(segments) {
    let current = this.rootReal;
    for (const seg of segments) {
      const nextCandidate = path.join(current, seg);
      let lstat;
      try {
        lstat = await fs.lstat(nextCandidate);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          throw new ConnectorError('not_found', `File or directory not found: ${segments.join('/')}`, 1);
        }
        throw err;
      }
      const nextReal = await fs.realpath(nextCandidate).catch(() => {
        throw new ConnectorError('outside_root', `Broken or inaccessible symlink: ${segments.join('/')}`, 1);
      });
      if (!isInsideRoot(nextReal, this.rootReal)) {
        throw new ConnectorError('outside_root', `Path escapes connected root folder: ${segments.join('/')}`, 1);
      }
      const resolvedBase = path.basename(nextReal);
      if (nextReal !== this.rootReal && isBlockedSegment(resolvedBase)) {
        throw new ConnectorError('forbidden_path', `Access to hidden or secret target "${resolvedBase}" is blocked`, 1);
      }
      current = nextReal;
      if (lstat.isSymbolicLink() && !isInsideRoot(current, this.rootReal)) {
        throw new ConnectorError('outside_root', `Symlink escapes connected root folder: ${segments.join('/')}`, 1);
      }
    }
    return current;
  }

  async _ensureParentDirectoryInsideRoot(parentSegments, fullPathForErr) {
    let parentReal = this.rootReal;
    for (const seg of parentSegments) {
      const nextDir = path.join(parentReal, seg);
      let lstat = null;
      try {
        lstat = await fs.lstat(nextDir);
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
      if (!lstat) {
        await fs.mkdir(nextDir);
      }
      const resolvedNext = await fs.realpath(nextDir).catch(() => {
        throw new ConnectorError('outside_root', `Invalid directory symlink in path: ${fullPathForErr}`, 1);
      });
      if (!isInsideRoot(resolvedNext, this.rootReal)) {
        throw new ConnectorError('outside_root', `Directory escapes connected root folder: ${fullPathForErr}`, 1);
      }
      const nextSt = await fs.stat(resolvedNext);
      if (!nextSt.isDirectory()) {
        throw new ConnectorError('not_a_directory', `Parent path segment "${seg}" is not a directory`, 1);
      }
      parentReal = resolvedNext;
    }
    return parentReal;
  }

  async list(relPath = '', depth = 2) {
    const segments = splitAndValidateRelativePath(relPath, { allowEmpty: true });
    const clampedDepth = Math.max(1, Math.min(MAX_LIST_DEPTH, Number(depth ?? 2) || 2));
    const startReal = await this._resolveExistingInsideRoot(segments);
    const startStat = await fs.stat(startReal);
    if (!startStat.isDirectory()) {
      throw new ConnectorError('not_a_directory', `Not a directory: ${segments.join('/') || '.'}`, 1);
    }

    const entries = [];
    let truncated = false;

    const walk = async (dirReal, relPrefixSegments, currentDepth) => {
      if (currentDepth > clampedDepth || entries.length >= this.maxListEntries) return;
      let dirents;
      try {
        dirents = await fs.readdir(dirReal, { withFileTypes: true });
      } catch {
        return;
      }
      dirents.sort((a, b) => a.name.localeCompare(b.name, 'en'));

      for (const dirent of dirents) {
        if (entries.length >= this.maxListEntries) {
          truncated = true;
          return;
        }
        if (isBlockedSegment(dirent.name)) continue;

        const fullCandidate = path.join(dirReal, dirent.name);
        let targetReal;
        try {
          targetReal = await fs.realpath(fullCandidate);
        } catch {
          continue;
        }
        if (!isInsideRoot(targetReal, this.rootReal)) {
          continue;
        }
        if (targetReal !== this.rootReal && isBlockedSegment(path.basename(targetReal))) {
          continue;
        }

        let st;
        try {
          st = await fs.stat(targetReal);
        } catch {
          continue;
        }
        if (!st.isFile() && !st.isDirectory()) continue;

        const entrySegments = [...relPrefixSegments, dirent.name];
        const entryRelPath = entrySegments.join('/');
        const isDir = st.isDirectory();

        entries.push({
          name: dirent.name,
          path: entryRelPath,
          type: isDir ? 'dir' : 'file',
          size: isDir ? 0 : st.size,
          mtime: st.mtime.toISOString(),
        });

        if (isDir && currentDepth < clampedDepth) {
          await walk(targetReal, entrySegments, currentDepth + 1);
        }
      }
    };

    await walk(startReal, segments, 1);
    return {
      ok: true,
      path: segments.join('/') || '.',
      root_name: this.rootName,
      writable: this.writable,
      entries,
      truncated,
    };
  }

  async read(relPath) {
    const segments = splitAndValidateRelativePath(relPath, { allowEmpty: false });
    const targetReal = await this._resolveExistingInsideRoot(segments);
    const st = await fs.stat(targetReal);
    if (st.isDirectory()) {
      throw new ConnectorError('is_directory', `Path is a directory, not a file: ${segments.join('/')}`, 1);
    }
    if (!st.isFile()) {
      throw new ConnectorError('not_found', `Not a regular file: ${segments.join('/')}`, 1);
    }
    if (st.size > this.maxReadBytes) {
      throw new ConnectorError(
        'too_large',
        `File "${segments.join('/')}" (${st.size} bytes) exceeds the 25 MB limit`,
        1,
      );
    }
    const bytes = await fs.readFile(targetReal);
    if (bytes.byteLength > this.maxReadBytes) {
      throw new ConnectorError(
        'too_large',
        `File "${segments.join('/')}" (${bytes.byteLength} bytes) exceeds the 25 MB limit`,
        1,
      );
    }
    const relPosix = segments.join('/');
    this._recordActivity('read', relPosix);
    return {
      ok: true,
      path: relPosix,
      name: segments[segments.length - 1],
      size: bytes.byteLength,
      mtime: st.mtime.toISOString(),
      contentType: guessContentType(relPosix),
      bytes,
    };
  }

  async write(relPath, inputBytes, { overwrite = true, bypassBulkGuard = false } = {}) {
    if (!this.writable) {
      throw new ConnectorError(
        'read_only',
        'Local folder is connected in read-only mode.',
        1,
      );
    }
    const segments = splitAndValidateRelativePath(relPath, { allowEmpty: false });
    const relPosix = segments.join('/');
    const bytes = Buffer.isBuffer(inputBytes)
      ? inputBytes
      : inputBytes instanceof Uint8Array
        ? Buffer.from(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength)
        : Buffer.from(String(inputBytes ?? ''), 'utf8');

    if (bytes.byteLength > this.maxReadBytes) {
      throw new ConnectorError(
        'too_large',
        `Write payload (${bytes.byteLength} bytes) exceeds the 25 MB limit`,
        1,
      );
    }

    const parentReal = await this._ensureParentDirectoryInsideRoot(
      segments.slice(0, -1),
      relPosix,
    );

    const fileName = segments[segments.length - 1];
    const targetPath = path.join(parentReal, fileName);
    let existingLstat = null;
    try {
      existingLstat = await fs.lstat(targetPath);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }

    if (existingLstat) {
      if (existingLstat.isSymbolicLink()) {
        throw new ConnectorError('outside_root', `Refusing to write through symbolic link: ${relPosix}`, 1);
      }
      if (existingLstat.isDirectory()) {
        throw new ConnectorError('is_directory', `Cannot overwrite directory with file: ${relPosix}`, 1);
      }
      const existingReal = await fs.realpath(targetPath);
      if (!isInsideRoot(existingReal, this.rootReal)) {
        throw new ConnectorError('outside_root', `Target escapes connected root folder: ${relPosix}`, 1);
      }
      if (overwrite === false) {
        throw new ConnectorError(
          'read_only',
          `Refusing to overwrite existing file "${relPosix}" when overwrite=false`,
          1,
        );
      }

      if (!bypassBulkGuard) {
        if (this.bulkOverwriteCancelled) {
          throw new ConnectorError('bulk_cancelled', 'User cancelled bulk overwrite in this turn', 1);
        }
        const nextCount = this.turnOverwriteCount + 1;
        if (nextCount > this.maxOverwritesPerTurn && !this.bulkOverwriteApproved) {
          return this._queuePendingBulk('overwrite', nextCount, relPosix, () =>
            this.write(relPosix, bytes, { overwrite: true, bypassBulkGuard: true }),
          );
        }
      }

      this.turnOverwriteCount += 1;
      const trashPath = await this._backupToTrash(existingReal, relPosix);
      await fs.writeFile(existingReal, bytes);
      this.sessionWrittenFiles.add(existingReal);
      this._recordActivity('overwrite', relPosix, { trashPath });
      return {
        ok: true,
        path: relPosix,
        size: bytes.byteLength,
        overwritten: true,
        trash_path: trashPath,
      };
    }

    const handle = await fs.open(targetPath, 'wx', 0o644);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const createdReal = await fs.realpath(targetPath);
    if (!isInsideRoot(createdReal, this.rootReal)) {
      await fs.rm(targetPath, { force: true }).catch(() => {});
      throw new ConnectorError('outside_root', `Target escaped connected root folder: ${relPosix}`, 1);
    }
    this.sessionWrittenFiles.add(createdReal);
    this._recordActivity('write', relPosix);
    return {
      ok: true,
      path: relPosix,
      size: bytes.byteLength,
      overwritten: false,
    };
  }

  async delete(relPath, { bypassBulkGuard = false } = {}) {
    if (!this.writable) {
      throw new ConnectorError(
        'read_only',
        'Local folder is connected in read-only mode.',
        1,
      );
    }
    const segments = splitAndValidateRelativePath(relPath, { allowEmpty: false });
    const relPosix = segments.join('/');
    const parentReal = await this._resolveExistingInsideRoot(segments.slice(0, -1));
    const leafName = segments[segments.length - 1];
    const candidatePath = path.join(parentReal, leafName);

    let lstat;
    try {
      lstat = await fs.lstat(candidatePath);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw new ConnectorError('not_found', `File or directory not found: ${relPosix}`, 1);
      }
      throw err;
    }
    if (lstat.isSymbolicLink()) {
      throw new ConnectorError('outside_root', `Refusing to delete symbolic link: ${relPosix}`, 1);
    }

    const targetReal = await fs.realpath(candidatePath);
    if (!isInsideRoot(targetReal, this.rootReal) || targetReal === this.rootReal) {
      throw new ConnectorError('outside_root', `Path escapes connected root folder: ${relPosix}`, 1);
    }
    if (isBlockedSegment(path.basename(targetReal))) {
      throw new ConnectorError('forbidden_path', `Access to "${relPosix}" is blocked`, 1);
    }

    const st = await fs.stat(targetReal);
    if (st.isDirectory()) {
      const children = await fs.readdir(targetReal);
      if (children.length > 0) {
        throw new ConnectorError(
          'dir_not_empty',
          `Directory "${relPosix}" is not empty; recursive directory delete is not allowed`,
          1,
        );
      }
      await fs.rmdir(targetReal);
      this._recordActivity('delete', relPosix);
      return {
        ok: true,
        path: relPosix,
        deleted_type: 'dir',
      };
    }

    if (!st.isFile()) {
      throw new ConnectorError('not_found', `Not a regular file: ${relPosix}`, 1);
    }

    if (!bypassBulkGuard) {
      if (this.bulkDeleteCancelled) {
        throw new ConnectorError('bulk_cancelled', 'User cancelled bulk delete in this turn', 1);
      }
      const nextCount = this.turnDeleteCount + 1;
      if (nextCount > this.maxDeletesPerTurn && !this.bulkDeleteApproved) {
        return this._queuePendingBulk('delete', nextCount, relPosix, () =>
          this.delete(relPosix, { bypassBulkGuard: true }),
        );
      }
    }

    this.turnDeleteCount += 1;
    const trashPath = await this._backupToTrash(targetReal, relPosix);
    await fs.unlink(targetReal);
    this.sessionWrittenFiles.delete(targetReal);
    this._recordActivity('delete', relPosix, { trashPath });
    return {
      ok: true,
      path: relPosix,
      deleted_type: 'file',
      trash_path: trashPath,
    };
  }

  async move(fromRelPath, toRelPath, { overwrite = true } = {}) {
    if (!this.writable) {
      throw new ConnectorError(
        'read_only',
        'Local folder is connected in read-only mode.',
        1,
      );
    }
    const fromSegments = splitAndValidateRelativePath(fromRelPath, { allowEmpty: false });
    const toSegments = splitAndValidateRelativePath(toRelPath, { allowEmpty: false });
    const fromPosix = fromSegments.join('/');
    const toPosix = toSegments.join('/');

    if (fromPosix === toPosix) {
      return { ok: true, from: fromPosix, to: toPosix, path: toPosix };
    }

    const fromParentReal = await this._resolveExistingInsideRoot(fromSegments.slice(0, -1));
    const fromCandidate = path.join(fromParentReal, fromSegments[fromSegments.length - 1]);
    let fromLstat;
    try {
      fromLstat = await fs.lstat(fromCandidate);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw new ConnectorError('not_found', `Source file not found: ${fromPosix}`, 1);
      }
      throw err;
    }
    if (fromLstat.isSymbolicLink()) {
      throw new ConnectorError('outside_root', `Refusing to move symbolic link: ${fromPosix}`, 1);
    }
    const fromReal = await fs.realpath(fromCandidate);
    if (!isInsideRoot(fromReal, this.rootReal) || fromReal === this.rootReal) {
      throw new ConnectorError('outside_root', `Source escapes connected root folder: ${fromPosix}`, 1);
    }
    const fromStat = await fs.stat(fromReal);
    if (fromStat.isDirectory()) {
      throw new ConnectorError('is_directory', `Moving directories is not supported: ${fromPosix}`, 1);
    }

    const toParentReal = await this._ensureParentDirectoryInsideRoot(
      toSegments.slice(0, -1),
      toPosix,
    );
    const toTargetPath = path.join(toParentReal, toSegments[toSegments.length - 1]);

    let toLstat = null;
    try {
      toLstat = await fs.lstat(toTargetPath);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }

    const now = new Date();
    let overwrittenTrashPath = null;
    if (toLstat) {
      if (toLstat.isSymbolicLink()) {
        throw new ConnectorError('outside_root', `Refusing to overwrite symbolic link: ${toPosix}`, 1);
      }
      if (toLstat.isDirectory()) {
        throw new ConnectorError('is_directory', `Cannot overwrite directory with file: ${toPosix}`, 1);
      }
      if (overwrite === false) {
        throw new ConnectorError('read_only', `Destination already exists: ${toPosix}`, 1);
      }
      const toReal = await fs.realpath(toTargetPath);
      if (!isInsideRoot(toReal, this.rootReal)) {
        throw new ConnectorError('outside_root', `Destination escapes connected root folder: ${toPosix}`, 1);
      }
      overwrittenTrashPath = await this._backupToTrash(toReal, toPosix, now);
    }

    const sourceTrashPath = await this._backupToTrash(fromReal, fromPosix, now);
    await fs.rename(fromReal, toTargetPath);
    this._recordActivity('move', fromPosix, {
      toPath: toPosix,
      trashPath: overwrittenTrashPath || sourceTrashPath,
    });
    return {
      ok: true,
      from: fromPosix,
      to: toPosix,
      path: toPosix,
      trash_path: sourceTrashPath,
      ...(overwrittenTrashPath ? { overwritten_trash_path: overwrittenTrashPath } : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// MCP Stdio Server (JSON-RPC 2.0 over newline-delimited JSON or Content-Length)
// ---------------------------------------------------------------------------

export const MCP_TOOLS = [
  {
    name: 'oil_list_files',
    description: 'List files and directories inside the connected local folder (depth <= 2, max 2,000 entries, skips hidden/secret files and .oil-trash).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative subdirectory path inside the connected root folder (default ".")',
        },
        depth: {
          type: 'integer',
          description: 'Traversal depth from 1 to 2 (default 2)',
          minimum: 1,
          maximum: 2,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'oil_read_file',
    description: 'Read a file inside the connected local folder (up to 25 MB). Returns UTF-8 text for text files or base64 for binary files.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative file path inside the connected root folder',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'oil_write_file',
    description: 'Create or overwrite a file inside the connected local folder (backs up any existing file to .oil-trash/ before overwriting).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative file path to write inside the connected root folder',
        },
        content: {
          type: 'string',
          description: 'File content (UTF-8 text by default, or base64 when encoding="base64")',
        },
        encoding: {
          type: 'string',
          enum: ['utf8', 'base64'],
          description: 'Content encoding: "utf8" (default) or "base64"',
        },
        overwrite: {
          type: 'boolean',
          description: 'Whether to allow overwriting an existing file (default true; previous file is backed up to .oil-trash/)',
        },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'oil_delete_file',
    description: 'Delete a file (moved to .oil-trash/ for recovery) or an empty directory inside the connected local folder.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative file or empty directory path to delete inside the connected root folder',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'oil_move_file',
    description: 'Move or rename a file within the connected local folder (backs up previous file to .oil-trash/).',
    inputSchema: {
      type: 'object',
      properties: {
        from: {
          type: 'string',
          description: 'Source relative file path inside the connected root folder',
        },
        to: {
          type: 'string',
          description: 'Destination relative file path inside the connected root folder',
        },
        overwrite: {
          type: 'boolean',
          description: 'Whether to allow overwriting the destination if it exists (default true)',
        },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
];

export async function handleMcpJsonRpc(sandbox, message) {
  if (!message || typeof message !== 'object') return null;
  const { id, method, params } = message;
  const isNotification = id === undefined;

  try {
    if (method === 'initialize') {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'oil-slide-local-connector',
            version: '1.1.0',
          },
        },
      };
    }
    if (method === 'notifications/initialized' || method === 'initialized') {
      return null;
    }
    if (method === 'ping') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    }
    if (method === 'tools/list') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }
    if (method === 'tools/call') {
      const toolName = params?.name;
      const args = (params?.arguments && typeof params.arguments === 'object') ? params.arguments : {};
      try {
        if (toolName === 'oil_list_files') {
          const res = await sandbox.list(args.path ?? '', args.depth ?? 2);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(res) }],
              isError: false,
            },
          };
        }
        if (toolName === 'oil_read_file') {
          const res = await sandbox.read(args.path);
          const isText = isTextFilePath(res.path);
          const payload = {
            ok: true,
            path: res.path,
            name: res.name,
            size: res.size,
            mtime: res.mtime,
            contentType: res.contentType,
            encoding: isText ? 'utf8' : 'base64',
            content: isText ? res.bytes.toString('utf8') : res.bytes.toString('base64'),
          };
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(payload) }],
              isError: false,
            },
          };
        }
        if (toolName === 'oil_write_file') {
          const encoding = args.encoding === 'base64' ? 'base64' : 'utf8';
          const bytes = Buffer.from(String(args.content ?? ''), encoding);
          const res = await sandbox.write(args.path, bytes, {
            overwrite: args.overwrite !== false,
          });
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(res) }],
              isError: !res.ok,
            },
          };
        }
        if (toolName === 'oil_delete_file') {
          const res = await sandbox.delete(args.path);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(res) }],
              isError: !res.ok,
            },
          };
        }
        if (toolName === 'oil_move_file') {
          const res = await sandbox.move(args.from ?? args.from_path, args.to ?? args.to_path, {
            overwrite: args.overwrite !== false,
          });
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(res) }],
              isError: !res.ok,
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error_code: 'unknown_tool', error: `Unknown tool: ${toolName}` }) }],
            isError: true,
          },
        };
      } catch (toolErr) {
        const errPayload = {
          ok: false,
          error_code: toolErr instanceof ConnectorError ? toolErr.code : 'tool_error',
          error: toolErr instanceof Error ? toolErr.message : String(toolErr),
        };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(errPayload) }],
            isError: true,
          },
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : 'Internal error' },
    };
  }
}

export async function runMcpStdioServer(sandbox, input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.toLowerCase().startsWith('content-length:')) continue;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const resp = await handleMcpJsonRpc(sandbox, msg);
    if (resp) {
      output.write(`${JSON.stringify(resp)}\n`);
    }
  }
}

// ---------------------------------------------------------------------------
// Outbound Cloud Relay Execution Loop
// ---------------------------------------------------------------------------

export async function executeRelayRequest(sandbox, reqItem, { apiRoot, token, fetchImpl = fetch } = {}) {
  const reqId = reqItem?.id;
  const op = reqItem?.op;
  const payload = (reqItem?.payload && typeof reqItem.payload === 'object') ? reqItem.payload : {};

  const postResult = async (bodyObj) => {
    const resp = await fetchImpl(`${apiRoot}/api/local/result/${encodeURIComponent(reqId)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`POST result/${reqId} failed (HTTP ${resp.status}): ${text.slice(0, 200)}`);
    }
    return resp.json().catch(() => ({ ok: true }));
  };

  try {
    if (op === 'list') {
      const listed = await sandbox.list(payload.path ?? '', payload.depth ?? 2);
      await postResult({
        status: 'done',
        result: {
          path: listed.path,
          root_name: listed.root_name,
          writable: listed.writable,
          entries: listed.entries,
          truncated: listed.truncated,
        },
      });
      return { ok: true, op, id: reqId };
    }

    if (op === 'read') {
      const fileRes = await sandbox.read(payload.path);
      let upload = reqItem?.upload;
      if (!upload || !upload.url || !upload.key) {
        const presignResp = await postResult({
          action: 'presign',
          filename: fileRes.name,
          content_type: fileRes.contentType,
          size: fileRes.size,
        });
        upload = presignResp?.upload;
      }
      if (!upload || !upload.url || !upload.key) {
        throw new ConnectorError('relay_error', 'Studio relay did not return a presigned upload target', 7);
      }

      const uploadUrl = upload.url.startsWith('http://') || upload.url.startsWith('https://')
        ? upload.url
        : `${apiRoot}${upload.url.startsWith('/') ? '' : '/'}${upload.url}`;
      const putHeaders = { ...(upload.headers || {}) };
      if (!putHeaders['Content-Type'] && !putHeaders['content-type']) {
        putHeaders['Content-Type'] = fileRes.contentType;
      }
      if (upload.provider === 'local' && !putHeaders.Authorization && !putHeaders.authorization) {
        putHeaders.Authorization = `Bearer ${token}`;
      }

      const putResp = await fetchImpl(uploadUrl, {
        method: upload.method || 'PUT',
        headers: putHeaders,
        body: fileRes.bytes,
        signal: AbortSignal.timeout(60000),
      });
      if (!putResp.ok) {
        const errText = await putResp.text().catch(() => '');
        throw new ConnectorError('upload_failed', `Failed uploading file bytes (HTTP ${putResp.status}): ${errText.slice(0, 160)}`, 7);
      }

      await postResult({
        status: 'done',
        result_storage_key: upload.key,
        result: {
          path: fileRes.path,
          name: fileRes.name,
          size: fileRes.size,
          mtime: fileRes.mtime,
          content_type: fileRes.contentType,
        },
      });
      return { ok: true, op, id: reqId };
    }

    if (op === 'write') {
      let fileBytes;
      const downloadUrlRaw = reqItem?.download_url || payload.download_url;
      if (typeof downloadUrlRaw === 'string' && downloadUrlRaw.trim()) {
        const downloadUrl = downloadUrlRaw.startsWith('http://') || downloadUrlRaw.startsWith('https://')
          ? downloadUrlRaw
          : `${apiRoot}${downloadUrlRaw.startsWith('/') ? '' : '/'}${downloadUrlRaw}`;
        const dlHeaders = {};
        if (downloadUrl.startsWith(apiRoot)) {
          dlHeaders.Authorization = `Bearer ${token}`;
        }
        const dlResp = await fetchImpl(downloadUrl, {
          method: 'GET',
          headers: dlHeaders,
          signal: AbortSignal.timeout(60000),
        });
        if (!dlResp.ok) {
          throw new ConnectorError('download_failed', `Failed downloading export bytes (HTTP ${dlResp.status})`, 7);
        }
        fileBytes = Buffer.from(await dlResp.arrayBuffer());
      } else if (typeof payload.content_base64 === 'string') {
        fileBytes = Buffer.from(payload.content_base64, 'base64');
      } else if (typeof payload.content === 'string') {
        fileBytes = Buffer.from(payload.content, 'utf8');
      } else {
        throw new ConnectorError('invalid_payload', 'Write request missing download_url or content', 2);
      }

      const written = await sandbox.write(payload.path, fileBytes, {
        overwrite: payload.overwrite !== false,
      });
      if (written.pending_confirmation) {
        await postResult({
          status: 'done',
          result: written,
        });
        return { ok: false, pending_confirmation: true, op, id: reqId };
      }
      await postResult({
        status: 'done',
        result: {
          path: written.path,
          size: written.size,
          overwritten: Boolean(written.overwritten),
          ...(written.trash_path ? { trash_path: written.trash_path } : {}),
        },
      });
      return { ok: true, op, id: reqId };
    }

    if (op === 'delete') {
      const deleted = await sandbox.delete(payload.path);
      if (deleted.pending_confirmation) {
        await postResult({
          status: 'done',
          result: deleted,
        });
        return { ok: false, pending_confirmation: true, op, id: reqId };
      }
      await postResult({
        status: 'done',
        result: {
          path: deleted.path,
          deleted_type: deleted.deleted_type,
          ...(deleted.trash_path ? { trash_path: deleted.trash_path } : {}),
        },
      });
      return { ok: true, op, id: reqId };
    }

    if (op === 'move') {
      const moved = await sandbox.move(
        payload.from ?? payload.from_path,
        payload.to ?? payload.to_path,
        { overwrite: payload.overwrite !== false },
      );
      await postResult({
        status: 'done',
        result: {
          from: moved.from,
          to: moved.to,
          path: moved.path,
          ...(moved.trash_path ? { trash_path: moved.trash_path } : {}),
        },
      });
      return { ok: true, op, id: reqId };
    }

    throw new ConnectorError('unsupported_op', `Unsupported local connector operation: ${op}`, 2);
  } catch (err) {
    const errorCode = err instanceof ConnectorError ? err.code : 'execution_failed';
    const errorMsg = err instanceof Error ? err.message : String(err);
    await postResult({
      status: 'failed',
      error_code: errorCode,
      error: errorMsg,
    }).catch(() => {});
    return { ok: false, op, id: reqId, error_code: errorCode, error: errorMsg };
  }
}

export async function runCloudConnector(sandbox, opts, { apiRoot, token, fetchImpl = fetch, signal } = {}) {
  const modeLabel = sandbox.writable ? '可读写（含覆盖和删除）' : '只读 (--read-only)';
  const modeEn = sandbox.writable ? 'read-write' : 'read-only';
  const hostLabel = os.hostname() || 'local';
  const label = `${sandbox.rootName} (${hostLabel})`;

  let connectionId = null;
  let backoffMs = 1000;
  let printedBanner = false;

  const registerOrHeartbeat = async () => {
    const resp = await fetchImpl(`${apiRoot}/api/local/connect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        connection_id: connectionId,
        root_name: sandbox.rootName,
        label,
        writable: sandbox.writable,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new ConnectorError(
        'unauthorized',
        `Oil Slide 登录凭据无效或已过期。请先运行：${LOGIN_CMD}`,
        3,
      );
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`注册连接失败 (HTTP ${resp.status}): ${txt.slice(0, 160)}`);
    }
    const data = await resp.json();
    connectionId = data?.connection?.id || connectionId;
    return data?.connection;
  };

  const closeConnection = async () => {
    if (!connectionId) return;
    await fetchImpl(`${apiRoot}/api/local/connect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'disconnect',
        connection_id: connectionId,
      }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  };

  while (!signal?.aborted) {
    try {
      await registerOrHeartbeat();
      backoffMs = 1000;
      if (!printedBanner) {
        printedBanner = true;
        console.log(
          `已连接本机：${sandbox.rootName}（路径：${sandbox.rootReal} · ${modeLabel} / ${modeEn}）— 按 Ctrl-C 断开并退出`,
        );
      }

      const pollUrl = new URL(`${apiRoot}/api/local/poll`);
      if (connectionId) pollUrl.searchParams.set('connection_id', connectionId);
      pollUrl.searchParams.set('timeout', String(opts.pollTimeoutSec ?? 25));

      const pollResp = await fetchImpl(pollUrl.href, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(((opts.pollTimeoutSec ?? 25) + 10) * 1000)])
          : AbortSignal.timeout(((opts.pollTimeoutSec ?? 25) + 10) * 1000),
      });

      if (pollResp.status === 401 || pollResp.status === 403) {
        throw new ConnectorError(
          'unauthorized',
          `Oil Slide 登录状态已失效。请运行：${LOGIN_CMD}`,
          3,
        );
      }
      if (pollResp.status === 409 || pollResp.status === 404) {
        const errData = await pollResp.json().catch(() => ({}));
        if (errData?.error === 'connection_replaced') {
          console.error('当前连接已被同账号的新连接替换，正在退出。');
          return 0;
        }
        connectionId = null;
        continue;
      }
      if (!pollResp.ok) {
        throw new Error(`轮询请求异常 (HTTP ${pollResp.status})`);
      }

      const pollData = await pollResp.json();
      const requests = Array.isArray(pollData?.requests)
        ? pollData.requests
        : pollData?.request
          ? [pollData.request]
          : [];

      for (const reqItem of requests) {
        if (!reqItem || !reqItem.id) continue;
        await executeRelayRequest(sandbox, reqItem, { apiRoot, token, fetchImpl });
      }

      if (opts.once) {
        return 0;
      }
    } catch (err) {
      if (signal?.aborted) break;
      if (err instanceof ConnectorError && err.exitCode === 3) {
        throw err;
      }
      if (opts.once) {
        throw err;
      }
      console.error(`[oiloil-connect] 连接中断（${err instanceof Error ? err.message : String(err)}），${Math.round(backoffMs / 1000)}s 后重连...`);
      await delay(backoffMs, undefined, { signal }).catch(() => {});
      backoffMs = Math.min(30000, backoffMs * 2);
    }
  }

  await closeConnection();
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const parsed = parseConnectArgs(argv);
    if (parsed.help) {
      console.log(HELP);
      return 0;
    }

    const sandbox = await LocalSandbox.create(parsed.folder, {
      writable: parsed.allowWrite,
    });

    if (parsed.mcpStdio) {
      await runMcpStdioServer(sandbox);
      return 0;
    }

    const apiRoot = resolveApiRoot();
    let token = await readOilToken();
    if (!token) {
      console.log('首次使用需要登录 Oil Slide，正在打开登录流程…');
      const { main: imageMain } = await import('./oiloil-image.mjs');
      const loginCode = await imageMain(['login']);
      token = loginCode ? null : await readOilToken();
    }
    if (!token) {
      throw new ConnectorError(
        'not_logged_in',
        `尚未登录 Oil Slide，无法连接本机文件夹。请先运行：\n  ${LOGIN_CMD}`,
        3,
      );
    }

    const abortController = new AbortController();
    const onSignal = () => {
      if (!abortController.signal.aborted) {
        console.log('\n正在断开本机文件夹连接...');
        abortController.abort();
      }
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try {
      return await runCloudConnector(sandbox, parsed, {
        apiRoot,
        token,
        signal: abortController.signal,
      });
    } finally {
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
    }
  } catch (error) {
    if (error instanceof ConnectorError) {
      console.error(error.message);
      return error.exitCode || 1;
    }
    console.error('运行本机文件夹连接器时发生意外错误，请检查目录权限与网络后重试。');
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
