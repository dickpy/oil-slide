import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DeckSlideInfo, DeckSummary } from "../shared/types.ts";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  GridIcon,
  PencilIcon,
} from "./icons.tsx";
import { copyToClipboard, type OilSlideClientFace } from "./rpc.ts";

interface ReferenceGalleryProps {
  face: OilSlideClientFace;
  deck: DeckSummary;
  workspaceRoot: string | undefined;
  fullscreenTrigger?: number;
  onRequestRedraw: (slide: DeckSlideInfo, pageNum: number) => void;
  onToast: (message: string) => void;
}

interface LightboxItem {
  relPath: string;
  label: string;
}

/**
 * Reference drafts and their overview image.
 */
export function ReferenceGallery({
  face,
  deck,
  workspaceRoot,
  fullscreenTrigger = 0,
  onRequestRedraw,
  onToast,
}: ReferenceGalleryProps) {
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const fetchedRef = useRef<Set<string>>(new Set());

  const slides = deck.slides;
  const overview = deck.overview;

  useEffect(() => {
    if (fullscreenTrigger > 0 && (slides.length > 0 || overview !== null)) {
      setLightboxIdx((cur) => (cur === null ? 0 : cur));
    }
  }, [fullscreenTrigger, slides.length, overview]);

  useEffect(() => {
    setLightboxIdx(null);
    setCopiedIdx(null);
    setImageMap({});
    fetchedRef.current.clear();
  }, [deck.id, workspaceRoot]);

  useEffect(() => {
    let cancelled = false;
    const allItems: DeckSlideInfo[] = [
      ...slides,
      ...(overview !== null ? [overview] : []),
    ];
    const toFetch = allItems.filter(
      (item) => !fetchedRef.current.has(`${workspaceRoot ?? ""}:${item.relPath}:${item.mtimeMs}`),
    );
    if (toFetch.length === 0) return;

    async function loadImages() {
      await Promise.allSettled(
        toFetch.map(async (item) => {
          if (cancelled) return;
          const key = `${workspaceRoot ?? ""}:${item.relPath}:${item.mtimeMs}`;
          try {
            const res = await face.getWorkspaceImageDataUrl(item.relPath, workspaceRoot);
            if (!cancelled && res.found && res.dataUrl !== "") {
              fetchedRef.current.add(key);
              setImageMap((prev) => ({ ...prev, [item.relPath]: res.dataUrl }));
            }
          } catch {
            // Leave unfetched so retry/remount can load it.
          }
        }),
      );
    }

    void loadImages();
    return () => {
      cancelled = true;
    };
  }, [face, slides, overview, workspaceRoot]);

  const lightboxItems = useMemo<LightboxItem[]>(() => {
    const items = slides.map((slide, idx) => ({
      relPath: slide.relPath,
      label: `第 ${slide.slideNumber ?? idx + 1} 页`,
    }));
    if (overview !== null) {
      items.push({ relPath: overview.relPath, label: "2×2 总览" });
    }
    return items;
  }, [slides, overview]);

  const activeLightbox =
    lightboxIdx !== null && lightboxIdx >= 0 && lightboxIdx < lightboxItems.length
      ? lightboxItems[lightboxIdx] ?? null
      : null;

  const stepLightbox = useCallback(
    (delta: number) => {
      setLightboxIdx((cur) => {
        if (cur === null || lightboxItems.length === 0) return cur;
        return (cur + delta + lightboxItems.length) % lightboxItems.length;
      });
    },
    [lightboxItems.length],
  );

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setLightboxIdx(null);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepLightbox(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepLightbox(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIdx, stepLightbox]);

  const handleCopySlide = async (idx: number, pageNum: number) => {
    const ok = await copyToClipboard(`第 ${pageNum} 页 · 设计稿引用`);
    if (ok) {
      setCopiedIdx(idx);
      onToast(`已复制第 ${pageNum} 页引用`);
      window.setTimeout(() => {
        setCopiedIdx((cur) => (cur === idx ? null : cur));
      }, 1600);
    }
  };

  if (slides.length === 0 && overview === null) {
    return (
      <div className="os-stage-loading" data-testid="oil-slide-gallery-view">
        <span>暂无设计稿图片</span>
      </div>
    );
  }

  return (
    <div className="os-gallery-scroll" data-testid="oil-slide-gallery-view">
      <div className="os-gallery-inner">
        <div className="os-gallery-meta">
          <span className="os-gallery-count">共 {slides.length} 页设计稿</span>
          {overview !== null && (
            <button
              type="button"
              className="os-ref-btn"
              data-testid="ref-overview-btn"
              onClick={() => setLightboxIdx(slides.length)}
            >
              <GridIcon size={12} />
              <span>2×2 总览</span>
            </button>
          )}
        </div>

        <div className="os-gallery-grid">
          {slides.map((slide, idx) => {
            const pageNum = slide.slideNumber ?? idx + 1;
            const src = imageMap[slide.relPath];
            const isCopied = copiedIdx === idx;

            return (
              <div
                key={slide.relPath}
                className="os-ref-card"
                data-testid={`ref-slide-card-${idx}`}
              >
                <div
                  className="os-ref-media"
                  onClick={() => setLightboxIdx(idx)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setLightboxIdx(idx);
                    }
                  }}
                >
                  {src !== undefined ? (
                    <img src={src} alt={`第 ${pageNum} 页设计稿`} draggable={false} />
                  ) : (
                    <span className="os-spinner" />
                  )}
                </div>

                <div className="os-ref-footer">
                  <span className="os-ref-label">第 {pageNum} 页</span>
                  <div className="os-ref-actions">
                    <button
                      type="button"
                      className="os-ref-btn"
                      data-testid={`ref-redraw-btn-${idx}`}
                      onClick={() => onRequestRedraw(slide, pageNum)}
                    >
                      <PencilIcon size={11} />
                      <span>修改此页</span>
                    </button>
                    <button
                      type="button"
                      className="os-ref-btn"
                      data-copied={isCopied ? "true" : "false"}
                      data-testid={`ref-copy-btn-${idx}`}
                      onClick={() => void handleCopySlide(idx, pageNum)}
                    >
                      {isCopied ? (
                        <>
                          <CheckIcon size={11} />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <CopyIcon size={11} />
                          <span>复制</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Clean Dark Frosted Lightbox */}
      {activeLightbox !== null && lightboxIdx !== null && (
        <div
          className="os-lightbox-backdrop"
          data-testid="ref-lightbox"
          onClick={() => setLightboxIdx(null)}
        >
          <button
            type="button"
            className="os-lightbox-close"
            aria-label="关闭大图"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxIdx(null);
            }}
          >
            <CloseIcon size={16} />
          </button>

          {lightboxItems.length > 1 && (
            <>
              <button
                type="button"
                className="os-lightbox-nav"
                data-dir="prev"
                aria-label="上一张"
                onClick={(e) => {
                  e.stopPropagation();
                  stepLightbox(-1);
                }}
              >
                <ChevronLeftIcon size={18} />
              </button>
              <button
                type="button"
                className="os-lightbox-nav"
                data-dir="next"
                aria-label="下一张"
                onClick={(e) => {
                  e.stopPropagation();
                  stepLightbox(1);
                }}
              >
                <ChevronRightIcon size={18} />
              </button>
            </>
          )}

          {imageMap[activeLightbox.relPath] !== undefined ? (
            <img
              src={imageMap[activeLightbox.relPath]}
              alt={activeLightbox.label}
              className="os-lightbox-img"
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="os-spinner" style={{ color: "#ffffff" }} />
          )}

          <div className="os-lightbox-pill" onClick={(e) => e.stopPropagation()}>
            {activeLightbox.label} · {lightboxIdx + 1} / {lightboxItems.length}
          </div>
        </div>
      )}
    </div>
  );
}
