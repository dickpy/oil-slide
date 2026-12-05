import React, { useEffect, useRef, useState } from "react";
import type { UiLocale } from "./i18n.ts";
import type { OilSlideClientFace } from "./rpc.ts";
import { buildImageCacheKey, getCachedImageDataUrl, setCachedImageDataUrl } from "./imageCache.ts";

export interface ReviewProps {
  face: OilSlideClientFace;
  workspaceRoot?: string;
  locale: UiLocale;
}

export interface ReviewAsset {
  path: string;
  stamp: number;
}

export function useReviewImage(face: OilSlideClientFace, workspaceRoot: string | undefined, asset: ReviewAsset | undefined, thumb = false) {
  const path = asset?.path;
  const key = asset ? buildImageCacheKey(workspaceRoot, asset.path, asset.stamp, thumb ? "thumb" : "full") : undefined;
  const ref = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState({ key: "", src: "" });
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!path || !key) return;
    let active = true;
    const load = async () => {
      try {
        let src = getCachedImageDataUrl(key);
        if (!src) {
          const result = await face.getWorkspaceImageDataUrl(path, workspaceRoot, { maxWidth: thumb ? 360 : 2048, quality: thumb ? 80 : 94 });
          if (!result.found) throw new Error(result.error);
          src = result.dataUrl;
          setCachedImageDataUrl(key, src);
        }
        if (active) setImage({ key, src });
      } catch { if (active) setFailed(key); }
    };
    let observer: IntersectionObserver | undefined;
    if (thumb && ref.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); void load(); }
      }, { rootMargin: "120px" });
      observer.observe(ref.current);
    } else void load();
    return () => { active = false; observer?.disconnect(); };
  }, [face, workspaceRoot, key, path, thumb]);
  return { ref, src: image.key === key ? image.src : undefined, failed: failed === key };
}

export function ReviewImage({ face, workspaceRoot, path, stamp, thumb = false, label }: Omit<ReviewProps, "locale"> & ReviewAsset & {
  thumb?: boolean;
  label: string;
}) {
  const image = useReviewImage(face, workspaceRoot, { path, stamp }, thumb);
  return <span className="os-review-image" ref={image.ref}>
    {image.src ? <img src={image.src} alt={label} /> : image.failed ? label : <span className="os-spinner" />}
  </span>;
}

export function FeedbackForm({ locale, onSend, onCancel, children }: {
  locale: UiLocale; onSend: (text: string) => Promise<boolean>; onCancel: () => void; children?: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const zh = locale === "zh";
  return <form className="os-feedback" onSubmit={async event => {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    try { if (await onSend(text.trim())) onCancel(); }
    finally { setBusy(false); }
  }}>
    {children}
    <textarea autoFocus aria-label={zh ? "修改意见" : "Revision notes"} placeholder={zh ? "想保留什么，想改哪里？" : "What should change or stay the same?"}
      rows={3} maxLength={4000} value={text} onChange={e => setText(e.target.value)} />
    <div className="os-workflow-actions"><button type="button" className="os-btn-surface os-btn-sm" onClick={onCancel}>{zh ? "取消" : "Cancel"}</button>
      <button disabled={busy || !text.trim()} className="os-btn-primary os-btn-sm">{zh ? "提交修改" : "Send changes"}</button></div>
  </form>;
}
