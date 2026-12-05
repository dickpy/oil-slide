import type { ImageModelDiscovery } from "../shared/types.ts";

type Entry = { id: string; capability?: boolean };

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function strings(value: unknown): string[] {
  const items = Array.isArray(value) ? value : [value];
  return items.filter((item): item is string => typeof item === "string")
    .map(item => item.toLowerCase().trim());
}

const imageTasks = /\b(?:text[-_ ]?to[-_ ]?image|image[-_ ]?(?:gen(?:eration)?|edit(?:ing)?))\b/i;

function imageCapability(model: Record<string, unknown>): boolean | undefined {
  const endpoints = strings(model.supported_endpoint_types);
  if (strings(model.kind).includes("image") ||
      endpoints.some(value => imageTasks.test(value) || /images\/(?:generations|edits)$/.test(value))) return true;

  const outputs = [fields(model.modalities).output, fields(model.architecture).output_modalities,
    model.output_modalities, model.outputModalities, model.supported_output_modalities].flatMap(strings);
  if (outputs.includes("image")) return true;

  const caps = fields(model.capabilities);
  const flags = [caps.image_generation, caps.imageGeneration, caps.text_to_image, caps.textToImage, caps.image_gen];
  if (flags.includes(true)) return true;
  if (flags.includes(false)) return false;
  const tasks = [model.type, model.task, model.task_type, model.taskType, model.tasks,
    model.model_type, model.modelType, model.description, model.capabilities, Object.values(caps)].flatMap(strings);
  if (tasks.some(value => value === "image" || imageTasks.test(value))) return true;
  if (outputs.length || strings(model.kind).includes("chat") ||
      tasks.some(value => /embedding|rerank|moderation|transcription|speech|audio|video|chat[-_ ]?completion/.test(value))) return false;
  return undefined;
}

function parseCatalog(body: unknown): Entry[] {
  const obj = fields(body);
  const list = [body, obj.data, obj.models, fields(obj.output).models].find(Array.isArray);
  if (!list) throw new Error("渠道响应中没有可识别的模型列表 / No model list in the response.");
  const entries: Entry[] = [];
  for (const item of list) {
    const record = fields(item);
    const name = [item, record.id, record.model].find(value => typeof value === "string" && value.trim());
    if (typeof name !== "string") continue;
    const id = name.trim();
    if (id.length <= 256) entries.push({ id, capability: imageCapability(record) });
  }
  return entries;
}

function likelyImageName(id: string): boolean {
  const name = id.split("/").at(-1) ?? id;
  return /(?:^|[.:_#-])(?:image|img|diffusion|flux|cogview|imagen|seedream|nano[-_]?banana|grok-imagine|dall-e|sdxl|pixart|kolors|ideogram|midjourney|recraft|hunyuan|jimeng|wanx|hidream|playground|sensenova-u\d*)(?=$|[.:_#-])/i.test(name)
    || /^(?:gpt-image|gemini[-\w.]*-image|qwen-image)/i.test(name);
}

async function readCatalog(url: string, headers: HeadersInit, signal: AbortSignal): Promise<Entry[]> {
  let response: Response;
  try {
    response = await fetch(url, { headers, signal, redirect: "error" });
  } catch {
    throw new Error("无法连接模型列表，请检查 API 地址和网络 / Could not reach the model list.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`模型列表请求失败 / Model list request failed (HTTP ${response.status})`);
  }
  return parseCatalog(await response.json().catch(() => null));
}

export async function discoverCatalog(baseUrl: string, key?: string, signal?: AbortSignal): Promise<ImageModelDiscovery> {
  // A pasted request endpoint can be used to locate the catalog on the same gateway.
  const base = new URL(baseUrl);
  const prefix = base.pathname.replace(/\/(?:chat\/completions|images\/(?:generations|edits)|models)$/i, "");
  const root = base.origin + prefix.replace(/\/+$/, "");
  const roots = [root];
  if (!/\/v\d+[a-z\d._-]*$/i.test(prefix)) roots.push(root + "/v1");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const timeout = AbortSignal.timeout(10000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;

  // Merge affirmative hints across lists. An explicit negative beats a name-based guess.
  const evidence = new Map<string, { capability?: boolean; filtered: boolean }>();
  let answered = false;
  let firstError: Error | undefined;
  const lists = await Promise.all(roots.map(apiRoot => Promise.allSettled([
    readCatalog(apiRoot + "/models", headers, deadline),
    readCatalog(apiRoot + "/models?kind=image", headers, deadline),
  ] as const)));
  signal?.throwIfAborted();
  for (const [plain, filtered] of lists) {
    const ordinaryIds = new Set(plain.status === "fulfilled" ? plain.value.map(entry => entry.id) : []);
    const filteredIds = new Set(filtered.status === "fulfilled" ? filtered.value.map(entry => entry.id) : []);
    // Many gateways ignore kind=image entirely. An identical list supplies no extra evidence.
    const isNarrower = ordinaryIds.size > 0 && [...ordinaryIds].some(id => !filteredIds.has(id));
    for (const result of [plain, filtered]) {
      if (result.status === "rejected") {
        firstError ??= result.reason;
        continue;
      }
      answered = true;
      for (const { id, capability } of result.value) {
        const fromImageList = result === filtered && plain.status === "fulfilled" &&
          (isNarrower || !ordinaryIds.has(id));
        const prior = evidence.get(id);
        evidence.set(id, {
          capability: prior?.capability === true ? true : capability ?? prior?.capability,
          filtered: fromImageList || Boolean(prior?.filtered),
        });
      }
    }
  }
  if (!answered) throw firstError ?? new Error("模型列表不可用 / Model list unavailable.");
  const models = [...evidence].map(([id, info]) => ({
    id, imageHint: info.capability ?? (info.filtered || likelyImageName(id)),
  }));
  return { models: models.sort((a, b) => Number(b.imageHint) - Number(a.imageHint) || a.id.localeCompare(b.id)) };
}
