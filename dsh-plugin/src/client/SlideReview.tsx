import React, { useEffect, useRef, useState } from "react";
import type { DeckSlideInfo, DeckSummary } from "../shared/types.ts";
import { FeedbackForm, ReviewImage, type ReviewProps } from "./ReviewControls.tsx";
import { RegionReview } from "./RegionReview.tsx";
import type { ReviewAction } from "../shared/review.ts";

export function SlideReview({ face, workspaceRoot, deck, locale, fullscreen, onExit, onRequest, action }: ReviewProps & {
  action: ReviewAction; deck: DeckSummary; fullscreen: boolean; onExit: () => void; onRequest: (prompt: string) => Promise<boolean>;
}) {
  const workflow = deck.workflow!;
  const zh = locale === "zh";
  const [native, setNative] = useState(false);
  const [number, setNumber] = useState(1);
  const [editing, setEditing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [restyle, setRestyle] = useState(false);
  const showNative = native && !!workflow.editablePptxRelPath;
  const slides = showNative ? workflow.editableSlides ?? [] : deck.slides;
  const slide = slides.find(s => s.slideNumber === number) ?? slides[0];
  const page = slide?.slideNumber ?? 1;
  const index = slide ? slides.indexOf(slide) : 0;
  const move = (i: number) => { setNumber(slides[i]?.slideNumber ?? 1); setEditing(false); setDrawing(false); setRestyle(false); };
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
        onChange={e => { setNative(e.target.value === "editable"); setEditing(false); setDrawing(false); }}>
        <option value="image">{zh ? "纯图版" : "Image deck"}</option><option value="editable">{zh ? "可编辑版" : "Editable deck"}</option>
      </select>}
      {fullscreen && <button type="button" className="os-btn-surface os-btn-sm" onClick={onExit}>{zh ? "退出全屏" : "Exit fullscreen"}</button>}
    </div>
    {slide ? <>
      {showNative ? <div className="os-review-stage">{image(slide, false)}</div> :
        <RegionReview page={page} deck={deck.relPath} workflow={workflow} locale={locale} face={face} workspaceRoot={workspaceRoot}
          action={action} original={image(slide,false)} drawing={drawing} stop={()=>setDrawing(false)} jump={n=>{setNumber(n);setEditing(false);setDrawing(false);}}/>}
      <div className="os-review-nav">
        <button type="button" className="os-btn-surface os-btn-sm" aria-label={zh ? "上一页" : "Previous slide"} disabled={index === 0} onClick={() => move(index - 1)}>‹</button>
        <span>{page} / {workflow.outline.length}</span>
        <button type="button" className="os-btn-surface os-btn-sm" aria-label={zh ? "下一页" : "Next slide"} disabled={index + 1 >= slides.length} onClick={() => move(index + 1)}>›</button>
        {editable && !workflow.regionProposal && <button type="button" className="os-btn-surface os-btn-sm" onClick={() => {setEditing(!editing);setDrawing(false);}}>{zh ? "修改此页" : "Revise slide"}</button>}
        {["image_ready","editable_ready"].includes(workflow.stage) && !workflow.regionProposal && <button type="button" className="os-btn-surface os-btn-sm"
          onClick={()=>{setDrawing(!drawing);setNative(false);setEditing(false);}}>{zh?"圈选修改":"Edit region"}</button>}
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
