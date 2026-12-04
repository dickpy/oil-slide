import { DeckReviewService } from "./review.ts";
import type { ReviewRequest } from "../shared/review.ts";
import { discoverImageModels, getImageChannels, saveImageChannels } from "./imageChannel.ts";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";

import type { Context } from "@deepseek-ai/cordis";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";

import {
  loadBrandAssets,
  resolvePluginAssets,
  type ResolvedPluginAssets,
} from "./assets.ts";
import { compileDeckToPptx, maybeRebuildIndexFromSlides } from "./compiler.ts";
import {
  assertAbsoluteWorkspace,
  readDeckHtmlPreview,
  readStandaloneDeckHtml,
  readWorkspaceImageDataUrl,
  resolveConfinedWorkspacePath,
  scanWorkspaceDecks,
} from "./decks.ts";
import { resolvePythonBinFast, runEnvironmentDoctor } from "./doctor.ts";
import { REMOTE_NAMESPACE } from "../shared/remote-contract.ts";
import type {
  BrandAssetsRequest,
  BrandAssetsResult,
  CompileDeckPptxRequest,
  CompileDeckPptxResult,
  DeckHtmlPreviewRequest,
  DeckHtmlPreviewResult,
  DoctorReport,
  DoctorRequest,
  ImageChannelConnection,
  ImageChannelSettingsUpdate,
  PreviewSignal,
  PreviewTabPreference,
  ScanDecksRequest,
  ScanDecksResult,
  WaitPreviewSignalRequest,
  WaitPreviewSignalResult,
  WorkspaceImageRequest,
  WorkspaceImageResult,
} from "../shared/types.ts";

export interface OilSlideConfig {
  defaultWorkspaceRoot?: string;
}

export class OilSlideService extends TypertRemoteService {
  // Note: DSH Typert Gateway invokes methods on a Cordis proxy; avoid JS `#private` fields.
  readonly hostCtx: Context;
  readonly assets: ResolvedPluginAssets;
  readonly defaultWorkspaceRoot: string | undefined;
  previewSeq = 0;
  latestPreviewSignal: PreviewSignal | null = null;
  readonly previewWaiters = new Set<() => void>();

  constructor(ctx: Context, config: OilSlideConfig = {}, assets?: ResolvedPluginAssets) {
    super(ctx, REMOTE_NAMESPACE);
    this.hostCtx = ctx;
    this.assets = assets ?? resolvePluginAssets();
    this.defaultWorkspaceRoot = config.defaultWorkspaceRoot;
  }

  readonly deckReview = new DeckReviewService();

  reviewDeck(request: ReviewRequest) {
    const workspace = this.resolveWorkspaceRoot(request.workspaceRoot);
    if (!workspace) throw new Error("No active workspace");
    return this.deckReview.handle(this.assets, workspace, request, () => {
      this.notifyPreview({ workspaceRoot: workspace, deckRelPath: request.deckRelPath, tab: "canvas" });
    });
  }

  getImageChannels() { return getImageChannels(); }

  saveImageChannels(request: ImageChannelSettingsUpdate) { return saveImageChannels(request); }

  discoverImageModels(request: ImageChannelConnection, signal?: AbortSignal) {
    return discoverImageModels(request, {}, signal);
  }

  notifyPreview(options?: {
    deckRelPath?: string | null;
    tab?: PreviewTabPreference;
    workspaceRoot?: string | null;
  }): PreviewSignal {
    this.previewSeq += 1;
    const resolvedWs =
      options?.workspaceRoot !== undefined && options.workspaceRoot !== null
        ? this.resolveWorkspaceRoot(options.workspaceRoot)
        : this.resolveWorkspaceRoot();
    const signal: PreviewSignal = {
      seq: this.previewSeq,
      deckRelPath:
        typeof options?.deckRelPath === "string" && options.deckRelPath.trim() !== ""
          ? options.deckRelPath.trim()
          : null,
      tab: options?.tab ?? "auto",
      workspaceRoot: resolvedWs,
      emittedAt: new Date().toISOString(),
    };
    this.latestPreviewSignal = signal;
    for (const wake of Array.from(this.previewWaiters)) {
      wake();
    }
    return signal;
  }

