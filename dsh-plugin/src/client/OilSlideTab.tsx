import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  BrandAssetsResult,
  DeckSlideInfo,
  DeckSummary,
  PreviewSignal,
} from "../shared/types.ts";
import { CanvasPreview } from "./CanvasPreview.tsx";
import { EmptyEasel } from "./EmptyEasel.tsx";
import { ChevronDownIcon, ColumnsIcon, DownloadIcon, MaximizeIcon, RefreshIcon } from "./icons.tsx";
import { ReferenceGallery } from "./ReferenceGallery.tsx";
import { buildSessionFileAddress, type OilSlideClientFace } from "./rpc.ts";

type PreviewTab = "canvas" | "reference";

export interface OilSlideTabProps {
  face: OilSlideClientFace;
  remoteReadyTick: number;
  previewSignal?: PreviewSignal | null;
  sessionId?: string;
  workspaceRoot?: string;
  onBindRefresh?: (fn: () => void) => (() => void) | void;
  onOpenResource?: (address: string) => void;
}

/**
 * Oil Slide workspace in the Harness sidebar.
 * No redundant top title bar, no yellow doctor banner, no style picker clutter.
 */
export function OilSlideTab({
  face,
  remoteReadyTick,
  previewSignal,
  sessionId,
  workspaceRoot,
  onBindRefresh,
  onOpenResource,
}: OilSlideTabProps) {
  const [resolvedWorkspace, setResolvedWorkspace] = useState<string | null>(null);
  const [brand, setBrand] = useState<BrandAssetsResult>({
    markDataUrl: "",
  });
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>("");
  const [activeTab, setActiveTab] = useState<PreviewTab>("canvas");
  const [deckMenuOpen, setDeckMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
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
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Close custom deck popover on outside click
  useEffect(() => {
    if (!deckMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setDeckMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [deckMenuOpen]);

  // Load brand mark once when RPC becomes ready (decoupled from deck scanning to prevent re-fetch loops).
  const brandLoadedRef = useRef(false);
  useEffect(() => {
    if (!face.isReady() || brandLoadedRef.current) return;
    let cancelled = false;
    void face
      .getBrandAssets()
      .then((res) => {
        if (!cancelled && res.markDataUrl !== "") {
          brandLoadedRef.current = true;
          setBrand(res);
        }
      })
      .catch(() => {
        // Non-fatal: fallback SVG mark renders cleanly.
      });
    return () => {
      cancelled = true;
    };
  }, [face, remoteReadyTick]);

  const refreshDecks = useCallback(
    async (bumpCanvas = false): Promise<DeckSummary[] | null> => {
      if (!face.isReady()) return null;
      setLoading(true);
      try {
        const scanned = await face.scanDecks(workspaceRoot);
        setResolvedWorkspace(scanned.workspaceRoot);
        setDecks(scanned.decks);
        if (bumpCanvas) {
          setRefreshNonce((n) => n + 1);
        }
        return scanned.decks;
      } catch (error) {
        showToast(error instanceof Error ? error.message : "刷新画稿失败");
        return null;
      } finally {
        setLoading(false);
      }
    },
    [face, workspaceRoot, showToast],
  );

  useEffect(() => {
    void refreshDecks(false);
  }, [refreshDecks, remoteReadyTick]);

  // React to Host oil_slide_open_preview / compile_pptx notifications: refresh decks, select deck & switch tab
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

  // Auto-select Canvas when HTML exists, else Reference Gallery
  useEffect(() => {
    if (activeDeck === null) return;
    if (activeDeck.id !== selectedDeckId) {
      setSelectedDeckId(activeDeck.id);
    }
    const hasHtml = activeDeck.htmlRelPath !== null;
    const hasRef = activeDeck.slides.length > 0 || activeDeck.overview !== null;
    if (activeTab === "canvas" && !hasHtml && hasRef) {
      setActiveTab("reference");
    } else if (activeTab === "reference" && !hasRef && hasHtml) {
      setActiveTab("canvas");
    }
  }, [activeDeck, selectedDeckId, activeTab]);

  const hasHtml = activeDeck?.htmlRelPath !== null && activeDeck?.htmlRelPath !== undefined;
  const hasRef =
    activeDeck !== null && (activeDeck.slides.length > 0 || activeDeck.overview !== null);
  const hasAnyVisual = activeDeck !== null && (hasHtml || hasRef || activeDeck.pptxRelPath !== null);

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

  const handleExportPptx = async () => {
    if (activeDeck === null || compiling) return;

    // If PPTX exists and is fresh (or no HTML source to recompile), open directly in DSH preview
    if (activeDeck.pptxRelPath !== null && (!activeDeck.pptxStale || !hasHtml)) {
      const opened = openResourceFile(activeDeck.pptxRelPath);
      showToast(
        opened
          ? `已打开 ${activeDeck.pptxRelPath}`
          : `PPTX 已就绪：${activeDeck.pptxRelPath}`,
      );
      return;
    }

    if (!hasHtml) return;
    setCompiling(true);
    try {
      const res = await face.compileDeckPptx(activeDeck.relPath, { workspaceRoot });
      if (res.ok) {
        showToast(`已导出 ${res.pptxRelPath}`);
        await refreshDecks(false);
        openResourceFile(res.pptxRelPath);
      } else {
        showToast(res.error ?? "导出 PPTX 失败");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "导出 PPTX 失败");
    } finally {
      setCompiling(false);
    }
  };

  const handleEditSlidePrompt = async (pageNum: number, slide?: DeckSlideInfo) => {
    const prompt =
      slide !== undefined
        ? `第 ${pageNum} 页（${slide.relPath}）：`
        : `第 ${pageNum} 页：`;
    const mode = await face.prefillComposer(sessionId, prompt);
    if (mode === "composer") {
      showToast(`已定位到第 ${pageNum} 页，可直接输入修改意见`);
    } else if (mode === "clipboard") {
      showToast(`已复制「第 ${pageNum} 页」修改前缀`);
    }
  };

  const exportLabel = compiling
    ? "导出中…"
    : activeDeck?.pptxRelPath !== null && !activeDeck?.pptxStale
      ? "查看 PPTX"
      : "导出 PPTX";

  return (
    <div
      className="os-workspace"
      data-testid="oil-slide-root"
      data-workspace-root={resolvedWorkspace ?? ""}
    >
      {/* Single 48px Studio Internal Toolbar — ONLY shown once deck visuals exist */}
      {hasAnyVisual && activeDeck !== null && (
        <div className="os-toolbar" data-testid="oil-slide-toolbar">
          <div className="os-segmented" role="tablist" aria-label="视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "canvas"}
              disabled={!hasHtml}
              className="os-seg-btn"
              data-testid="oil-slide-tab-canvas"
              data-active={activeTab === "canvas" ? "true" : "false"}
              onClick={() => setActiveTab("canvas")}
            >
              <span>画布</span>
            </button>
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
                setActiveTab("reference");
              }}
            >
              <span>参考图</span>
              {activeDeck.slides.length > 0 && (
                <span className="os-seg-badge">{activeDeck.slides.length}</span>
              )}
            </button>
          </div>

          <div className="os-toolbar-right">
            {/* Custom sleek deck switcher (only when >1 decks exist) */}
            {decks.length > 1 && (
              <div className="os-deck-picker" ref={pickerRef}>
                <button
                  type="button"
                  className="os-tool-btn os-tool-btn-max"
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
                          if (d.htmlRelPath !== null) {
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

            {activeTab === "canvas" && hasHtml && activeDeck.slides.length > 0 && (
              <button
                type="button"
                className="os-tool-btn"
                data-testid="oil-slide-compare-draft-btn"
                data-active={compareDraft ? "true" : "false"}
                onClick={() => setCompareDraft((prev) => !prev)}
              >
                <ColumnsIcon size={13} />
                <span>{compareDraft ? "退出对比" : "对比设计稿"}</span>
              </button>
            )}

            {(hasHtml || activeDeck.pptxRelPath !== null) && (
              <button
                type="button"
                className="os-tool-btn"
                data-testid="oil-slide-export-pptx-btn"
                disabled={compiling}
                onClick={() => void handleExportPptx()}
              >
                {compiling ? (
                  <span className="os-spinner" />
                ) : (
                  <DownloadIcon size={13} />
                )}
                <span>{exportLabel}</span>
              </button>
            )}

            <button
              type="button"
              className="os-icon-ghost"
              data-testid="oil-slide-fullscreen-btn"
              aria-label="全屏查看"
              title="全屏查看"
              onClick={() => {
                if (activeTab === "canvas" && hasHtml) {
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
              className="os-icon-ghost"
              aria-label="刷新"
              title="刷新画稿"
              disabled={loading}
              onClick={() => void refreshDecks(true)}
            >
              <RefreshIcon size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <div className="os-content">
        {!hasAnyVisual || activeDeck === null ? (
          <EmptyEasel brand={brand} />
        ) : activeTab === "canvas" && hasHtml ? (
          <CanvasPreview
            face={face}
            deck={activeDeck}
            workspaceRoot={workspaceRoot}
            refreshNonce={refreshNonce}
            compareDraft={compareDraft}
            onCompareDraftChange={setCompareDraft}
            isFullscreen={isFullscreen}
            onExitFullscreen={() => setIsFullscreen(false)}
            onEditSlidePrompt={(pageNum) => void handleEditSlidePrompt(pageNum)}
          />
        ) : (
          <ReferenceGallery
            face={face}
            deck={activeDeck}
            workspaceRoot={workspaceRoot}
            fullscreenTrigger={refFullscreenTrigger}
            onRequestRedraw={(slide, pageNum) => void handleEditSlidePrompt(pageNum, slide)}
            onToast={showToast}
          />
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
