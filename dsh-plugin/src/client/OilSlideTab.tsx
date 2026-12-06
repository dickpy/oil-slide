import type { ReviewOperation } from "../shared/review.ts";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  BrandAssetsResult,
  DeckSlideInfo,
  DeckSummary,
  PreviewSignal,
} from "../shared/types.ts";
import type { StudioDeck } from "./StudioFrame.tsx";
import { CanvasPreview } from "./CanvasPreview.tsx";
import { MaterialLibrary } from "./MaterialLibrary.tsx";
import { DeckWorkflow } from "./DeckWorkflow.tsx";
import { ImageChannelSettings } from "./ImageChannelSettings.tsx";
import { EmptyEasel } from "./EmptyEasel.tsx";
import { tUi, type UiLocale } from "./i18n.ts";
import {
  ChevronDownIcon,
  CodeIcon,
  ColumnsIcon,
  DownloadIcon,
  FileOutputIcon,
  ImageIcon,
  MaximizeIcon,
  RefreshIcon,
} from "./icons.tsx";
import { ReferenceGallery } from "./ReferenceGallery.tsx";
import { buildSessionFileAddress, type OilSlideClientFace } from "./rpc.ts";

type PreviewTab = "canvas" | "reference";

export interface OilSlideTabProps {
  face: OilSlideClientFace;
  locale: UiLocale;
  remoteReadyTick: number;
  previewSignal?: PreviewSignal | null;
  sessionId?: string;
  workspaceRoot?: string;
  onBindRefresh?: (fn: () => void) => (() => void) | void;
  onOpenResource?: (address: string) => void;
}

function sanitizeFilenameBase(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned !== "" ? cleaned : "oil-slide-deck";
}

