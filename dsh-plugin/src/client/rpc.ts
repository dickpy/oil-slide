import type {
  BrandAssetsResult,
  ImageChannelSettings,
  ImageChannelSettingsUpdate,
  ImageChannelConnection,
  ImageModelDiscovery,
  CompileDeckPptxRequest,
  CompileDeckPptxResult,
  DeckHtmlPreviewRequest,
  DeckHtmlPreviewResult,
  ScanDecksRequest,
  ScanDecksResult,
  WaitPreviewSignalRequest,
  WaitPreviewSignalResult,
  WorkspaceImageRequest,
  WorkspaceImageResult,
} from "../shared/types.ts";

export interface RemoteAnswer<T> {
  ok: boolean;
  value?: T;
  error?: { code: string; message: string };
}

export interface OilSlideRemoteWire {
  getImageChannels: (req: Record<string, never>) => Promise<RemoteAnswer<ImageChannelSettings>>;
  saveImageChannels: (req: ImageChannelSettingsUpdate) => Promise<RemoteAnswer<ImageChannelSettings>>;
  discoverImageModels: (req: ImageChannelConnection) => Promise<RemoteAnswer<ImageModelDiscovery>>;
  getBrandAssets: (req: Record<string, never>) => Promise<RemoteAnswer<BrandAssetsResult>>;
  scanDecks: (req: ScanDecksRequest) => Promise<RemoteAnswer<ScanDecksResult>>;
  getDeckHtmlPreview: (req: DeckHtmlPreviewRequest) => Promise<RemoteAnswer<DeckHtmlPreviewResult>>;
  getStandaloneDeckHtml: (req: DeckHtmlPreviewRequest) => Promise<RemoteAnswer<DeckHtmlPreviewResult>>;
  getWorkspaceImageDataUrl: (req: WorkspaceImageRequest) => Promise<RemoteAnswer<WorkspaceImageResult>>;
  compileDeckPptx: (req: CompileDeckPptxRequest) => Promise<RemoteAnswer<CompileDeckPptxResult>>;
  waitForPreviewSignal: (
    req: WaitPreviewSignalRequest,
    signal?: AbortSignal,
  ) => Promise<RemoteAnswer<WaitPreviewSignalResult>>;
}

