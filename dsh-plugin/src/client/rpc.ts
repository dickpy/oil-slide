import type { ReviewRequest, ReviewResult } from "../shared/review.ts";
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
  reviewDeck: (request: ReviewRequest) => Promise<RemoteAnswer<ReviewResult>>;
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
  reviewDeck: (request: ReviewRequest) => Promise<ReviewResult>;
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
  requestWorkflow?: (sessionId: string | undefined, text: string, review?: StyleReply | { outlineId: string }) => Promise<"requested" | "answered" | "blocked" | "clipboard" | "none">;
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

export interface StyleReply {
  reviewId?: string;
  legacySingleDeck?: boolean;
  candidates: number[];
  selected?: number;
}

interface PendingCard {
  sessionId: string;
  kind: string;
  review?: unknown;
  questions?: Array<{ id: string; question: string; multiSelect?: boolean; options?: Array<{ label: string }> }>;
  snapshot?: () => { channel?: string; closed?: boolean };
  answer?: (value: { answers: Array<{ id: string; selected: string[]; custom?: string }> }) => Promise<void>;
  dismiss?: () => Promise<void>;
}

function pendingCardForSession(ctx: unknown, sessionId: string | undefined): PendingCard | undefined {
  if (!sessionId) return undefined;
  const ui = readCtxService(ctx, "uiSession") as {
    pendingInteractions?: { getSnapshot(): ReadonlyMap<string, PendingCard> };
    sessionStatus?: { getSnapshot(): ReadonlyMap<string, { pendingInteraction?: PendingCard }> };
  } | undefined;
  // Newer hosts expose pending interactions directly. An empty entry means this session has no card.
  if (ui?.pendingInteractions) return ui.pendingInteractions.getSnapshot().get(sessionId);
  return ui?.sessionStatus?.getSnapshot().get(sessionId)?.pendingInteraction;
}

// Match the literal choice identity, including when the host puts the recommended option first.
function optionNumber(label: string): number | undefined {
  const token = /^(?:设计稿|方案|方向|design|option)\s*([123一二三])(?=$|[\s·:：.、(（–—-])/i.exec(label.trim())?.[1];
  return token ? ({ 一: 1, 二: 2, 三: 3 }[token] ?? Number(token)) : undefined;
}

export async function answerStyleCard(card: PendingCard, sessionId: string, text: string, review: StyleReply) {
  const question = card.questions?.[0];
  if (card.sessionId !== sessionId || card.kind !== "question" || card.review !== undefined ||
      card.questions?.length !== 1 || !question || question.multiSelect || !card.answer) return false;
  if (review.reviewId ? question.id !== review.reviewId :
    (!review.legacySingleDeck || question.id.startsWith("oil_style_") ||
      !/(?:设计稿|封面定稿|选.*(?:设计|终稿)|design.*(?:choose|select)|choose.*design)/i.test(question.question))) return false;
  const choices = question.options ?? [];
  const labels = new Map<number, string>();
  for (const opt of choices) {
    const number = optionNumber(opt.label);
    if (number === undefined) continue;
    if (labels.has(number)) return false;
    labels.set(number, opt.label);
  }
  if (review.candidates.length !== labels.size || !review.candidates.every(n => labels.has(n))) return false;
  const snapshot = card.snapshot?.();
  if (snapshot?.closed) return false;
  const selected = review.selected === undefined ? undefined : labels.get(review.selected);
  if (review.selected !== undefined && !selected) return false;
  await card.answer({ answers: [selected ? { id: question.id, selected: [selected] }
    : { id: question.id, selected: [], custom: text }] });
  if (snapshot?.channel === "rpc") await card.dismiss?.().catch(() => {});
  return true;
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
    reviewDeck: async request => unwrap(await requireRemote().reviewDeck(request), "Deck operation failed"),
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
    requestWorkflow: async (sessionId, text, review) => {
      const pending = pendingCardForSession(ctx, sessionId);
      if (pending && sessionId) {
        if (review && "outlineId" in review) {
          const question = pending.questions?.[0];
          const snapshot = pending.snapshot?.();
          if (pending.sessionId === sessionId && pending.kind === "question" && pending.review === undefined &&
              pending.questions?.length === 1 && question?.id === review.outlineId && !question.multiSelect &&
              !snapshot?.closed && pending.answer) {
            await pending.answer({ answers: [{ id: question.id, selected: [], custom: text }] });
            if (snapshot?.channel === "rpc") await pending.dismiss?.().catch(() => {});
            return "answered";
          }
        } else if (review && await answerStyleCard(pending, sessionId, text, review)) return "answered";
        return "blocked";
      }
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