function triggerHtmlDownload(filename: string, html: string): void {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Oil Slide workspace in the Harness sidebar — aligned with Studio WorkspaceView.
 */
export function OilSlideTab({
  face,
  locale,
  remoteReadyTick,
  previewSignal,
  sessionId,
  workspaceRoot,
  onBindRefresh,
  onOpenResource,
}: OilSlideTabProps) {
  const [legacyId, setLegacyId] = useState("");
  const [materialsOpen,setMaterialsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resolvedWorkspace, setResolvedWorkspace] = useState<string | null>(null);
  const [brand, setBrand] = useState<BrandAssetsResult>({
    markDataUrl: "",
    emptyDeckCobaltDataUrl: "",
  });
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<PreviewTab>("canvas");
  const [mountedTabs, setMountedTabs] = useState<{ canvas: boolean; reference: boolean }>({
    canvas: false,
    reference: false,
  });
  const [canvasSlideCount, setCanvasSlideCount] = useState<number>(0);
  const [deckMenuOpen, setDeckMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [compareDraft, setCompareDraft] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [refFullscreenTrigger, setRefFullscreenTrigger] = useState(0);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Close deck popover on outside click or Escape
  useEffect(() => {
    if (!deckMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setDeckMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDeckMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [deckMenuOpen]);

  // Load brand assets once when RPC becomes ready
  const brandLoadedRef = useRef(false);
  useEffect(() => {
    if (!face.isReady() || brandLoadedRef.current) return;
    let cancelled = false;
    void face
      .getBrandAssets()
      .then((res) => {
        if (!cancelled && (res.markDataUrl !== "" || res.emptyDeckCobaltDataUrl !== "")) {
          brandLoadedRef.current = true;
          setBrand(res);
        }
      })
      .catch(() => {
        // Non-fatal: SVG mark and CSS backdrop fall back cleanly.
      });
    return () => {
      cancelled = true;
    };
  }, [face, remoteReadyTick]);

  const scanReqIdRef = useRef(0);
  const refreshDecks = useCallback(
    async (bumpCanvas = false): Promise<DeckSummary[] | null> => {
      if (!face.isReady()) return null;
      const reqId = ++scanReqIdRef.current;
      setLoading(true);
      try {
        const scanned = await face.scanDecks(workspaceRoot);
        if (reqId !== scanReqIdRef.current) return null;
        setResolvedWorkspace(scanned.workspaceRoot);
        setDecks(scanned.decks);
        if (bumpCanvas) {
          setRefreshNonce((n) => n + 1);
        }
        return scanned.decks;
      } catch (error) {
        if (reqId !== scanReqIdRef.current) return null;
        showToast(error instanceof Error ? error.message : tUi(locale, "toastRefreshFail"));
        return null;
      } finally {
        if (reqId === scanReqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [face, workspaceRoot, showToast, locale],
  );

  useEffect(() => {
    void refreshDecks(false);
  }, [refreshDecks, remoteReadyTick]);

  // React to Host oil_slide_open_preview / compile_pptx notifications
  const lastHandledSignalSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!previewSignal || previewSignal.seq <= lastHandledSignalSeqRef.current) return;
    const normalizeWs = (p: string | null | undefined) =>
      p ? p.replace(/\\/g, "/").replace(/\/+$/, "") : null;
    const signalWs = normalizeWs(previewSignal.workspaceRoot);
    const localWs = normalizeWs(workspaceRoot ?? resolvedWorkspace);
    if (signalWs !== null && localWs !== null && signalWs !== localWs) {
      return;
    }
    lastHandledSignalSeqRef.current = previewSignal.seq;
    void (async () => {
      const freshDecks = await refreshDecks(true);
      if (previewSignal.tab === "canvas" || previewSignal.tab === "reference") {
        setActiveTab(previewSignal.tab);
      }
      if (previewSignal.deckRelPath && freshDecks !== null) {
        const targetRel = previewSignal.deckRelPath.replace(/\\/g, "/").replace(/^\.\/+/, "");
        const matched = freshDecks.find(
          (d) =>
            d.relPath === targetRel ||
            d.relPath.endsWith(`/${targetRel}`) ||
            d.name === targetRel,
        );
        if (matched) {
          setSelectedDeckId(matched.id);
        }
      }
    })();
  }, [previewSignal, refreshDecks, workspaceRoot, resolvedWorkspace]);

  useEffect(() => {
    if (onBindRefresh === undefined) return;
    const dispose = onBindRefresh(() => {
      void refreshDecks(true);
    });
    return typeof dispose === "function" ? dispose : undefined;
  }, [onBindRefresh, refreshDecks]);

  const activeDeck = useMemo(() => {
    if (decks.length === 0) return null;
    return decks.find((d) => d.id === selectedDeckId) ?? decks[0] ?? null;
  }, [decks, selectedDeckId]);

  const activePath = activeDeck?.relPath;
  const reviewAction = useCallback(async (operation: ReviewOperation) => {
    if (!activePath && operation.kind !== "brands" && operation.kind !== "save-brand") throw new Error("No active deck");
    const result = await face.reviewDeck({ workspaceRoot, deckRelPath: activePath || ".", operation });
    if (["outline", "resolve", "save-native", "render-native"].includes(operation.kind)) await refreshDecks(false);
    return result;
  }, [activePath, face, workspaceRoot, refreshDecks]);

  // Reset cached slide count when deck changes
  useEffect(() => {
    setCanvasSlideCount(0);
  }, [activeDeck?.id]);

  const stagedSlides = legacyId !== activeDeck?.id && !!activeDeck?.workflow && activeDeck.slides.length > 0 &&
    ["production", "image_ready", "converting", "editable_ready"].includes(activeDeck.workflow.stage);
  const readyKey = activeDeck?.workflow?.imagePptxRelPath
    ? JSON.stringify([workspaceRoot, activeDeck.id, activeDeck.workflow.deckRevision]) : null;
  useEffect(() => { if (readyKey) setActiveTab("canvas"); }, [readyKey]);

  // Auto-select Canvas when HTML exists, else Reference Gallery
  useEffect(() => {
    if (activeDeck === null) return;
    if (activeDeck.id !== selectedDeckId) {
      setSelectedDeckId(activeDeck.id);
    }
    const slides = activeDeck.slides ?? [];
    const exploreSlides = activeDeck.exploreSlides ?? [];
    const hasHtml = activeDeck.htmlRelPath !== null || stagedSlides;
    const hasRef =
      slides.length > 0 ||
      exploreSlides.length > 0 ||
      activeDeck.overview !== null;
    if (activeTab === "canvas" && !hasHtml && hasRef) {
      setActiveTab("reference");
    } else if (activeTab === "reference" && !hasRef && hasHtml) {
      setActiveTab("canvas");
    }
  }, [activeDeck, selectedDeckId, activeTab, stagedSlides]);

  const activeSlides = activeDeck?.slides ?? [];
  const activeExploreSlides = activeDeck?.exploreSlides ?? [];
  const hasHtml = activeDeck?.htmlRelPath !== null && activeDeck?.htmlRelPath !== undefined;
  const hasCanvas = hasHtml || stagedSlides;
  const hasRef =
    activeDeck !== null &&
    (activeSlides.length > 0 ||
      activeExploreSlides.length > 0 ||
      activeDeck.overview !== null);
  const hasAnyVisual = activeDeck !== null && (hasHtml || hasRef || activeDeck.pptxRelPath !== null);
  const hasDeck = hasAnyVisual || activeDeck?.workflow !== undefined;

  // Lazily mount each view on first visit and keep both mounted across tab switches for 0ms toggling.
  useEffect(() => {
    if (!hasAnyVisual || activeDeck === null) {
      setMountedTabs({ canvas: false, reference: false });
      return;
    }
    const wantCanvas = activeTab === "canvas" && hasHtml;
    const wantRef = !wantCanvas;
    setMountedTabs((prev) => {
      const nextCanvas = (prev.canvas && hasHtml) || wantCanvas;
      const nextRef = prev.reference || wantRef;
      if (prev.canvas === nextCanvas && prev.reference === nextRef) return prev;
      return { canvas: nextCanvas, reference: nextRef };
    });
  }, [hasAnyVisual, activeDeck, activeTab, hasHtml]);

  const openResourceFile = useCallback(
    (relPath: string): boolean => {
      if (onOpenResource === undefined || sessionId === undefined) return false;
      try {
        onOpenResource(buildSessionFileAddress(sessionId, relPath));
        return true;
      } catch {
        return false;
      }
    },
    [onOpenResource, sessionId],
  );

  const handleExportHtml = async () => {
    if (activeDeck === null || !hasHtml || exportingHtml) return;
    setExportingHtml(true);
    try {
      const res = await face.getStandaloneDeckHtml(activeDeck.relPath, workspaceRoot);
      if (!res.found || res.html === "") {
        showToast(res.error ?? tUi(locale, "toastExportHtmlFail"));
        return;
      }
      const filename = `${sanitizeFilenameBase(activeDeck.name)}.html`;
      triggerHtmlDownload(filename, res.html);
      showToast(tUi(locale, "toastExportHtmlDone"));
    } catch (error) {
      showToast(error instanceof Error ? error.message : tUi(locale, "toastExportHtmlFail"));
    } finally {
      setExportingHtml(false);
    }
  };

  const handleExportPptx = async () => {
    if (activeDeck === null || compiling) return;

    // If PPTX exists and is fresh (or no HTML source to recompile), open directly in DSH preview
    if (activeDeck.pptxRelPath !== null && (!activeDeck.pptxStale || !hasHtml)) {
      const opened = openResourceFile(activeDeck.pptxRelPath);
      showToast(
        opened
          ? tUi(locale, "toastOpenedPptx", { path: activeDeck.pptxRelPath })
          : tUi(locale, "toastReadyPptx", { path: activeDeck.pptxRelPath }),
      );
      return;
    }

    if (!hasHtml) return;
    setCompiling(true);
    try {
      const res = await face.compileDeckPptx(activeDeck.relPath, { workspaceRoot });
      if (res.ok) {
        showToast(tUi(locale, "toastExportedPptx", { path: res.pptxRelPath }));
        await refreshDecks(false);
        openResourceFile(res.pptxRelPath);
      } else {
        showToast(res.error ?? tUi(locale, "toastExportPptxFail"));
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : tUi(locale, "toastExportPptxFail"));
    } finally {
      setCompiling(false);
    }
  };

  const handleEditSlidePrompt = async (pageNum: number, slide?: DeckSlideInfo) => {
    const prompt =
      slide !== undefined
        ? tUi(locale, "editPromptWithPath", { page: pageNum, path: slide.relPath })
        : tUi(locale, "editPromptPlain", { page: pageNum });
    const mode = await face.prefillComposer(sessionId, prompt);
    if (mode === "composer") {
      showToast(tUi(locale, "toastEditPrefilled", { page: pageNum }));
    } else if (mode === "clipboard") {
      showToast(tUi(locale, "toastEditCopied", { page: pageNum }));
    }
  };

  const [sentReview, setSentReview] = useState<{ key: string; selected?: number } | null>(null);
  const sendingReview = useRef<string | null>(null);
  const reviewKey = JSON.stringify([workspaceRoot, sessionId, activeDeck?.id, activeDeck?.workflow?.stage,
    activeDeck?.workflow?.reviewId, activeDeck?.workflow?.candidates.map(c => c.sha256)]);
  const reviewBusy = sentReview?.key === reviewKey;
  useEffect(() => {
    if (!reviewBusy && !["outline_review", "drafts", "style_review", "production", "image_ready", "converting", "editable_ready"].includes(activeDeck?.workflow?.stage ?? "")) return;
    const id = window.setInterval(() => { if (!document.hidden) void refreshDecks(false); }, 4500);
    return () => window.clearInterval(id);
  }, [reviewBusy, activeDeck?.workflow?.stage, refreshDecks]);
  const requestWorkflow = async (text: string, styleAction = false, selected?: number): Promise<boolean> => {
    if (!activeDeck?.workflow) return false;
    if (styleAction) {
      if (sendingReview.current === reviewKey || reviewBusy) return false;
      sendingReview.current = reviewKey;
      setSentReview({ key: reviewKey, selected });
    }
    const zh = locale === "zh";
    const suffix = zh ? "工作区项目路径（JSON）：" : "Workspace deck path (JSON): ";
    try {
      const mode = await face.requestWorkflow?.(sessionId, `${text}\n\n${suffix}${JSON.stringify(activeDeck.relPath)}`, styleAction ? {
        reviewId: activeDeck.workflow.reviewId, selected, candidates: activeDeck.workflow.candidates.map(c => c.number),
        legacySingleDeck: decks.length === 1,
      } : activeDeck.workflow.stage === "outline_review" && activeDeck.workflow.outlineQuestionId
        ? { outlineId: activeDeck.workflow.outlineQuestionId } : undefined);
      if (mode === "blocked") {
        if (styleAction) setSentReview(null);
        showToast(zh ? "当前对话正在等待另一项确认，请先处理左侧问题。" : "Resolve the active chat question before continuing.");
        return false;
      }
      if (mode === "answered") {
        showToast(zh ? "已回答当前选择题" : "Answered in this conversation");
        return true;
      }
      showToast(zh
        ? (mode === "requested" ? "已在当前对话请求，请查看对话进度" : mode === "clipboard" ? "已复制请求，未覆盖草稿；请在当前对话粘贴发送" : "请在当前对话里发送确认")
        : (mode === "requested" ? "Requested in this chat. Follow the progress there." : mode === "clipboard" ? "Copied without replacing your draft. Paste and send in this chat." : "Confirm in this chat to continue."));
      if (mode !== "requested" && styleAction) setSentReview(null);
      return mode === "requested";
    } catch {
      showToast(zh ? "未能确认请求状态，请先检查当前对话" : "Request status unknown. Check the active chat.");
      if (styleAction) setSentReview(null);
      return false;
    } finally {
      if (sendingReview.current === reviewKey) sendingReview.current = null;
    }
  };

  const exportPptxLabel = compiling
    ? tUi(locale, "exportingPptx")
    : activeDeck?.pptxRelPath !== null && !activeDeck?.pptxStale
      ? tUi(locale, "openPptx")
      : tUi(locale, "exportPptx");

  const compareLabel = compareDraft
    ? tUi(locale, "exitCompare")
    : tUi(locale, "compareDraft");

  const draftCountBadge =
    activeDeck !== null
      ? !activeDeck.workflow && activeSlides.length > 0
        ? activeSlides.length
        : activeExploreSlides.length > 0
          ? activeExploreSlides.length
          : null
      : null;
  const slideCountBadge = stagedSlides ? activeSlides.length : hasHtml && canvasSlideCount > 0 ? canvasSlideCount : null;

  if (settingsOpen) {
    return <div className="os-workspace" data-testid="oil-slide-root">
      <ImageChannelSettings face={face} locale={locale} onClose={() => setSettingsOpen(false)}
        onSaved={() => showToast(locale === "zh" ? "生图设置已保存" : "Image settings saved")} />
      {toast && <div className="os-toast" role="status">{toast}</div>}
    </div>;
  }

  if (activeDeck?.workflow && legacyId !== activeDeck.id) {
    const t = (zh: string, en: string) => locale === "zh" ? zh : en;
    return <div className="os-workspace os-studio-host" data-testid="oil-slide-root" data-workspace-root={resolvedWorkspace ?? ""}>
      <DeckWorkflow key={JSON.stringify([workspaceRoot,activeDeck.id])} deck={activeDeck as StudioDeck} decks={decks}
        {...{face,workspaceRoot,locale,t}} action={reviewAction} request={requestWorkflow} busy={reviewBusy}
        refresh={()=>{setSentReview(null);void refreshDecks(true);}} chooseDeck={setSelectedDeckId}
        legacy={hasHtml?()=>{setLegacyId(activeDeck.id);setActiveTab("canvas");}:undefined}
        saved={()=>showToast(t("生图设置已保存","Image settings saved"))}
        open={path=>{if (!openResourceFile(path)) showToast(tUi(locale,"toastReadyPptx",{path}));}}/>
      {toast && <div className="os-toast" role="status">{toast}</div>}
    </div>;
  }

  return (
    <div
      className="os-workspace"
      data-testid="oil-slide-root"
      data-workspace-root={resolvedWorkspace ?? ""}
    >
      {materialsOpen && <div className="os4 kit-host"><MaterialLibrary action={reviewAction} t={(zh,en)=>locale==="zh"?zh:en} close={()=>setMaterialsOpen(false)}/></div>}
      <div className="os-channel-tools">
        <button type="button" className="os-btn-surface os-btn-sm" onClick={()=>setMaterialsOpen(true)}>{locale==="zh"?"PPT 素材库":"PPT materials"}</button>
        {activeDeck?.workflow && <button className="os-btn-surface os-btn-sm" onClick={()=>setLegacyId("")}>{locale==="zh"?"返回四步工作区":"Return to workflow"}</button>}
        <button type="button" className="os-btn-surface os-btn-sm" onClick={() => setSettingsOpen(true)}>
          {locale === "zh" ? "生图设置" : "Image settings"}
        </button>
      </div>
      {/* Single 48px Studio Internal Toolbar — ONLY shown once deck visuals exist */}
      {hasDeck && activeDeck !== null && (
        <div className="os-toolbar" data-testid="oil-slide-toolbar">
          <div className="os-segmented" role="tablist" aria-label={tUi(locale, "viewSwitchAria")}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "reference"}
              disabled={!hasRef}
              className="os-seg-btn"
              data-testid="oil-slide-tab-reference"
              data-active={activeTab === "reference" ? "true" : "false"}
              onClick={() => {
                setCompareDraft(false);
                setIsFullscreen(false);
                setActiveTab("reference");
              }}
            >
              <ImageIcon size={14} />
              <span>{tUi(locale, "tabDrafts")}</span>
              {draftCountBadge !== null && (
                <span className="os-seg-badge">{draftCountBadge}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "canvas"}
              disabled={!hasCanvas}
              className="os-seg-btn"
              data-testid="oil-slide-tab-canvas"
              data-active={activeTab === "canvas" ? "true" : "false"}
              onClick={() => setActiveTab("canvas")}
            >
              <CodeIcon size={14} />
              <span>{tUi(locale, "tabSlides")}</span>
              {slideCountBadge !== null && (
                <span className="os-seg-badge">{slideCountBadge}</span>
              )}
            </button>
          </div>

          <div className="os-toolbar-right">
            {/* Multi-deck switcher (only when >1 decks exist) */}
            {decks.length > 1 && (
              <div className="os-deck-picker" ref={pickerRef}>
                <button
                  type="button"
                  className="os-btn-surface os-btn-sm os-tool-btn-max"
                  data-testid="oil-slide-deck-picker"
                  aria-expanded={deckMenuOpen}
                  onClick={() => setDeckMenuOpen((open) => !open)}
                >
                  <span className="os-tool-btn-label">{activeDeck.name}</span>
                  <ChevronDownIcon size={12} />
                </button>
                {deckMenuOpen && (
                  <div className="os-deck-menu" role="menu">
                    {decks.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        role="menuitem"
                        className="os-deck-menu-item"
                        data-selected={d.id === activeDeck.id ? "true" : "false"}
                        onClick={() => {
                          setSelectedDeckId(d.id);
                          setCompareDraft(false);
                          setDeckMenuOpen(false);
                          if (d.htmlRelPath !== null || d.workflow?.imagePptxRelPath) {
                            setActiveTab("canvas");
                          } else {
                            setActiveTab("reference");
                          }
                        }}
                      >
                        <span className="os-deck-menu-name">{d.name}</span>
                        <span className="os-deck-menu-meta">
                          {d.slides.length > 0 ? `${d.slides.length}p` : "HTML"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Compare Draft icon button — ghost inactive, soft cobalt active (matches Studio) */}
            {activeTab === "canvas" && hasHtml && !stagedSlides && activeDeck.slides.length > 0 && (
              <button
                type="button"
                className={compareDraft ? "os-icon-btn os-btn-active" : "os-icon-btn os-btn-ghost"}
                data-testid="oil-slide-compare-draft-btn"
                data-active={compareDraft ? "true" : "false"}
                aria-label={compareLabel}
                title={compareLabel}
                onClick={() => setCompareDraft((prev) => !prev)}
              >
                <ColumnsIcon size={14} />
              </button>
            )}

            {/* Standalone HTML export — Studio secondary surface button */}
            {hasHtml && (
              <button
                type="button"
                className="os-btn-surface os-btn-sm os-export-html-btn"
                data-testid="oil-slide-export-html-btn"
                disabled={exportingHtml}
                aria-label={tUi(locale, "exportHtml")}
                title={tUi(locale, "exportHtml")}
                onClick={() => void handleExportHtml()}
              >
                {exportingHtml ? <span className="os-spinner" /> : <DownloadIcon size={13} />}
                <span className="os-export-html-label">
                  {exportingHtml ? tUi(locale, "exportingHtml") : tUi(locale, "exportHtml")}
                </span>
              </button>
            )}

            {/* Native PPTX export — sole solid cobalt primary CTA in the viewport */}
            {activeDeck.workflow === undefined && (hasHtml || activeDeck.pptxRelPath !== null) && (
              <button
                type="button"
                className="os-btn-primary os-btn-sm"
                data-testid="oil-slide-export-pptx-btn"
                disabled={compiling}
                onClick={() => void handleExportPptx()}
              >
                {compiling ? (
                  <span className="os-spinner" />
                ) : (
                  <FileOutputIcon size={13} />
                )}
                <span>{exportPptxLabel}</span>
              </button>
            )}

            <button
              type="button"
              className="os-icon-btn os-btn-ghost"
              data-testid="oil-slide-fullscreen-btn"
              aria-label={tUi(locale, "fullscreen")}
              title={tUi(locale, "fullscreen")}
              onClick={() => {
                if (activeTab === "canvas" && hasCanvas) {
                  setIsFullscreen(true);
                } else if (hasRef) {
                  setRefFullscreenTrigger((n) => n + 1);
                }
              }}
            >
              <MaximizeIcon size={14} />
            </button>

            <button
              type="button"
              className="os-icon-btn os-btn-ghost"
              aria-label={tUi(locale, "refresh")}
              title={tUi(locale, "refresh")}
              disabled={loading}
              onClick={() => void refreshDecks(true).then(fresh => {
                if (fresh && reviewBusy) setSentReview(null);
              })}
            >
              <RefreshIcon size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Stage — keep visited Canvas & Reference views mounted for instant tab switching */}
      <div className="os-content">
        {!hasAnyVisual || activeDeck === null ? (
          activeDeck?.workflow ? null : <EmptyEasel brand={brand} locale={locale} />
        ) : (
          <>
            {!stagedSlides && (mountedTabs.canvas || (activeTab === "canvas" && hasHtml)) && hasHtml && (
              <div
                className="os-tab-pane"
                style={{ display: activeTab === "canvas" ? "block" : "none" }}
                aria-hidden={activeTab !== "canvas"}
              >
                <CanvasPreview
                  face={face}
                  locale={locale}
                  deck={activeDeck}
                  workspaceRoot={workspaceRoot}
                  refreshNonce={refreshNonce}
                  isActive={activeTab === "canvas"}
                  compareDraft={compareDraft}
                  onCompareDraftChange={setCompareDraft}
                  isFullscreen={isFullscreen}
                  onExitFullscreen={() => setIsFullscreen(false)}
                  onSlideCountChange={setCanvasSlideCount}
                  onEditSlidePrompt={(pageNum) => void handleEditSlidePrompt(pageNum)}
                />
              </div>
            )}
            {(mountedTabs.reference || activeTab === "reference" || !hasCanvas) && (
              <div
                className="os-tab-pane"
                style={{ display: activeTab === "reference" || !hasCanvas ? "block" : "none" }}
                aria-hidden={activeTab === "canvas" && hasCanvas}
              >
                <ReferenceGallery
                  face={face}
                  locale={locale}
                  deck={activeDeck}
                  workspaceRoot={workspaceRoot}
                  isActive={activeTab === "reference" || !hasCanvas}
                  fullscreenTrigger={refFullscreenTrigger}
                  onApproveDesign={(prompt, n) => requestWorkflow(prompt, true, n)}
                  reviewBusy={reviewBusy} selectedDesign={reviewBusy ? sentReview?.selected : undefined}
                  onRequestRedraw={(slide, pageNum) => void handleEditSlidePrompt(pageNum, slide)}
                  onToast={showToast}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Subtle floating pill toast matching Studio */}
      {toast !== null && (
        <div className="os-toast" role="status" data-testid="oil-slide-toast">
          {toast}
        </div>
      )}
    </div>
  );
}