export interface OilSlideClientFace {
  getImageChannels: () => Promise<ImageChannelSettings>;
  saveImageChannels: (req: ImageChannelSettingsUpdate) => Promise<ImageChannelSettings>;
  isReady: () => boolean;
  discoverImageModels: (req: ImageChannelConnection) => Promise<ImageModelDiscovery>;
  getBrandAssets: () => Promise<BrandAssetsResult>;
  scanDecks: (workspaceRoot?: string) => Promise<ScanDecksResult>;
  getDeckHtmlPreview: (
    deckRelPath: string,
    workspaceRoot?: string,
  ) => Promise<DeckHtmlPreviewResult>;
  getStandaloneDeckHtml: (
    deckRelPath: string,
    workspaceRoot?: string,
  ) => Promise<DeckHtmlPreviewResult>;
  getWorkspaceImageDataUrl: (
    relPath: string,
    workspaceRoot?: string,
    options?: { maxWidth?: number; quality?: number },
  ) => Promise<WorkspaceImageResult>;
  compileDeckPptx: (
    deckRelPath: string,
    options?: { workspaceRoot?: string; outRelPath?: string },
  ) => Promise<CompileDeckPptxResult>;
  waitForPreviewSignal: (
    afterSeq: number,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => Promise<WaitPreviewSignalResult>;
  requestWorkflow?: (sessionId: string | undefined, text: string) => Promise<"requested" | "clipboard" | "none">;
  prefillComposer: (
    sessionId: string | undefined,
    text: string,
  ) => Promise<"composer" | "clipboard" | "none">;
}

function unwrap<T>(answer: RemoteAnswer<T>, fallback: string): T {
  if (!answer.ok || answer.value === undefined) {
    throw new Error(answer.error?.message ?? fallback);
  }
  return answer.value;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  try {
    if (typeof document === "undefined") return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function buildSessionFileAddress(sessionId: string, relOrAbsPath: string): string {
  const normalized = relOrAbsPath.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  const encodedSession = encodeURIComponent(sessionId).replace(/%3A/gi, ":");
  const encodedPath = normalized
    .split("/")
    .map((seg) => encodeURIComponent(seg).replace(/%3A/gi, ":"))
    .join("/");
  return `dsh-resource://file/session/${encodedSession}/${encodedPath}`;
}

export function readCtxService(ctx: unknown, name: string): unknown {
  if (ctx === null || ctx === undefined || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  if (typeof record.get === "function") {
    try {
      const val = (record.get as (k: string) => unknown)(name);
      if (val !== undefined) return val;
    } catch {
      // Fall through to property lookup.
    }
  }
  if (name.includes(".")) {
    let cur: unknown = record;
    for (const part of name.split(".")) {
      if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
      cur = (cur as Record<string, unknown>)[part];
    }
    return cur;
  }
  return record[name];
}

interface ScopedComposer {
  setDraft?: (value: string) => void;
  focus?: () => void;
  submit?: (mode: "queue", source: "click") => void;
  state?: { getSnapshot?: () => { draft: string; attachmentIds: readonly unknown[]; phase: string } };
}

function scopedComposer(ctx: unknown, sessionId: string | undefined): ScopedComposer | undefined {
  if (sessionId === undefined) return undefined;
  const sessions = readCtxService(ctx, "sessions") as { scope?: (id: string) => unknown } | undefined;
  const actx = sessions?.scope?.(sessionId);
  if (actx === undefined || actx === null) return undefined;
  const conversation = readCtxService(actx, "conversation") as
    | { input?: { for?: (scope: unknown) => ScopedComposer } }
    | undefined;
  return conversation?.input?.for?.(actx);
}

export function dispatchWorkflowRequest(input: ScopedComposer | undefined, text: string): boolean {
  const state = input?.state?.getSnapshot?.();
  if (!input?.setDraft || !input.submit || !state || state.phase !== "plain"
    || state.draft.trim() !== "" || state.attachmentIds.length > 0) {
    return false;
  }
  input.setDraft(text);
  // Never submit if another value landed in this session or the editor is busy.
  if (input.state?.getSnapshot?.().draft !== text) return false;
  input.submit("queue", "click");
  return true;
}

export function createOilSlideClientFace(ctx: unknown): OilSlideClientFace {
  const remoteOf = (): OilSlideRemoteWire | undefined =>
    readCtxService(ctx, "remote.oilSlide") as OilSlideRemoteWire | undefined;

  const requireRemote = (): OilSlideRemoteWire => {
    const r = remoteOf();
    if (r === undefined) {
      throw new Error("Oil Slide 后台服务尚未就绪");
    }
    return r;
  };

  return {
    getImageChannels: async () => unwrap(await requireRemote().getImageChannels({}), "读取生图配置失败"),
    saveImageChannels: async (req) => unwrap(await requireRemote().saveImageChannels(req), "保存生图配置失败"),
    isReady: () => remoteOf() !== undefined,
    discoverImageModels: async (req) => unwrap(await requireRemote().discoverImageModels(req), "检测生图模型失败"),
    getBrandAssets: async () => {
      const remote = remoteOf();
      if (remote === undefined) {
        return { markDataUrl: "", emptyDeckCobaltDataUrl: "" };
      }
      const answer = await remote.getBrandAssets({});
      return answer.ok && answer.value !== undefined
        ? answer.value
        : { markDataUrl: "", emptyDeckCobaltDataUrl: "" };
    },
    scanDecks: async (workspaceRoot) =>
      unwrap(
        await requireRemote().scanDecks(
          workspaceRoot !== undefined ? { workspaceRoot } : {},
        ),
        "扫描工作区画稿失败",
      ),
    getDeckHtmlPreview: async (deckRelPath, workspaceRoot) =>
      unwrap(
        await requireRemote().getDeckHtmlPreview({
          deckRelPath,
          ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
        }),
        "读取 HTML 幻灯片失败",
      ),
    getStandaloneDeckHtml: async (deckRelPath, workspaceRoot) =>
      unwrap(
        await requireRemote().getStandaloneDeckHtml({
          deckRelPath,
          ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
        }),
        "导出独立 HTML 失败",
      ),
    getWorkspaceImageDataUrl: async (relPath, workspaceRoot, options) => {
      const remote = remoteOf();
      if (remote === undefined) {
        return { found: false, relPath, mime: "", dataUrl: "" };
      }
      const answer = await remote.getWorkspaceImageDataUrl({
        relPath,
        ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
        ...(options?.maxWidth !== undefined ? { maxWidth: options.maxWidth } : {}),
        ...(options?.quality !== undefined ? { quality: options.quality } : {}),
      });
      return answer.ok && answer.value !== undefined
        ? answer.value
        : { found: false, relPath, mime: "", dataUrl: "" };
    },
    compileDeckPptx: async (deckRelPath, options) =>
      unwrap(
        await requireRemote().compileDeckPptx({
          deckRelPath,
          ...(options?.workspaceRoot !== undefined
            ? { workspaceRoot: options.workspaceRoot }
            : {}),
          ...(options?.outRelPath !== undefined ? { outRelPath: options.outRelPath } : {}),
        }),
        "导出 PPTX 失败",
      ),
    waitForPreviewSignal: async (afterSeq, options) => {
      const remote = remoteOf();
      if (remote === undefined) {
        return { changed: false, seq: afterSeq, signal: null };
      }
      const answer = await remote.waitForPreviewSignal(
        {
          afterSeq,
          ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        },
        options?.signal,
      );
      if (!answer.ok || answer.value === undefined) {
        return { changed: false, seq: afterSeq, signal: null };
      }
      return answer.value;
    },
    requestWorkflow: async (sessionId, text) => {
      if (dispatchWorkflowRequest(scopedComposer(ctx, sessionId), text)) return "requested";
      return await copyToClipboard(text) ? "clipboard" : "none";
    },
    prefillComposer: async (sessionId, text) => {
      try {
        const input = scopedComposer(ctx, sessionId);
        if (typeof input?.setDraft === "function") {
          input.setDraft(text);
          input.focus?.();
          return "composer";
        }
      } catch {
        // Fall through to clipboard copy.
      }
      const copied = await copyToClipboard(text);
      return copied ? "clipboard" : "none";
    },
  };
}
