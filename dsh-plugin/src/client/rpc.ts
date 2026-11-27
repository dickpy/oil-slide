import type {
  BrandAssetsResult,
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
  getBrandAssets: (req: Record<string, never>) => Promise<RemoteAnswer<BrandAssetsResult>>;
  scanDecks: (req: ScanDecksRequest) => Promise<RemoteAnswer<ScanDecksResult>>;
  getDeckHtmlPreview: (req: DeckHtmlPreviewRequest) => Promise<RemoteAnswer<DeckHtmlPreviewResult>>;
  getWorkspaceImageDataUrl: (req: WorkspaceImageRequest) => Promise<RemoteAnswer<WorkspaceImageResult>>;
  compileDeckPptx: (req: CompileDeckPptxRequest) => Promise<RemoteAnswer<CompileDeckPptxResult>>;
  waitForPreviewSignal: (
    req: WaitPreviewSignalRequest,
    signal?: AbortSignal,
  ) => Promise<RemoteAnswer<WaitPreviewSignalResult>>;
}

export interface OilSlideClientFace {
  isReady: () => boolean;
  getBrandAssets: () => Promise<BrandAssetsResult>;
  scanDecks: (workspaceRoot?: string) => Promise<ScanDecksResult>;
  getDeckHtmlPreview: (
    deckRelPath: string,
    workspaceRoot?: string,
  ) => Promise<DeckHtmlPreviewResult>;
  getWorkspaceImageDataUrl: (
    relPath: string,
    workspaceRoot?: string,
  ) => Promise<WorkspaceImageResult>;
  compileDeckPptx: (
    deckRelPath: string,
    options?: { workspaceRoot?: string; outRelPath?: string },
  ) => Promise<CompileDeckPptxResult>;
  waitForPreviewSignal: (
    afterSeq: number,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => Promise<WaitPreviewSignalResult>;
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

export function createOilSlideClientFace(ctx: {
  get: (name: string) => unknown;
}): OilSlideClientFace {
  const remoteOf = (): OilSlideRemoteWire | undefined =>
    ctx.get("remote.oilSlide") as OilSlideRemoteWire | undefined;

  const requireRemote = (): OilSlideRemoteWire => {
    const r = remoteOf();
    if (r === undefined) {
      throw new Error("Oil Slide 后台服务尚未就绪");
    }
    return r;
  };

  return {
    isReady: () => remoteOf() !== undefined,
    getBrandAssets: async () => {
      const remote = remoteOf();
      if (remote === undefined) {
        return { markDataUrl: "" };
      }
      const answer = await remote.getBrandAssets({});
      return answer.ok && answer.value !== undefined
        ? answer.value
        : { markDataUrl: "" };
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
    getWorkspaceImageDataUrl: async (relPath, workspaceRoot) => {
      const remote = remoteOf();
      if (remote === undefined) {
        return { found: false, relPath, mime: "", dataUrl: "" };
      }
      const answer = await remote.getWorkspaceImageDataUrl({
        relPath,
        ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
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
    prefillComposer: async (sessionId, text) => {
      try {
        if (sessionId !== undefined) {
          const sessions = ctx.get("sessions") as
            | { scope?: (id: string) => { get?: (name: string) => unknown } | undefined }
            | undefined;
          const actx = sessions?.scope?.(sessionId);
          const conversation = actx?.get?.("conversation") as
            | {
                input?: {
                  for?: (scope: unknown) => {
                    setDraft?: (value: string) => void;
                    focus?: () => void;
                  };
                };
              }
            | undefined;
          const input = conversation?.input?.for?.(actx);
          if (typeof input?.setDraft === "function") {
            input.setDraft(text);
            input.focus?.();
            return "composer";
          }
        }
      } catch {
        // Fall through to clipboard copy.
      }
      const copied = await copyToClipboard(text);
      return copied ? "clipboard" : "none";
    },
  };
}
