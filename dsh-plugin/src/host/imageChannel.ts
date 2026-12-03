import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveOilSlideConfigPath, type InspectImageTokenOptions } from "./credentials.ts";
import type { ImageChannelSettings, ImageChannelUpdate } from "../shared/types.ts";

function filePath(options: InspectImageTokenOptions) {
  const p = (options.platform ?? process.platform) === "win32" ? path.win32 : path.posix;
  return p.join(p.dirname(resolveOilSlideConfigPath(options)), "image-channel.json");
}

function normalize(baseUrl: string) {
  const u = new URL(baseUrl.trim());
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
    throw new Error("Base URL 必须是 HTTP(S) 接口根地址，密钥请填写在 API Key 字段。");
  }
  return u.href.replace(/\/+$/, "");
}

async function readStored(options: InspectImageTokenOptions): Promise<ImageChannelUpdate | null> {
  try {
    const data = JSON.parse(await readFile(filePath(options), "utf8"));
    if (typeof data.baseUrl !== "string" || typeof data.model !== "string" ||
       (data.apiKey !== undefined && typeof data.apiKey !== "string")) throw new Error("invalid");
    return {baseUrl: normalize(data.baseUrl), model: data.model, apiKey: data.apiKey};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("无法读取本机生图渠道配置，请检查 image-channel.json。");
  }
}

export async function getImageChannel(options: InspectImageTokenOptions = {}): Promise<ImageChannelSettings> {
  const stored = await readStored(options);
  const env = options.env ?? process.env;
  let baseUrl = stored?.baseUrl ?? "";
  if (!stored && env.OPENAI_BASE_URL) {
    try { baseUrl = normalize(env.OPENAI_BASE_URL); } catch { /* Show a blank field for an invalid environment URL. */ }
  }
  const model = stored?.model ?? env.CODEX_PPT_IMAGE_MODEL ?? env.IMAGE_TO_EDITABLE_PPT_IMAGE_MODEL ?? "";
  return { baseUrl, model, hasKey: Boolean(stored?.apiKey), fromEnv: !stored && Boolean(baseUrl && model) };
}

export async function saveImageChannel(input: ImageChannelUpdate, options: InspectImageTokenOptions = {}): Promise<ImageChannelSettings> {
  const baseUrl = normalize(input.baseUrl);
  const model = input.model.trim();
  if (!model) throw new Error("请填写渠道提供的模型名。");
  const previous = await readStored(options);
  const apiKey = input.apiKey === undefined && previous?.baseUrl === baseUrl ? previous.apiKey : input.apiKey?.trim();
  const target = filePath(options);
  const temp = target + "." + randomUUID() + ".tmp";
  await mkdir(path.dirname(target), {recursive: true, mode: 0o700});
  try {
    await writeFile(temp, JSON.stringify({baseUrl, model, apiKey: apiKey || undefined}), {mode: 0o600, flag: "wx"});
    await rename(temp, target);
  } finally {
    await rm(temp, {force: true});
  }
  return {baseUrl, model, hasKey: Boolean(apiKey), fromEnv: false};
}
