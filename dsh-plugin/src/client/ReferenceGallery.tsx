import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DeckSlideInfo, DeckSummary } from "../shared/types.ts";
import { tUi, type UiLocale } from "./i18n.ts";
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
  locale: UiLocale;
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
 * Reference drafts, exploration pool, and Studio-matched Lightbox with clickable pager.
 */
export function ReferenceGallery({
  face,
  locale,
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
  const exploreSlides = deck.exploreSlides ?? [];
  const overview = deck.overview;

  useEffect(() => {
    if (
      fullscreenTrigger > 0 &&
      (slides.length > 0 || exploreSlides.length > 0 || overview !== null)
    ) {
      setLightboxIdx((cur) => (cur === null ? 0 : cur));
    }
  }, [fullscreenTrigger, slides.length, exploreSlides.length, overview]);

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
      ...exploreSlides,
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
  }, [face, slides, exploreSlides, overview, workspaceRoot]);

  const lightboxItems = useMemo<LightboxItem[]>(() => {
    const mainItems = slides.map((slide, idx) => ({
      relPath: slide.relPath,
      label: tUi(locale, "slideLabel", { page: slide.slideNumber ?? idx + 1 }),
    }));
    const expItems = exploreSlides.map((slide, idx) => ({
      relPath: slide.relPath,
      label: tUi(locale, "exploreLightboxLabel", { idx: idx + 1, name: slide.name }),
    }));
    const items = [...mainItems, ...expItems];
    if (overview !== null) {
      items.push({ relPath: overview.relPath, label: tUi(locale, "overviewLabel") });
    }
    return items;
  }, [slides, exploreSlides, overview, locale]);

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
    const ok = await copyToClipboard(tUi(locale, "copySnippet", { page: pageNum }));
    if (ok) {
      setCopiedIdx(idx);
      onToast(tUi(locale, "toastCopiedRef", { page: pageNum }));
      window.setTimeout(() => {
        setCopiedIdx((cur) => (cur === idx ? null : cur));
      }, 1600);
    }
  };

  if (slides.length === 0 && exploreSlides.length === 0 && overview === null) {
    return (
      <div className="os-gallery-empty" data-testid="oil-slide-gallery-view">
        <p className="os-gallery-empty-title">{tUi(locale, "galleryEmptyTitle")}</p>
        <p className="os-gallery-empty-desc">{tUi(locale, "galleryEmptyDesc")}</p>
      </div>
    );
  }

  const overviewLightboxIdx = slides.length + exploreSlides.length;

  return (
    <div className="os-gallery-scroll" data-testid="oil-slide-gallery-view">
      <div className="os-gallery-inner">
        {(slides.length > 0 || overview !== null) && (
          <div className="os-gallery-meta">
            <span className="os-gallery-count">
              {slides.length > 0 ? tUi(locale, "deckCount", { count: slides.length }) : ""}
            </span>
            {overview !== null && (
              <button
                type="button"
                className="os-btn-ghost os-btn-sm os-pill-well"
                data-testid="ref-overview-btn"
                onClick={() => setLightboxIdx(overviewLightboxIdx)}
              >
                <GridIcon size={12} />
                <span>{tUi(locale, "overviewLabel")}</span>
              </button>
            )}
          </div>
        )}

        {slides.length > 0 && (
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
                      <img
                        src={src}
                        alt={tUi(locale, "slideAlt", { page: pageNum })}
                        draggable={false}
                      />
                    ) : (
                      <span className="os-spinner" />
                    )}
                  </div>

                  <div className="os-ref-footer">
                    <span className="os-ref-label">
                      {tUi(locale, "slideLabel", { page: pageNum })}
                    </span>
                    <div
                      className="os-ref-actions"
                      data-pinned={isCopied ? "true" : "false"}
                    >
                      <button
                        type="button"
                        className="os-ref-btn"
                        data-testid={`ref-redraw-btn-${idx}`}
                        onClick={() => onRequestRedraw(slide, pageNum)}
                      >
                        <PencilIcon size={12} />
                        <span>{tUi(locale, "editSlide")}</span>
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
                            <CheckIcon size={12} className="os-icon-brand" />
                            <span>{tUi(locale, "copied")}</span>
                          </>
                        ) : (
                          <>
                            <CopyIcon size={12} />
                            <span>{tUi(locale, "copy")}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Project Exploration Pool — matched 1:1 with Studio ReferenceGallery */}
        {exploreSlides.length > 0 && (
          <div className={slides.length > 0 ? "os-explore-section os-explore-divider" : "os-explore-section"}>
            <div className="os-explore-head">
              <span className="os-explore-title">
                {tUi(locale, "explorePoolTitle", { count: exploreSlides.length })}
              </span>
            </div>
            <div className="os-explore-grid">
              {exploreSlides.map((item, eIdx) => {
                const lbIdx = slides.length + eIdx;
                const src = imageMap[item.relPath];
                return (
                  <div key={item.relPath} className="os-ref-card">
                    <button
                      type="button"
                      className="os-ref-media os-ref-media-btn"
                      onClick={() => setLightboxIdx(lbIdx)}
                    >
                      {src !== undefined ? (
                        <img src={src} alt={item.name} draggable={false} />
                      ) : (
                        <span className="os-spinner" />
                      )}
                    </button>
                    <div className="os-ref-footer">
                      <span className="os-explore-name">{item.name}</span>
                      <span className="os-explore-opt">
                        {tUi(locale, "exploreOption", { idx: eIdx + 1 })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Studio-matched Dark Frosted Lightbox with Clickable Numbered Pager */}
      {activeLightbox !== null && lightboxIdx !== null && (
        <div
          className="os-lightbox-backdrop"
          data-testid="ref-lightbox"
          onClick={() => setLightboxIdx(null)}
        >
          {lightboxItems.length > 1 && (
            <button
              type="button"
              className="os-lightbox-nav"
              data-dir="prev"
              aria-label={tUi(locale, "prevImage")}
              onClick={(e) => {
                e.stopPropagation();
                stepLightbox(-1);
              }}
            >
              <ChevronLeftIcon size={18} />
            </button>
          )}

          <div className="os-lightbox-stage" onClick={(e) => e.stopPropagation()}>
            <div className="os-lightbox-frame">
              {imageMap[activeLightbox.relPath] !== undefined ? (
                <img
                  src={imageMap[activeLightbox.relPath]}
                  alt={activeLightbox.label}
                  className="os-lightbox-img"
                />
              ) : (
                <span className="os-spinner" style={{ color: "#ffffff" }} />
              )}
            </div>

            <div className="os-lightbox-bar">
              <div className="os-lightbox-info">
                <span className="os-lightbox-label">{activeLightbox.label}</span>
                {lightboxItems.length > 1 && (
                  <span className="os-lightbox-counter">
                    {lightboxIdx + 1} / {lightboxItems.length}
                  </span>
                )}
              </div>

              {lightboxItems.length > 1 && (
                <div className="os-lightbox-pager">
                  {lightboxItems.map((item, idx) => {
                    const active = idx === lightboxIdx;
                    return (
                      <button
                        key={item.relPath}
                        type="button"
                        className="os-lightbox-page-btn"
                        data-active={active ? "true" : "false"}
                        onClick={() => setLightboxIdx(idx)}
                      >
                        {String(idx + 1).padStart(2, "0")}
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                className="os-lightbox-close-pill"
                aria-label={tUi(locale, "closeLightbox")}
                onClick={() => setLightboxIdx(null)}
              >
                <CloseIcon size={13} />
                <span>{tUi(locale, "close")}</span>
              </button>
            </div>
          </div>

          {lightboxItems.length > 1 && (
            <button
              type="button"
              className="os-lightbox-nav"
              data-dir="next"
              aria-label={tUi(locale, "nextImage")}
              onClick={(e) => {
                e.stopPropagation();
                stepLightbox(1);
              }}
            >
              <ChevronRightIcon size={18} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