  async waitForPreviewSignal(
    request: WaitPreviewSignalRequest,
    abortSignal?: AbortSignal,
  ): Promise<WaitPreviewSignalResult> {
    const afterSeq = Number.isFinite(request.afterSeq) ? request.afterSeq : 0;
    // Initial client sync: afterSeq < 0 returns current sequence head immediately without replaying stale signals.
    if (afterSeq < 0) {
      return {
        changed: false,
        seq: this.previewSeq,
        signal: null,
      };
    }
    if (this.previewSeq > afterSeq && this.latestPreviewSignal !== null) {
      return {
        changed: true,
        seq: this.previewSeq,
        signal: this.latestPreviewSignal,
      };
    }
    const timeoutMs = Math.min(Math.max(request.timeoutMs ?? 20_000, 100), 25_000);
    return new Promise<WaitPreviewSignalResult>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.previewWaiters.delete(finish);
        abortSignal?.removeEventListener("abort", finish);
        const changed = this.previewSeq > afterSeq && this.latestPreviewSignal !== null;
        resolve({
          changed,
          seq: this.previewSeq,
          signal: changed ? this.latestPreviewSignal : null,
        });
      };
      const timer = setTimeout(finish, timeoutMs);
      this.previewWaiters.add(finish);
      if (abortSignal?.aborted) {
        finish();
      } else {
        abortSignal?.addEventListener("abort", finish, { once: true });
      }
    });
  }

  resolveWorkspaceRoot(requested?: string): string | null {
    const candidate = requested?.trim();
    if (candidate !== undefined && candidate !== "") {
      return assertAbsoluteWorkspace(candidate);
    }
    const configured = this.defaultWorkspaceRoot?.trim();
    if (configured !== undefined && configured !== "") {
      return assertAbsoluteWorkspace(configured);
    }
    const wd = this.hostCtx.get("workingDirectory") as { defaultDirectory?: string } | undefined;
    if (typeof wd?.defaultDirectory === "string" && wd.defaultDirectory.trim() !== "") {
      return assertAbsoluteWorkspace(wd.defaultDirectory);
    }
    const cwd = process.cwd();
    return existsSync(cwd) ? assertAbsoluteWorkspace(cwd) : null;
  }

  async getBrandAssets(
    _request: BrandAssetsRequest = {},
    _signal?: AbortSignal,
  ): Promise<BrandAssetsResult> {
    return loadBrandAssets(this.assets.brandDir);
  }

  async scanDecks(
    request: ScanDecksRequest = {},
    _signal?: AbortSignal,
  ): Promise<ScanDecksResult> {
    const workspaceRoot = this.resolveWorkspaceRoot(request.workspaceRoot);
    if (workspaceRoot === null) {
      return { workspaceRoot: null, decks: [] };
    }
    const decks = await scanWorkspaceDecks(workspaceRoot);
    return { workspaceRoot, decks };
  }

  async ensureFreshDeckIndex(
    workspaceRoot: string,
    deckRelPath: string,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      const root = assertAbsoluteWorkspace(workspaceRoot);
      const realRoot = await realpath(root);
      const normalizedDeckRel = deckRelPath.trim() === "" ? "." : deckRelPath.trim();
      const deckAbs =
        normalizedDeckRel === "."
          ? realRoot
          : await resolveConfinedWorkspacePath(realRoot, normalizedDeckRel);
      const htmlRel =
        normalizedDeckRel === "."
          ? "web/index.html"
          : `${normalizedDeckRel.replace(/\/+$/, "")}/web/index.html`;
      const htmlAbs = await resolveConfinedWorkspacePath(realRoot, htmlRel);
      await maybeRebuildIndexFromSlides({
        pythonBin: () => resolvePythonBinFast(this.assets, signal),
        scriptsDir: this.assets.scriptsDir,
        deckAbs,
        htmlAbs,
        workspaceRoot: realRoot,
        signal,
      });
    } catch {
      // Best-effort refresh before preview/export; fall back to existing web/index.html on error
    }
  }

  async getDeckHtmlPreview(
    request: DeckHtmlPreviewRequest,
    signal?: AbortSignal,
  ): Promise<DeckHtmlPreviewResult> {
    const workspaceRoot = this.resolveWorkspaceRoot(request.workspaceRoot);
    if (workspaceRoot === null) {
      return {
        found: false,
        deckRelPath: request.deckRelPath,
        htmlRelPath: "",
        slideCount: 0,
        html: "",
        error: "No workspaceRoot available",
      };
    }
    await this.ensureFreshDeckIndex(workspaceRoot, request.deckRelPath, signal);
    return readDeckHtmlPreview(workspaceRoot, request.deckRelPath, {
      assets: this.assets,
      signal,
    });
  }

  async getStandaloneDeckHtml(
    request: DeckHtmlPreviewRequest,
    signal?: AbortSignal,
  ): Promise<DeckHtmlPreviewResult> {
    const workspaceRoot = this.resolveWorkspaceRoot(request.workspaceRoot);
    if (workspaceRoot === null) {
      return {
        found: false,
        deckRelPath: request.deckRelPath,
        htmlRelPath: "",
        slideCount: 0,
        html: "",
        error: "No workspaceRoot available",
      };
    }
    await this.ensureFreshDeckIndex(workspaceRoot, request.deckRelPath, signal);
    return readStandaloneDeckHtml(workspaceRoot, request.deckRelPath, {
      assets: this.assets,
      signal,
    });
  }

  async getWorkspaceImageDataUrl(
    request: WorkspaceImageRequest,
    signal?: AbortSignal,
  ): Promise<WorkspaceImageResult> {
    const workspaceRoot = this.resolveWorkspaceRoot(request.workspaceRoot);
    if (workspaceRoot === null) {
      return {
        found: false,
        relPath: request.relPath,
        mime: "",
        dataUrl: "",
        error: "No workspaceRoot available",
      };
    }
    return readWorkspaceImageDataUrl(workspaceRoot, request.relPath, {
      maxWidth: request.maxWidth,
      quality: request.quality,
      assets: this.assets,
      signal,
    });
  }

  async compileDeckPptx(
    request: CompileDeckPptxRequest,
    signal?: AbortSignal,
  ): Promise<CompileDeckPptxResult> {
    const workspaceRoot = this.resolveWorkspaceRoot(request.workspaceRoot);
    if (workspaceRoot === null) {
      throw new Error("No workspaceRoot available for compiling PPTX.");
    }
    return compileDeckToPptx({
      assets: this.assets,
      workspaceRoot,
      deckRelPath: request.deckRelPath,
      outRelPath: request.outRelPath,
      signal,
    });
  }

  async runDoctor(
    _request: DoctorRequest = {},
    signal?: AbortSignal,
  ): Promise<DoctorReport> {
    return runEnvironmentDoctor({
      assets: this.assets,
      ctx: this.hostCtx,
      signal,
    });
  }
}
