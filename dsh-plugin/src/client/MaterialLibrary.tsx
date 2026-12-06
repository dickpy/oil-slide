import React, { useEffect, useRef, useState } from "react";
import type { Brand, ReviewAction } from "../shared/review.ts";
import type { Translate } from "./StudioFrame.tsx";
import { BrandForm } from "./BrandForm.tsx";
import { CloseIcon, GridIcon, PencilIcon } from "./icons.tsx";

export function MaterialLibrary({ action, t, current, choose, close, ratio }: {
  action: ReviewAction; t: Translate; current?: Brand; choose?: (b?: Brand) => void; close: () => void; ratio?: string;
}) {
  const [items, setItems] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<Brand|"new"|null>(null);
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useEffect(()=>{
    const prior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {event.preventDefault();event.stopPropagation();dismiss.current();return;}
      if (event.key !== "Tab") return;
      const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>("button:enabled, input:enabled, textarea:enabled, [tabindex='0']") ?? []).filter(el=>el.getClientRects().length);
      const first=controls[0], last=controls.at(-1);
      if (event.shiftKey && (document.activeElement===first || document.activeElement===panel.current)) {event.preventDefault();last?.focus();}
      else if (!event.shiftKey && document.activeElement===last) {event.preventDefault();first?.focus();}
    };
    document.addEventListener("keydown",keydown,true);
    return ()=>{document.removeEventListener("keydown",keydown,true);prior?.focus();};
  },[]);
  useEffect(()=>{
    let live=true;
    action({kind:"brands"}).then(r=>{if(live)setItems(r.brands ?? []);}).catch(e=>{if(live)setError(String(e));}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[action]);
  useEffect(()=>{if(body.current)body.current.scrollTop=0;},[editor]);
  const title = editor==="new"?t("新建素材方案","New material kit"):editor?t("编辑素材方案","Edit material kit"):t("PPT 素材库","PPT materials");
  return <div className="kit-backdrop"><div className="kit-sheet" role="dialog" aria-modal="true" aria-label={title} ref={panel} tabIndex={-1}>
    <header className="kit-head"><span className="kit-symbol"><GridIcon size={20}/></span><h2>{title}</h2>
      <button type="button" className="kit-close" aria-label={t("关闭素材库","Close materials")} onClick={close}><CloseIcon/></button></header>
    <div ref={body} className="kit-scroll">
      {error && <p role="alert">{error}</p>}
      {editor ? <BrandForm key={editor==="new"?"new":editor.id} action={action} t={t} ratio={ratio} initial={editor==="new"?undefined:editor} apply={Boolean(choose)}
        cancel={()=>setEditor(null)} saved={b=>{
          setItems(old=>[b,...old.filter(item=>editor==="new" || item.id!==editor.id)]);setEditor(null);choose?.(b);
        }}/> : <>
        <p className="kit-intro">{t("把企业 Logo、产品图片和参考 PPT 存为一套，在不同汇报的大纲里重复使用。","Save your company logo, reference images and PowerPoint as a kit to reuse across presentations.")}</p>
        {loading ? <p role="status">{t("正在载入素材…","Loading materials…")}</p> : items.length===0 && !error ?
          <div className="kit-empty"><GridIcon size={28}/><strong>{t("创建第一套 PPT 素材","Create your first material kit")}</strong>
          <span>{t("从企业 Logo 开始，选好它在页面上的位置。","Start with the company logo and choose its place on the slide.")}</span></div> : null}
        {items.map(b=><article className="kit-card" key={b.id}>
          <div className="kit-icon">{b.logoPreview?<img src={b.logoPreview} alt=""/>:<GridIcon size={22}/>}</div>
          <div className="kit-caption"><strong>{b.name}</strong><small>{[
            b.images.includes("logo.png") ? "Logo" : "",b.materials?.length ? t(`${b.materials.length} 张参考图`,`${b.materials.length} references`) : "",
            b.template?"PPTX":"",b.id===current?.id?t("大纲已选","Selected"):"",
          ].filter(Boolean).join(" · ")}</small></div>
          <button type="button" aria-label={t("编辑 ","Edit ")+b.name} onClick={()=>setEditor(b)}><PencilIcon/></button>
          {choose && <button type="button" onClick={()=>choose(b)}>{t("选用","Use")}</button>}
        </article>)}
        <div className="kit-footer">{choose && current && <button type="button" onClick={()=>choose()}>{t("移出此大纲","Clear selection")}</button>}
          <button type="button" className="primary" onClick={()=>setEditor("new")}>{t("新建素材方案","New material kit")}</button></div>
      </>}
    </div></div></div>;
}
