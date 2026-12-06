import React, { useEffect, useState } from "react";
import type { DeckSummary } from "../shared/types.ts";
import { ImageChannelSettings } from "./ImageChannelSettings.tsx";
import { MaterialLibrary } from "./MaterialLibrary.tsx";
import { OutlineEditor } from "./OutlineEditor.tsx";
import { SlideReview } from "./SlideReview.tsx";
import { StudioDesign } from "./StudioDesign.tsx";
import { folio, Modal, type StageProps } from "./StudioFrame.tsx";
import { OilSlideIcon, RefreshIcon } from "./icons.tsx";

export function DeckWorkflow(props: StageProps & {
  decks: DeckSummary[]; chooseDeck: (id:string)=>void; busy:boolean; refresh:()=>void; legacy?:()=>void; saved:()=>void;
}) {
  const {deck,t,locale}=props;
  const w=deck.workflow;
  const current=w.stage==="outline_review"?1:["drafts","style_review"].includes(w.stage)?2:
    ["production","image_ready"].includes(w.stage)?3:4;
  const [step,setStep]=useState(current);
  const [page,setPage]=useState(1);
  const [modal,setModal]=useState<"brands"|"settings"|null>(null);
  useEffect(()=>{setStep(current);},[current]);
  const selectPage=(n:number)=>setPage(Math.min(Math.max(1,n),w.outline.length));
  const labels=[t("大纲","Outline"),t("设计稿","Designs"),t("成稿","Slides"),t("可编辑版","Editable")];
  return <section className="os4" aria-label={t("演示文稿工作区","Presentation workspace")}>
    <header className="bar"><div className="brand"><span className="logomark"><OilSlideIcon size={19}/></span><strong>Oil Slide</strong><small>{t("演示文稿工作区","Presentation workspace")}</small></div>
      <div className="barRight"><button onClick={()=>setModal("brands")}>{t("PPT 素材库","PPT materials")}</button><button onClick={()=>setModal("settings")}>{t("生图设置","Image settings")}</button>
        <button className="refresh" onClick={props.refresh} aria-label={t("刷新工作区","Refresh workspace")}><RefreshIcon/></button></div></header>
    {(props.decks.length>1||props.legacy) && <div className="project-switch">{props.decks.length>1 && <select aria-label={t("项目","Project")} value={deck.id} onChange={e=>props.chooseDeck(e.target.value)}>
      {props.decks.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>}{props.legacy && <button onClick={props.legacy}>{t("HTML 画布","HTML canvas")}</button>}</div>}
    <nav className="steps" aria-label={t("工作流程","Workflow")}>{labels.map((label,i)=>{
      const n=i+1,done=n<current;
      return <button key={n} aria-current={n===step?"step":undefined} className={"step "+(n===step?"current":done?"done":"")}
        disabled={n>current && !(n===4 && w.stage==="image_ready")} onClick={()=>setStep(n)}>
        <span>{done?"✓":folio(n)}</span>{label}{n===4 && <em>{t("可选","Optional")}</em>}</button>;})}</nav>
    {step===1?<OutlineEditor {...props} brands={modal==="brands"} openBrands={()=>setModal("brands")} closeBrands={()=>setModal(null)}/>:
      step===2?<StudioDesign {...props}/>:<SlideReview {...props} step={step===3?3:4} page={Math.max(1,Math.min(page,w.outline.length))}
        onPage={selectPage} enterEditable={()=>setStep(4)}/>}
    {modal==="brands" && step!==1 && <MaterialLibrary action={props.action} t={t} ratio={w.ratio} current={w.brand} close={()=>setModal(null)}/>}
    {modal==="settings" && <Modal wide ownHeader title={t("生图设置","Image settings")} close={()=>setModal(null)}><ImageChannelSettings face={props.face} locale={locale}
      onClose={()=>setModal(null)} onSaved={props.saved}/></Modal>}</section>;
}
