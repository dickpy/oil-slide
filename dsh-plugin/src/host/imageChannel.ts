import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { discoverCatalog } from "./modelDiscovery.ts";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { resolveOilSlideConfigPath, type InspectImageTokenOptions } from "./credentials.ts";
import { imageChannelSettingsUpdateSchema } from "../shared/schemas.ts";
import type {
  ImageChannelConnection, ImageChannelSettings, ImageChannelSettingsUpdate, ImageModelDiscovery,
} from "../shared/types.ts";

type ConfigOptions = InspectImageTokenOptions;
type StoredSettings = ImageChannelSettingsUpdate & { version: 2 };

const legacySchema = z.object({
  baseUrl: z.string(),
  model: z.string().trim().min(1),
  apiKey: z.string().optional(),
});
function filePath(options: ConfigOptions) {
  const p = (options.platform ?? process.platform) === "win32" ? path.win32 : path.posix;
  return p.join(p.dirname(resolveOilSlideConfigPath(options)), "image-channel.json");
}

function normalize(baseUrl: string) {
  let url: URL | undefined;
  try { url = new URL(baseUrl.trim()); } catch { /* Use a generic error without echoing the URL. */ }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("请填写不含密钥、查询参数或片段的 HTTP(S) API 根地址 / Enter an HTTP(S) API root without credentials or query parameters.");
  }
  return url.href.replace(/\/+$/, "");
}

async function readStored(options: ConfigOptions): Promise<StoredSettings | null> {
  try {
    const data = JSON.parse(await readFile(filePath(options), "utf8"));
    if (data?.version === 2) return {version: 2, ...imageChannelSettingsUpdateSchema.parse(data)};
    const old = legacySchema.parse(data);
    return {
      version: 2,
      revision: "legacy",
      channels: [{id: "legacy", name: new URL(normalize(old.baseUrl)).host, baseUrl: old.baseUrl, models: [old.model], apiKey: old.apiKey}],
      routes: [{channelId: "legacy", model: old.model}],
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("无法读取本机生图配置 / Could not read image-channel.json.");
  }
}

export async function getImageChannels(options: ConfigOptions = {}): Promise<ImageChannelSettings> {
  const stored = await readStored(options);
  const env = options.env ?? process.env;
  let environmentModel = null;
  if (!stored && env.OPENAI_BASE_URL) {
    try {
      normalize(env.OPENAI_BASE_URL);
      environmentModel = env.CODEX_PPT_IMAGE_MODEL || env.IMAGE_TO_EDITABLE_PPT_IMAGE_MODEL || null;
    } catch { /* Ignore an invalid environment URL. */ }
  }
  return {
    revision: stored?.revision ?? "empty",
    channels: stored?.channels.map(({apiKey, ...channel}) => ({...channel, hasKey: Boolean(apiKey)})) ?? [],
    routes: stored?.routes ?? [],
    environmentModel,
  };
}

function resolveKey(connection: ImageChannelConnection, previous: StoredSettings | null) {
  if (connection.apiKey !== undefined) return connection.apiKey.trim() || undefined;
  const saved = previous?.channels.find(channel => channel.id === connection.id);
  return saved && normalize(saved.baseUrl) === normalize(connection.baseUrl) ? saved.apiKey : undefined;
}

// Serializing writes makes the revision check and replacement a single host operation.
let pendingSave: Promise<unknown> = Promise.resolve();

export function saveImageChannels(input: ImageChannelSettingsUpdate, options: ConfigOptions = {}): Promise<ImageChannelSettings> {
  const save = pendingSave.then(async () => {
    const request = imageChannelSettingsUpdateSchema.parse(input);
    const previous = await readStored(options);
    if (request.revision !== (previous?.revision ?? "empty")) {
      throw new Error("配置已在别处更新。请重新打开设置 / Settings changed elsewhere. Reopen the panel.");
    }
    const channels = request.channels.map(channel => ({
      ...channel,
      baseUrl: normalize(channel.baseUrl),
      models: [...new Set(channel.models)],
      apiKey: resolveKey(channel, previous),
    }));
    const byId = new Map(channels.map(channel => [channel.id, channel]));
    const routeKeys = request.routes.map(ref => JSON.stringify([ref.channelId, ref.model]));
    if (byId.size !== channels.length || new Set(routeKeys).size !== routeKeys.length ||
        request.routes.some(ref => !byId.get(ref.channelId)?.models.includes(ref.model))) {
      throw new Error("模型顺序包含重复项或已移除的模型 / The model order contains duplicate or removed models.");
    }

    const stored: StoredSettings = {version: 2, revision: randomUUID(), channels, routes: request.routes};
    const target = filePath(options);
    const temp = target + "." + randomUUID() + ".tmp";
    await mkdir(path.dirname(target), {recursive: true, mode: 0o700});
    try {
      await writeFile(temp, JSON.stringify(stored), {mode: 0o600, flag: "wx"});
      await rename(temp, target);
    } finally {
      await rm(temp, {force: true});
    }
    return getImageChannels(options);
  });
  pendingSave = save.catch(() => undefined);
  return save;
}

export async function discoverImageModels(connection: ImageChannelConnection, options: ConfigOptions = {}, signal?: AbortSignal): Promise<ImageModelDiscovery> {
  const baseUrl = normalize(connection.baseUrl);
  const apiKey = resolveKey(connection, await readStored(options));
  return discoverCatalog(baseUrl, apiKey, signal);
}
