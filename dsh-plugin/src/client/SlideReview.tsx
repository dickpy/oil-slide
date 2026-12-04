import React, { useEffect, useRef, useState } from "react";
import type { DeckSlideInfo, DeckSummary } from "../shared/types.ts";
import type { UiLocale } from "./i18n.ts";
import type { OilSlideClientFace } from "./rpc.ts";
import { buildImageCacheKey, getCachedImageDataUrl, setCachedImageDataUrl } from "./imageCache.ts";

interface ReviewProps {
  face: OilSlideClientFace;
  workspaceRoot?: string;
  locale: UiLocale;
}

export function ReviewImage({ face, workspaceRoot, path, stamp, thumb = false, label }: Omit<ReviewProps, "locale"> & {
  path: string; stamp: number; thumb?: boolean; label: string;
}) {
  const key = buildImageCacheKey(workspaceRoot, path, stamp, thumb ? "thumb" : "full");
  const ref = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState({ key: "", src: "" });
  const [failed, setFailed] = useState("");
  useEffect(() => {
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
  return <span className="os-review-image" ref={ref}>
    {image.key === key ? <img src={image.src} alt={label} /> : failed === key ? label : <span className="os-spinner" />}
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

export function SlideReview({ face, workspaceRoot, deck, locale, fullscreen, onExit, onRequest }: ReviewProps & {
  deck: DeckSummary; fullscreen: boolean; onExit: () => void; onRequest: (prompt: string) => Promise<boolean>;
}) {
  const workflow = deck.workflow!;
  const zh = locale === "zh";
  const [native, setNative] = useState(false);
  const [number, setNumber] = useState(1);
  const [editing, setEditing] = useState(false);
  const [restyle, setRestyle] = useState(false);
  const showNative = native && !!workflow.editablePptxRelPath;
  const slides = showNative ? workflow.editableSlides ?? [] : deck.slides;
  const slide = slides.find(s => s.slideNumber === number) ?? slides[0];
  const page = slide?.slideNumber ?? 1;
  const index = slide ? slides.indexOf(slide) : 0;
  const move = (i: number) => { setNumber(slides[i]?.slideNumber ?? 1); setEditing(false); setRestyle(false); };
  const moveRef = useRef(move);
  moveRef.current = move;
  useEffect(() => {
    if (!fullscreen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onExit(); return; }
      if (e.target instanceof HTMLElement && e.target.closest("textarea,input,select")) return;
      if (e.key === "ArrowRight" && index + 1 < slides.length) { e.preventDefault(); moveRef.current(index + 1); }
      if (e.key === "ArrowLeft" && index > 0) { e.preventDefault(); moveRef.current(index - 1); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [fullscreen, index, slides.length, onExit]);
  const editable = ["image_ready", "editable_ready", "converting"].includes(workflow.stage);
  const image = (item: DeckSlideInfo, thumb: boolean) => <ReviewImage face={face} workspaceRoot={workspaceRoot}
    path={item.relPath} stamp={item.mtimeMs} thumb={thumb} label={zh ? `第 ${item.slideNumber} 页` : `Slide ${item.slideNumber}`} />;
  return <section className={"os-slide-review" + (fullscreen ? " os-review-theater" : "")} aria-label={zh ? "成稿预览" : "Slide preview"}>
    <div className="os-review-bar">
      <strong>{zh ? "成稿预览" : "Slide preview"}</strong>
      {workflow.editablePptxRelPath && <select aria-label={zh ? "预览版本" : "Preview version"} value={showNative ? "editable" : "image"}
        onChange={e => { setNative(e.target.value === "editable"); setEditing(false); }}>
        <option value="image">{zh ? "纯图版" : "Image deck"}</option><option value="editable">{zh ? "可编辑版" : "Editable deck"}</option>
      </select>}
      {fullscreen && <button type="button" className="os-btn-surface os-btn-sm" onClick={onExit}>{zh ? "退出全屏" : "Exit fullscreen"}</button>}
    </div>
    {slide ? <>
      <div className="os-review-stage">{image(slide, false)}</div>
      <div className="os-review-nav">
        <button type="button" className="os-btn-surface os-btn-sm" aria-label={zh ? "上一页" : "Previous slide"} disabled={index === 0} onClick={() => move(index - 1)}>‹</button>
        <span>{page} / {workflow.outline.length}</span>
        <button type="button" className="os-btn-surface os-btn-sm" aria-label={zh ? "下一页" : "Next slide"} disabled={index + 1 >= slides.length} onClick={() => move(index + 1)}>›</button>
        {editable && <button type="button" className="os-btn-surface os-btn-sm" onClick={() => setEditing(!editing)}>{zh ? "修改此页" : "Revise slide"}</button>}
      </div>
      {editing && editable && <FeedbackForm key={page} locale={locale} onCancel={() => setEditing(false)} onSend={feedback =>
        onRequest(zh ? `请修改第 ${page} 页。使用 revise-pages --revision ${workflow.deckRevision ?? 1} --number ${page} ${restyle && page === workflow.samplePage ? "--restyle" : ""} --feedback 传入我的原话。只重做待修改页并重新导出纯图 PPTX，等我确认。修改意见：${JSON.stringify(feedback)}` : `Revise slide ${page} of image deck revision ${workflow.deckRevision ?? 1}. Use revise-pages --revision ${workflow.deckRevision ?? 1} --number ${page} ${restyle && page === workflow.samplePage ? "--restyle" : ""} --feedback with the user's exact feedback. Render the pending pages and export the image deck; wait before editable conversion. Feedback: ${JSON.stringify(feedback)}`)}>
        {page === workflow.samplePage && <select aria-label={zh ? "修改范围" : "Revision scope"} value={restyle ? "all" : "page"} onChange={e => setRestyle(e.target.value === "all")}>
          <option value="page">{zh ? "只改这一页" : "This slide only"}</option><option value="all">{zh ? "同步调整整套风格" : "Apply style across the deck"}</option>
        </select>}
      </FeedbackForm>}
      <div className="os-review-strip">{slides.map((item, i) => <button type="button" key={item.relPath} aria-current={item === slide ? "page" : undefined}
        aria-label={zh ? `第 ${item.slideNumber} 页` : `Slide ${item.slideNumber}`} onClick={() => move(i)}>
        {image(item, true)}<span>{item.slideNumber}</span></button>)}</div>
    </> : showNative && <>
      <p>{zh ? "这份可编辑 PPTX 还没有渲染预览。可用 LibreOffice 和 pdftoppm 生成。" : "Render this editable PPTX with LibreOffice and pdftoppm to preview it here."}</p>
      <button type="button" className="os-btn-surface os-btn-sm" onClick={() => void onRequest("Run preview-editable for the current editable PPTX and refresh the canvas.")}>{zh ? "生成可编辑版预览" : "Render editable preview"}</button>
    </>}
  </section>;
}
