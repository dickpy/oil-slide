#!/usr/bin/env node
// Optional Oil Slide image CLI for hosts without image tools. Node 22+, no dependencies.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const DEFAULT_API_ROOT = 'https://slide.oiloil.org';
const creditsUrl = root => `${root}/credits`;
const LOGIN = 'node <skill>/scripts/oiloil-image.mjs login';
const HELP = `node <skill>/scripts/oiloil-image.mjs image "<说明>" --out slide.png [--ref design.png]
生图使用 Oil Slide 面板「生图设置」中保存的 Images API 渠道。CLI 可单独设置 OPENAI_BASE_URL、CODEX_PPT_IMAGE_MODEL 和可选 OPENAI_API_KEY。
login、logout、whoami、balance 仅用于显式操作上游工作区账号。`;

class CliError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.code = code;
    this.retryableUnbilled = Boolean(options.retryableUnbilled);
    this.retryDelayMs = Number(options.retryDelayMs) || 0;
  }
}
const usage = message => { throw new CliError(2, `${message}。用 node <skill>/scripts/oiloil-image.mjs --help 查看用法。`); };
const quoted = value => JSON.stringify(value);
export function shellQuote(value, platform = process.platform) {
  const text = String(value);
  return platform === 'win32' ? `'${text.replaceAll("'", "''")}'` : `'${text.replaceAll("'", "'\\''")}'`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PREF_VALUES = ['oiloil', 'host'];
const COMMANDS = ['image', 'balance', 'whoami', 'status', 'pref', 'login', 'logout'];

export function parseArgs(argv) {
  const flags = argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length);
  if (!argv.length || flags.includes('--help') || flags.includes('-h')) return { help: true };
  const aliases = { p: 'prompt', s: 'size', o: 'out', r: 'ref', b: 'background' };
  const opts = {}, words = [];
  let command, literal = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!literal && arg === '--') { literal = true; continue; }
    if (!literal && arg.startsWith('-')) {
      const match = arg.match(/^(?:--([a-z-]+)|-([psorb]))(?:=(.*))?$/s);
      const key = match && (match[1] ?? aliases[match[2]]);
      if (key === 'open') {
        if (match[3] !== undefined) usage('--open 不接受参数值');
        if ('open' in opts) usage('--open 只能写一次');
        opts.open = true;
        continue;
      }
      if (!['prompt', 'size', 'out', 'ref', 'background', 'timeout'].includes(key)) usage(`不支持选项 ${arg}`);
      if (key in opts) usage(`--${key} 只能写一次${key === 'ref' ? '，参考图仅支持一张' : ''}`);
      const value = match[3] ?? argv[++i];
      if (!value?.trim() || (match[3] === undefined && value.startsWith('-'))) usage(`--${key} 缺少值`);
      opts[key] = value;
    } else if (!command) {
      if (!COMMANDS.includes(arg)) usage(`未知命令 ${arg}`);
      command = arg;
    } else words.push(arg);
  }
  if (!command) usage('缺少 login、logout、whoami、balance、image、status 或 pref 子命令');
  if (command === 'pref') {
    if (Object.keys(opts).length) usage('pref 不接受选项，用法：pref | pref set <oiloil|host> | pref clear');
    if (words.length === 0) {
      opts.action = 'get';
    } else if (words.length === 1 && words[0] === 'clear') {
      opts.action = 'clear';
    } else if (words.length === 2 && words[0] === 'set') {
      if (!PREF_VALUES.includes(words[1])) usage('pref set 只接受 oiloil 或 host');
      opts.action = 'set';
      opts.value = words[1];
    } else {
      usage('pref 用法：pref | pref set <oiloil|host> | pref clear');
    }
    return { command, opts };
  }
  if (command === 'logout') {
    if (words.length || Object.keys(opts).length) usage('logout 不接受参数或选项');
    return { command, opts };
  }
  if (command === 'login') {
    if (words.length || Object.keys(opts).some(key => !['open', 'timeout'].includes(key))) {
      usage('login 只接受 --open 和 --timeout');
    }
    opts.open = Boolean(opts.open);
    opts.timeout = Number(opts.timeout ?? 900000);
    if (!Number.isInteger(opts.timeout) || opts.timeout < 1 || opts.timeout > 900000) usage('--timeout 应为 1..900000 的整数');
    return { command, opts };
  }
  if (command === 'status') {
    if (Object.keys(opts).some(key => !['timeout', 'out'].includes(key))) usage('status 只接受一个幂等键、--out 和 --timeout');
    if (words.length !== 1 || !UUID_RE.test(words[0])) usage('status 需要一个有效的 image 请求幂等键');
    if (opts.out && /[\\/]$/.test(opts.out)) usage('--out 应为文件路径');
    if (opts.out) opts.out = path.resolve(opts.out);
    opts.key = words[0];
  } else if (command === 'balance' || command === 'whoami') {
    if (words.length || Object.keys(opts).some(key => key !== 'timeout')) usage(`${command} 只接受 --timeout`);
  } else {
    if (Object.keys(opts).some(key => key === 'open')) usage('image 不支持 --open');
    if (opts.prompt && words.length) usage('说明文字请用位置参数或 --prompt 中的一种');
    opts.prompt = (opts.prompt ?? words.join(' ')).trim();
    if (!opts.prompt) usage('image 缺少图片说明');
    const size = (opts.size ?? '1K').trim().toUpperCase();
    const dimensions = size.match(/^([1-9]\d*)\s*[X×]\s*([1-9]\d*)$/);
    if (!['1K', '2K', '4K'].includes(size) && !dimensions) usage('--size 应为 1K、2K、4K 或 宽x高');
    if (dimensions) {
      const width = Number(dimensions[1]), height = Number(dimensions[2]);
      const pixels = width * height;
      if (width % 16 !== 0 || height % 16 !== 0 || Math.max(width, height) > 3840
        || Math.max(width, height) / Math.min(width, height) > 3
        || pixels < 655360 || pixels > 8294400) {
        usage('自定义 --size 需满足：宽高为 16 的倍数，长边不超过 3840，比例不超过 3:1，总像素为 655360..8294400');
      }
    }
    opts.size = dimensions ? `${dimensions[1]}x${dimensions[2]}` : size;
    if (opts.background !== undefined) {
      const bg = opts.background.trim().toLowerCase();
      opts.background = bg === '透明' ? 'transparent' : bg;
      if (!['transparent', 'opaque', 'auto'].includes(opts.background)) usage('--background 应为 transparent、opaque 或 auto');
    }
    if (opts.out && /[\\/]$/.test(opts.out)) usage('--out 应为文件路径');
    opts.out = path.resolve(opts.out ?? 'assets/generated.png');
  }
  opts.timeout = Number(opts.timeout ?? (command === 'image' ? 250000 : 10000));
  if (!Number.isInteger(opts.timeout) || opts.timeout < 1 || opts.timeout > 900000) usage('--timeout 应为 1..900000 的整数');
  return { command, opts };
}

function configRootDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return platform === 'win32'
    ? env.APPDATA || p.join(home, 'AppData', 'Roaming')
    : env.XDG_CONFIG_HOME || p.join(home, '.config');
}

function slideConfigDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(configRootDir(env, platform, home), 'oil-slide');
}

function legacyOilConfigDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(configRootDir(env, platform, home), 'oil');
}

export function tokenConfigPath(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(slideConfigDir(env, platform, home), 'config.json');
}

export function preferencesPath(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(slideConfigDir(env, platform, home), 'preferences.json');
}

export function legacyPreferencesPath(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.join(legacyOilConfigDir(env, platform, home), 'preferences.json');
}

async function readJsonObject(file) {
  let raw;
  try { raw = await fs.readFile(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { exists: false, data: {} };
    throw error;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { exists: true, data: Object.fromEntries(Object.entries(parsed)) };
    }
    return { exists: true, data: {} };
  } catch {
    return { exists: true, data: {} };
  }
}

async function writeJsonAtomic(file, data, prefix = 'oil-slide') {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700).catch(() => {});
  const tmp = path.join(dir, `.${prefix}.${process.pid}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(tmp, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.chmod(tmp, 0o600).catch(() => {});
    await fs.rename(tmp, file);
  } catch (error) {
    await handle?.close().catch(() => {});
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

async function handlePref(opts) {
  const file = preferencesPath();
  const legacyFile = legacyPreferencesPath();
  const current = await readJsonObject(file);
  const legacy = current.exists ? { exists: false, data: {} } : await readJsonObject(legacyFile);
  const effectiveData = current.exists ? current.data : legacy.data;
  if (opts.action === 'get') {
    const value = Object.hasOwn(effectiveData, 'image_tool') && PREF_VALUES.includes(effectiveData.image_tool)
      ? effectiveData.image_tool
      : null;
    if (value === 'oiloil') console.log('当前生图偏好：oiloil（优先使用内置 Oil Slide 生图工具）。');
    else if (value === 'host') console.log('当前生图偏好：host（优先使用宿主自带生图工具）。');
    else console.log('当前生图偏好：未设置（unset）。');
    return;
  }
  if (opts.action === 'set') {
    await writeJsonAtomic(file, { ...effectiveData, image_tool: opts.value }, 'preferences');
    if (opts.value === 'oiloil') console.log('已保存生图偏好：oiloil（优先使用内置 Oil Slide 生图工具）。');
    else console.log('已保存生图偏好：host（优先使用宿主自带生图工具）。');
    return;
  }
  const legacyPresent = (await readJsonObject(legacyFile)).exists;
  if (!current.exists) {
    const hasLegacyPref = Object.hasOwn(legacy.data, 'image_tool') && PREF_VALUES.includes(legacy.data.image_tool);
    if (!hasLegacyPref) {
      console.log('当前生图偏好：未设置（unset），无需清除。');
      return;
    }
    const rest = Object.fromEntries(Object.entries(legacy.data).filter(([key]) => key !== 'image_tool'));
    await writeJsonAtomic(file, rest, 'preferences');
    console.log('已清除生图偏好（当前为 unset）。');
    return;
  }
  const rest = Object.fromEntries(Object.entries(current.data).filter(([key]) => key !== 'image_tool'));
  if (Object.keys(rest).length === 0 && !legacyPresent) {
    await fs.rm(file, { force: true });
  } else {
    await writeJsonAtomic(file, rest, 'preferences');
  }
  console.log('已清除生图偏好（当前为 unset）。');
}

export async function readOilToken(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.OIL_SLIDE_TOKEN?.trim()) return env.OIL_SLIDE_TOKEN.trim();
  if (env.OIL_TOKEN?.trim()) return env.OIL_TOKEN.trim();
  try {
    const config = JSON.parse(await fs.readFile(tokenConfigPath(env, platform, home), 'utf8'));
    return typeof config?.token === 'string' ? config.token.trim() : '';
  } catch { return ''; }
}

function apiRoot({ allowDefault = false } = {}) {
  try {
    const url = new URL(process.env.OIL_IMAGE_API?.trim() || DEFAULT_API_ROOT);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    return url.href.replace(/\/+$/, '');
  } catch {
    if (allowDefault) return DEFAULT_API_ROOT;
    usage('OIL_IMAGE_API 应为不带凭据、查询参数或片段的 HTTP(S) 根地址');
  }
}

function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

function openBrowser(url) {
  try {
    const child = process.platform === 'darwin'
      ? spawn('open', [url], { detached: true, stdio: 'ignore' })
      : process.platform === 'win32'
        ? spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Best-effort only; URL is already printed.
  }
}

function extractEmail(payload) {
  if (typeof payload?.user?.email === 'string' && payload.user.email.trim()) return payload.user.email.trim();
  if (typeof payload?.email === 'string' && payload.email.trim()) return payload.email.trim();
  return '';
}

function extractDeviceError(payload) {
  if (typeof payload?.error === 'string') return payload.error.trim();
  if (typeof payload?.error?.code === 'string') return payload.error.code.trim();
  return '';
}

async function handleLogin(opts, root) {
  let deadline = Date.now() + opts.timeout;
  let startResp, startRaw;
  try {
    startResp = await fetch(`${root}/api/cli/device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'oil-slide-image', platform: process.platform }),
      signal: AbortSignal.timeout(Math.min(opts.timeout, 15000)),
      redirect: 'error',
    });
    startRaw = await startResp.text();
  } catch {
    throw new CliError(6, '连接 Oil Slide 登录接口失败或请求超时，请检查网络后重试。');
  }
  if (startResp.status === 429) {
    const retryAfter = startResp.headers.get('retry-after')?.trim();
    const retryHint = retryAfter && /^\d+$/.test(retryAfter) ? `（建议 ${retryAfter}s 后重试）` : '';
    throw new CliError(7, `Oil Slide 登录请求过于频繁（HTTP 429）${retryHint}，请稍后重试。`);
  }
  if (!startResp.ok) {
    throw new CliError(7, `Oil Slide 登录初始化失败（HTTP ${startResp.status}），请稍后重试。`);
  }
  let device;
  try { device = JSON.parse(startRaw); }
  catch { throw new CliError(7, 'Oil Slide 登录接口返回了无法解析的响应，请稍后重试。'); }

  const deviceCode = typeof device?.device_code === 'string' ? device.device_code.trim() : '';
  const userCode = typeof device?.user_code === 'string' ? device.user_code.trim() : '';
  const verificationUri = safeHttpUrl(device?.verification_uri);
  const verificationUriComplete = safeHttpUrl(device?.verification_uri_complete);
  if (!deviceCode || !userCode || (!verificationUri && !verificationUriComplete)) {
    throw new CliError(7, 'Oil Slide 登录接口返回的授权信息不完整，请稍后重试。');
  }
  const expiresIn = typeof device?.expires_in === 'number' && Number.isFinite(device.expires_in) && device.expires_in > 0
    ? Math.round(device.expires_in)
    : 900;
  deadline = Math.min(deadline, Date.now() + expiresIn * 1000);
  const initialIntervalMs = typeof device?.interval === 'number' && Number.isFinite(device.interval) && device.interval > 0
    ? Math.max(10, Math.round(device.interval * 1000))
    : 5000;

  const openUrl = verificationUriComplete || verificationUri;
  const lines = [
    '请在浏览器打开以下链接完成 Oil Slide 登录授权：',
    `  登录链接：${openUrl}`,
    `  授权码：${userCode}`,
  ];
  if (verificationUri && verificationUri !== openUrl) {
    lines.push(`  备用入口：${verificationUri}`);
  }
  lines.push(`等待浏览器确认（${Math.round(expiresIn / 60)} 分钟内有效）...`);
  console.log(lines.join('\n'));
  if (opts.open) openBrowser(openUrl);

  let intervalMs = initialIntervalMs;
  while (true) {
    const remainingBeforeSleep = deadline - Date.now();
    if (remainingBeforeSleep <= 0) {
      throw new CliError(6, `登录链接已过期（${Math.round(expiresIn / 60)} 分钟内未完成授权）。请重新运行 login 命令，会生成新的链接。`);
    }
    await delay(Math.min(intervalMs, remainingBeforeSleep));
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new CliError(6, `登录链接已过期（${Math.round(expiresIn / 60)} 分钟内未完成授权）。请重新运行 login 命令，会生成新的链接。`);
    }

    let pollResp, pollRaw;
    try {
      pollResp = await fetch(`${root}/api/cli/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_code: deviceCode }),
        signal: AbortSignal.timeout(Math.min(15000, Math.max(1000, remaining))),
        redirect: 'error',
      });
      pollRaw = await pollResp.text();
    } catch {
      throw new CliError(6, '轮询 Oil Slide 登录状态失败或请求超时，请检查网络后重新运行 login 命令。');
    }

    let data = null;
    try { data = JSON.parse(pollRaw); } catch { data = null; }

    if (pollResp.ok) {
      const token = typeof data?.token === 'string' ? data.token.trim() : '';
      if (!token) throw new CliError(7, 'Oil Slide 登录接口未返回有效令牌，请稍后重试。');
      const configFile = tokenConfigPath();
      await writeJsonAtomic(configFile, { token }, 'config');
      const email = extractEmail(data);
      console.log(`Oil Slide 登录成功${email ? `（${email}）` : ''}。凭据已保存到 ${quoted(configFile)}，可在 ${creditsUrl(root)} 查看余额或管理设备。`);
      return;
    }

    if (pollResp.status === 400) {
      const errCode = extractDeviceError(data);
      if (errCode === 'authorization_pending') continue;
      if (errCode === 'slow_down') {
        if (typeof data?.interval === 'number' && Number.isFinite(data.interval) && data.interval > 0) {
          intervalMs = Math.max(intervalMs + 1, Math.round(data.interval * 1000));
        } else {
          intervalMs += initialIntervalMs >= 1000 ? 5000 : Math.max(50, initialIntervalMs);
        }
        continue;
      }
      if (errCode === 'access_denied') {
        throw new CliError(5, 'Oil Slide 登录授权已被拒绝。如需使用，请重新运行 login 命令。');
      }
      if (errCode === 'expired_token') {
        throw new CliError(5, 'Oil Slide 授权码已过期，请重新运行 login 命令。');
      }
      throw new CliError(7, `Oil Slide 登录状态返回异常（HTTP 400${errCode ? `: ${errCode}` : ''}），请重新运行 login 命令。`);
    }

    if (pollResp.status === 429) {
      const retryAfter = pollResp.headers.get('retry-after')?.trim();
      if (retryAfter && /^\d+$/.test(retryAfter)) {
        intervalMs = Math.max(intervalMs, Number(retryAfter) * 1000);
      } else {
        intervalMs += initialIntervalMs >= 1000 ? 5000 : Math.max(50, initialIntervalMs);
      }
      continue;
    }

    throw new CliError(7, `Oil Slide 登录状态查询失败（HTTP ${pollResp.status}），请稍后重试。`);
  }
}

async function handleLogout(root) {
  const file = tokenConfigPath();
  const { exists, data } = await readJsonObject(file);
  if (!exists) {
    console.log(`当前本机未保存 Oil Slide 登录凭据。如需撤销已有设备授权，请前往 ${creditsUrl(root)}。`);
  } else {
    const rest = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'token'));
    if (Object.keys(rest).length === 0) {
      await fs.rm(file, { force: true });
    } else {
      await writeJsonAtomic(file, rest, 'config');
    }
    console.log(`已清除本机保存的 Oil Slide 登录凭据。如需撤销该设备授权，请前往 ${creditsUrl(root)} 操作。`);
  }
  if (process.env.OIL_SLIDE_TOKEN?.trim() || process.env.OIL_TOKEN?.trim()) {
    console.log('提示：当前环境变量中仍设置了生图令牌，本次仅清除了本地配置文件。');
  }
}

async function renderImage(opts) {
  const script = fileURLToPath(new URL('../vendor/image-to-editable-ppt/cli/editppt/runtime/image_gen.py', import.meta.url));
  const size = ({ '1K': '1024x1024', '2K': '2048x2048', '4K': '3840x2160' })[opts.size] ?? opts.size;
  const args = [script, opts.ref ? 'edit' : 'generate', '--prompt', opts.prompt,
    '--size', size, '--out', opts.out, '--timeout', String(opts.timeout / 1000)];
  if (opts.ref) args.push('--image', opts.ref);
  if (opts.background) args.push('--background', opts.background);
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.OIL_SLIDE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), args, {stdio: 'inherit'});
    child.once('error', () => reject(new CliError(1, '未找到 Python，请安装 Python 3.10+、Pillow 和 requests。')));
    child.once('exit', code => resolve(code ?? 1));
  });
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const parsed = parseArgs(argv);
    if (parsed.help) { console.log(HELP); return 0; }
    const { command, opts } = parsed;
    if (command === 'image') return await renderImage(opts);
    if (command === 'status') throw new CliError(2, '自定义渠道按请求直接返回图片。');
    if (command === 'pref') { await handlePref(opts); return 0; }
    if (command === 'logout') { await handleLogout(apiRoot({allowDefault: true})); return 0; }
    const root = apiRoot();
    if (command === 'login') { await handleLogin(opts, root); return 0; }
    const token = await readOilToken();
    if (!token) throw new CliError(3, `尚未登录 Oil Slide。可运行 ${LOGIN} 登录，账户页面为 ${creditsUrl(root)}。`);
    const response = await fetch(`${root}/v1/credits`, {headers: {Authorization: `Bearer ${token}`},
      signal: AbortSignal.timeout(opts.timeout), redirect: 'error'});
    if (!response.ok) throw new CliError(7, `Oil Slide 账号查询失败（HTTP ${response.status}）`);
    const result = await response.json();
    const email = extractEmail(result);
    if (command === 'balance' && !Number.isFinite(result?.balance)) throw new CliError(7, '账号未返回有效余额。');
    console.log(command === 'balance' ? `Oil Slide 余额：${result.balance} 积分${email ? `（账号：${email}）` : ''}。`
      : `当前登录 Oil Slide 账号：${email || '已登录'}${Number.isFinite(result.balance) ? `（余额：${result.balance} 积分）` : ''}。`);
    return 0;
  } catch (error) {
    console.error(error instanceof CliError ? error.message : '操作失败，请检查路径、设置或网络。');
    return error instanceof CliError ? error.code : 1;
  }
}

const real = file => fs.realpath(file).catch(() => path.resolve(file));
if (process.argv[1] && await real(process.argv[1]) === await real(fileURLToPath(import.meta.url))) {
  process.exitCode = await main();
}
