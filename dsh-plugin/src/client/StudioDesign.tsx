import React, { useState } from "react";
import { DesignReview } from "./DesignReview.tsx";
import { ReviewImage } from "./ReviewControls.tsx";
import { Badge, folio, Footer, Intro, Modal, Panel, type StageProps } from "./StudioFrame.tsx";

export function StudioDesign(props: StageProps & { busy: boolean }) {
  const {deck,t,request,face,workspaceRoot,locale,busy}=props;
  const w=deck.workflow;
  const [choice,setChoice]=useState(w.selected ?? 1);
  const [compare,setCompare]=useState(false);
  const [zoom,setZoom]=useState(false);
  const candidate=w.candidates.find(c=>c.number===choice) ?? w.candidates[0];
  const canChoose=w.stage==="style_review" && !busy;
  const picture=(n:number,thumb=false)=>{
    const file=deck.exploreSlides.find(s=>s.name==="design-"+folio(n)+".png");
    return file?<ReviewImage face={face} workspaceRoot={workspaceRoot} path={file.relPath} stamp={file.mtimeMs}
      thumb={thumb} label={t("设计稿 ","Design ")+folio(n)}/>:<span className="empty-preview">{t("等待样稿图片","Waiting for image")}</span>;
  };
  const name=(c:NonNullable<typeof candidate>)=>{
    const line=c.style.split("\n")[0]?.trim() ?? "";
    return line.length>0 && line.length<=32?line:t("设计稿 ","Design ")+folio(c.number);
  };
  return <><main><Intro project={deck.name} step={2} title={t("选定设计风格","Choose a design")}
    hint={t("比较同一页的设计，选中喜欢的方向后再生成整套。","Compare treatments of the same slide before producing the deck.")}>
    <button disabled={w.candidates.length<2} aria-pressed={compare} onClick={()=>setCompare(!compare)}>
      {compare?t("返回单稿","Single view"):t("并排对比","Compare designs")}</button></Intro>
    <div className="work"><Panel title={t("候选设计","Design options")} meta={<Badge tone="gray">{w.candidates.length} / {w.candidateCount??w.candidates.length}</Badge>}>
      <div className="leftinner">{w.candidates.map(c=><button className={"candidate "+(candidate===c?"active":"")} key={c.number}
        aria-pressed={candidate===c} onClick={()=>setChoice(c.number)}>{picture(c.number,true)}<span className="cmeta">
        <strong>{t("方案 ","Option ")+folio(c.number)}</strong><span>v{1+(c.history?.length??0)}</span></span></button>)}</div>
      {w.stage==="style_review" && <div className="asideFoot"><button disabled={busy} onClick={()=>void request(
        t("重新出一组设计稿。","Generate a new set of designs. ")+ " new-design-set --review-id "+w.reviewId+" · "+t("保留历史，生成后再次让我选。","Keep history and ask again."),true)}>{t("重新出一组","Request new set")}</button></div>}</Panel>
      <section className="panel stageside"><div className="phead"><strong>{candidate?name(candidate):t("正在生成设计稿","Generating designs")}</strong>
        {candidate && <Badge>{t("样稿页 ","Sample ")}{folio(w.samplePage??1)}</Badge>}</div>
      <div className={"stagebody "+(compare?"compare":"")}>{compare?w.candidates.map(c=><button key={c.number}
        className={"compare-item "+(c===candidate?"active":"")} onClick={()=>setChoice(c.number)} aria-pressed={c===candidate}>
        {picture(c.number)}<span>{folio(c.number)} · {name(c)}</span></button>):candidate?<button className="image-zoom" onClick={()=>setZoom(true)} aria-label={t("放大设计稿","Enlarge design")}>{picture(candidate.number)}</button>:<p>{t("设计稿生成后会出现在这里。","Designs will appear here as they are generated.")}</p>}</div>
      {candidate && <><div className="stagefoot"><span className="muted">{t("方案 ","Option ")}{folio(candidate.number)} · v{(candidate.history?.length??0)+1}</span></div>
        {candidate.style && <details className="style-notes"><summary>{t("风格说明","Style notes")}</summary><p>{candidate.style}</p></details>}
        <DesignReview key={candidate.sha256} {...{face,workspaceRoot,deck,candidate,locale}} hideApprove disabled={!canChoose} submitting={busy} onRequest={(msg,n)=>request(msg,true,n)}/></>}</section></div></main>
    <Footer status={busy?t("已提交，等待设计更新","Request sent"):w.selected?t("设计风格已确认","Design approved"):t("确认后开始生成成稿","Awaiting style approval")}
      hint={t("成稿会沿用选中样稿的版式和视觉风格。","The selected design guides the rest of the slides.")}>
      {w.stage==="style_review" && <button className="primary" disabled={!canChoose||!candidate} onClick={()=>candidate && void request(
        t("采用设计稿 ","Approve design ")+candidate.number+" ("+candidate.sha256+") "+t("以它为参考生成其余页面，先导出纯图 PPTX。","Produce the image PPTX using this reference."),true,candidate.number)}>
        {t("采用设计稿，生成成稿","Use design and produce slides")} →</button>}</Footer>
    {zoom && candidate && <Modal wide title={name(candidate)} close={()=>setZoom(false)}>{picture(candidate.number)}</Modal>}</>;
}
