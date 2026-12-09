import React, { useRef, useState } from "react";
import { DesignReview } from "./DesignReview.tsx";
import { ReviewImage } from "./ReviewControls.tsx";
import { Badge, folio, Footer, Intro, Modal, Panel, type StageProps } from "./StudioFrame.tsx";

export function StudioDesign(props: StageProps & { busy: boolean }) {
  const {deck,t,request,face,workspaceRoot,locale,busy}=props;
  const w=deck.workflow;
  const [choice,setChoice]=useState(w.selected ?? 1);
  const [compare,setCompare]=useState(true);
  const [submitting,setSubmitting]=useState(false);
  const [approved,setApproved]=useState("");
  const [fault,setFault]=useState("");
  const lock=useRef(false);
  const [zoom,setZoom]=useState(false);
  const candidate=w.candidates.find(c=>c.number===choice) ?? w.candidates[0];
  const sent=approved === (w.reviewId+":"+candidate?.sha256);
  const canChoose=w.stage==="style_review" && !busy && !submitting && !sent;
  async function approve() {
    if(!candidate || !canChoose || lock.current)return;
    lock.current=true;setSubmitting(true);setFault("");
    try {
      const ok=await request(t("采用设计稿 ","Approve design ")+candidate.number+" ("+candidate.sha256+") "+
        t("以它为参考生成其余页面，先导出纯图 PPTX。","Produce the image PPTX using this reference."),true,candidate.number,true);
      if (!ok) throw new Error(t("未提交选稿。请检查当前会话，然后在这里重试。","The design was not approved. Check the active conversation and retry here."));
      setApproved(w.reviewId+":"+candidate.sha256);
    } catch(e) {setFault(String(e));}
    finally{lock.current=false;setSubmitting(false);}
  }
  const pick=(n:number)=>{if(!submitting&&!busy&&!sent){setChoice(n);setFault("");}};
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
    <button className="design-mode" disabled={w.candidates.length<2} aria-pressed={compare} onClick={()=>setCompare(!compare)}>
      {compare?t("返回单稿","Single view"):t("并排对比","Compare designs")}</button></Intro>
    <div className={"work draft-work "+(compare?"is-compare":"") }><Panel title={t("候选设计","Design options")} meta={<Badge tone="gray">{w.candidates.length} / {w.candidateCount??w.candidates.length}</Badge>}>
      <div className="leftinner">{w.candidates.map(c=><button className={"candidate "+(candidate===c?"active":"")} key={c.number}
        aria-pressed={candidate===c} onClick={()=>pick(c.number)}>{picture(c.number,true)}<span className="cmeta">
        <strong>{t("方案 ","Option ")+folio(c.number)}</strong><span>v{1+(c.history?.length??0)}</span></span></button>)}</div>
      {w.stage==="style_review" && <div className="asideFoot"><button disabled={busy} onClick={()=>void request(
        t("重新出一组设计稿。","Generate a new set of designs. ")+ " new-design-set --review-id "+w.reviewId+" · "+t("保留历史，生成后再次让我选。","Keep history and ask again."),true)}>{t("重新出一组","Request new set")}</button></div>}</Panel>
      <section className="panel stageside"><div className="phead"><strong>{candidate?name(candidate):t("正在生成设计稿","Generating designs")}</strong>
        {candidate && <Badge>{t("样稿页 ","Sample ")}{folio(w.samplePage??1)}</Badge>}</div>
      <div className={"stagebody "+(compare?"compare":"")}>{compare?w.candidates.map(c=><button key={c.number}
        className={"compare-item "+(c===candidate?"active":"")} style={{"--draft-ratio":(w.ratio??"16:9").replace(":"," / ")} as React.CSSProperties} onClick={()=>pick(c.number)} aria-pressed={c===candidate}>
        {picture(c.number)}<span>{folio(c.number)} · {name(c)} {c===candidate&&<Badge>{t("已选","Selected")}</Badge>}</span></button>):candidate?<button className="image-zoom" onClick={()=>setZoom(true)} aria-label={t("放大设计稿","Enlarge design")}>{picture(candidate.number)}</button>:<p>{t("设计稿生成后会出现在这里。","Designs will appear here as they are generated.")}</p>}</div>
      {candidate && <><div className="stagefoot"><span className="muted">{t("方案 ","Option ")}{folio(candidate.number)} · v{(candidate.history?.length??0)+1}</span><button onClick={()=>setZoom(true)}>{t("放大当前稿","Enlarge selected design")}</button></div>
        {candidate.style && <details className="style-notes"><summary>{t("风格说明","Style notes")}</summary><p>{candidate.style}</p></details>}
        <DesignReview key={candidate.sha256} {...{face,workspaceRoot,deck,candidate,locale}} hideApprove disabled={!canChoose} submitting={busy} onRequest={(msg,n)=>request(msg,true,n)}/></>}</section></div></main>
    {fault&&<div className="project-action-error" role="alert">{fault}</div>}
    <Footer status={submitting?t("正在提交选稿…","Submitting design…"):sent?t("已确认 · 等待生成整套","Approved · Waiting for slides"):busy?t("已提交，等待设计更新","Request sent"):w.selected?t("设计风格已确认","Design approved"):t("确认后开始生成成稿","Awaiting style approval")}
      hint={t("选中样稿页原样进入成稿。","The approved sample is reused as-is.")}>
      {w.stage==="style_review" && <button className="primary" disabled={!canChoose||!candidate} onClick={()=>void approve()}>
        {sent?t("✓ 已确认","✓ Approved"):submitting?t("正在提交…","Submitting…"):fault?t("重试选稿","Retry approval"):
        t(`采用 ${folio(candidate?.number??1)} 稿，生成成稿`,`Use design ${folio(candidate?.number??1)} and generate`)}</button>}</Footer>
    {zoom && candidate && <Modal wide title={name(candidate)} close={()=>setZoom(false)}>{picture(candidate.number)}</Modal>}</>;
}
