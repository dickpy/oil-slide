import React, { useEffect, useRef, useState } from "react";
import type { DeckWorkflowSummary } from "../shared/types.ts";
import type { ReviewAction } from "../shared/review.ts";
import { FeedbackForm, ReviewImage } from "./ReviewControls.tsx";
import type { OilSlideClientFace } from "./rpc.ts";
import type { UiLocale } from "./i18n.ts";

type Box = [number, number, number, number];
export function RegionReview({ workflow, deck, face, workspaceRoot, locale, action, page, drawing, stop, original, jump }: {
  workflow: DeckWorkflowSummary; deck: string; face: OilSlideClientFace; workspaceRoot?: string; locale: UiLocale;
  action: ReviewAction; page: number; drawing: boolean; stop: () => void; original: React.ReactNode; jump: (n: number) => void;
}) {
  const zh = locale === "zh";
  const prop = workflow.regionProposal;
  const active = prop?.number === page ? prop : undefined;
  const [box,setBox] = useState<Box|null>(null);
  const [dragging, setDragging] = useState(false);
  const origin = useRef<[number,number]|null>(null);
  const [before,setBefore] = useState(false);
  const [busy,setBusy] = useState(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  useEffect(()=>{setBox(null);setDragging(false);setBefore(false);origin.current=null;},[page,drawing,prop?.id]);
  useEffect(()=>{
    let live=true;
    const check=async()=>{try {const r=await action({kind:"region-status"}); if(live){setBusy(!!r.busy); if(r.error)setError(r.error);}}
      catch(e){if(live)setError(String(e));}};
    void check(); const timer=busy ? window.setInterval(()=>void check(),2500):undefined;
    return ()=>{live=false;window.clearInterval(timer);};
  },[action,busy,prop?.id]);
  const coords=(e:React.PointerEvent<HTMLDivElement>):[number,number]=>{
    const rect=e.currentTarget.getBoundingClientRect();
    const unit=(v:number)=>Math.round(Math.max(0,Math.min(1,v))*1000);
    return [unit((e.clientX-rect.left)/rect.width),unit((e.clientY-rect.top)/rect.height)];
  };
  const update=(p:[number,number])=>{if(origin.current){const [x,y]=origin.current;setBox([Math.min(x,p[0]),Math.min(y,p[1]),Math.max(x,p[0]),Math.max(y,p[1])]);}};
  const resolve=async(choice:"keep"|"apply")=>{if(!active || saving)return;setSaving(true);setError("");
    try{await action({kind:"resolve",id:active.id,choice});stop();}catch(e){setError(String(e));}finally{setSaving(false);}};
  return <>
    <div className="os-review-stage os-region-stage"><div className={"os-region-surface"+(drawing?" is-drawing":"")}
      onPointerDown={e=>{if(!drawing || busy || prop || !e.isPrimary || e.button!==0 || !e.currentTarget.querySelector("img"))return;
        e.preventDefault();setDragging(true);e.currentTarget.setPointerCapture(e.pointerId);origin.current=coords(e);update(origin.current);}}
      onPointerMove={e=>{if(e.isPrimary)update(coords(e));}} onPointerUp={e=>{if(e.isPrimary){update(coords(e));origin.current=null;setDragging(false);}}}
      onPointerCancel={()=>{setDragging(false);origin.current=null;setBox(null);}}>
      {active && !before ? <ReviewImage face={face} workspaceRoot={workspaceRoot} path={`${deck}/assets/region-edits/${active.id}/candidate.png`}
        stamp={0} label={zh?"圈选修改预览":"Proposed region edit"}/> : original}
      {drawing && !prop && box && <span className="os-region-box" style={{left:box[0]/10+"%",top:box[1]/10+"%",width:(box[2]-box[0])/10+"%",height:(box[3]-box[1])/10+"%"}}/>}
    </div></div>
    {prop && !active && <button type="button" onClick={()=>jump(prop.number)}>{zh?`查看第 ${prop.number} 页待确认的修改`:`Review changes on slide ${prop.number}`}</button>}
    {active && <div className="os-region-review"><strong>{zh?"圈选修改待确认":"Review region edit"}</strong><p>{active.feedback}</p>
      <div className="os-workflow-actions"><button type="button" aria-pressed={before} onClick={()=>setBefore(!before)}>{before?(zh?"查看新版":"Show edit"):(zh?"查看原版":"Show original")}</button>
      <button type="button" disabled={saving || active.applying} onClick={()=>void resolve("keep")}>{zh?"保留原版":"Keep original"}</button>
      <button className="os-btn-primary os-btn-sm" type="button" disabled={saving} onClick={()=>void resolve("apply")}>{zh?"采用新版":"Use edit"}</button></div></div>}
    {busy && <p role="status">{zh?"正在生成圈选区域的修改稿…":"Generating a region edit…"}</p>}
    {drawing && !busy && !prop && <><p>{zh?"在原图上拖出矩形，再填写修改意见。":"Drag a rectangle on the original, then describe the change."}</p>
      {!dragging && box && box[2]>box[0] && box[3]>box[1] ? <FeedbackForm locale={locale} onCancel={stop} onSend={async feedback=>{
        setError("");try{await action({kind:"region",number:page, revision:workflow.deckRevision??1,box,feedback});setBusy(true);return true;}
        catch(e){setError(String(e));return false;}}}/> : <button type="button" onClick={stop}>{zh?"取消圈选":"Cancel selection"}</button>}</>}
    {error && <p role="alert">{error}</p>}
  </>;
}
