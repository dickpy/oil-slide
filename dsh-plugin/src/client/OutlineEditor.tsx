import React, { useEffect, useRef, useState } from "react";
import type { OutlinePage, PresentationLayout } from "../shared/review.ts";
import { emptyLayout, ProjectMaterials } from "./ProjectMaterials.tsx";
import { Badge, folio, Footer, Intro, Panel, type StageProps } from "./StudioFrame.tsx";

interface Draft { rows: {key: string; page: OutlinePage}[]; presentation?: PresentationLayout; sample: string; count: number; }
function initialDraft(props: StageProps): Draft {
  const w = props.deck.workflow;
  return { rows: w.outline.map((page,i)=>({key:String(i+1),page})), presentation:w.presentation,
    sample:String(w.samplePage ?? Math.min(2,w.outline.length)), count:w.candidateCount ?? 2 };
}

export function OutlineEditor(props: StageProps) {
  const {deck,t,request,action} = props;
  const w = deck.workflow;
  const locked = w.stage !== "outline_review";
  const storageKey = "oil-slide:outline:" + JSON.stringify([deck.absPath,w.outlineRevision]);
  const [draft, setDraft] = useState<Draft>(() => {
    try { const raw = !locked && sessionStorage.getItem(storageKey);
      if (raw) { const cached = JSON.parse(raw) as Draft; if (cached.rows?.length && cached.rows.every(r=>typeof r.page?.title === "string" && typeof r.page.content === "string")) return cached; }
    } catch { /* Browser storage is optional. */ }
    return initialDraft(props);
  });
  const [selected, select] = useState(draft.sample);
  const [busy, setBusy] = useState(false);
  const [uploading,setUploading] = useState(false);
  const submitting = useRef(false);
  const [sent, setSent] = useState(false);
  const [fault,setFault] = useState("");
  const drag = useRef("");
  const revision = useRef(w.outlineRevision);
  const previousRevision = useRef<string | undefined>(undefined);
  const original = useRef(initialDraft(props));
  const { rows, presentation, count, sample } = draft;
  const index = Math.max(0, rows.findIndex(r=>r.key === selected));
  const row = rows[index]!;
  const samplePage = Math.max(1,rows.findIndex(r=>r.key === sample)+1);
  const dirty = JSON.stringify(rows.map(r=>r.page)) !== JSON.stringify(original.current.rows.map(r=>r.page)) || JSON.stringify(presentation) !== JSON.stringify(original.current.presentation);
  const valid = rows.every(r=>r.page.title.trim() && r.page.content.trim()) && (!presentation?.logoEnabled || Boolean(presentation.logoId));
  const freeze = busy || locked || sent || uploading;
  useEffect(()=>{
    if (locked || sent || revision.current !== w.outlineRevision) return;
    try { sessionStorage.setItem(storageKey,JSON.stringify(draft)); } catch { /* Host may disable session storage. */ }
  },[draft,storageKey,locked,sent,w.outlineRevision]);
  function move(from: number, to: number) {
    if (freeze || from<0 || to<0 || to>=rows.length || from===to) return;
    const next=[...rows]; next.splice(to,0,next.splice(from,1)[0]!); setDraft({...draft,rows:next});
  }
  function field(name: "title"|"content"|"takeaway", value: string) {
    setDraft({...draft,rows:rows.map(r=>r.key===row.key?{...r,page:{...r.page,[name]:value}}:r)});
  }
  async function submit(approve: boolean) {
    if (submitting.current || freeze || !valid) return;
    submitting.current=true; setBusy(true); setFault("");
    try {
      if (dirty) {
        const result=await action({kind:"outline",revision:revision.current,pages:rows.map(r=>r.page),presentation});
        if (!result.revision) throw new Error(t("大纲保存失败","Could not save outline"));
        if (revision.current !== result.revision) previousRevision.current=revision.current;
        revision.current=result.revision; original.current=draft;
      }
      if (approve) {
        const accepted=await request(t(`我确认大纲版本 ${revision.current}，用第 ${samplePage} 页生成 ${count} 张设计稿，完成后停下让我选。`,
          `Approve outline ${revision.current}. Generate ${count} design samples for page ${samplePage}, then stop for review.`),false,undefined,true);
        if (!accepted) throw new Error(t("未提交确认。请检查当前会话，然后在这里重试。","Approval was not submitted. Check the active conversation and retry here."));
        setSent(true);
      }
    } catch(e){ setFault(String(e)); } finally {submitting.current=false;setBusy(false);}
  }
  // A host refresh can deliver a newer outline while this editor has unsaved text.
  const stale = !locked && revision.current!==w.outlineRevision && previousRevision.current!==w.outlineRevision && !busy;
  return <>
    <main><Intro project={deck.name} step={1} title={t("编辑大纲","Edit outline")} hint={t("先排好内容，再决定用哪一页试做设计稿。","Arrange the content and choose a representative slide for the designs.")}>
      {w.ratio && <Badge tone="gray">{w.ratio}</Badge>}</Intro>
    <div className="work outline-work"><Panel title={t("幻灯片顺序","Slide order")} meta={<Badge tone="gray">{rows.length} {t("页","slides")}</Badge>}>
      <div className="leftinner">{rows.map((r,i)=><button key={r.key} className={"listbtn "+(r.key===row.key?"active":"")} aria-current={r.key===row.key?"page":undefined}
        draggable={!freeze} onDragStart={e=>{drag.current=r.key;e.dataTransfer.setData("text/plain",r.key);}} onDragOver={e=>e.preventDefault()} onDragEnd={()=>{drag.current="";}}
        onDrop={e=>{if(!drag.current)return;e.preventDefault();move(rows.findIndex(a=>a.key===drag.current),i);drag.current="";}} onClick={()=>select(r.key)}>
        <span className="grip">⠿</span><span className="num">{folio(i+1)}</span><span className="label">{r.page.title||t("新页面","New slide")}</span>
        {r.key===sample && <Badge>{t("样稿页","Sample")}</Badge>}</button>)}</div>
      {!locked && <div className="asideFoot"><button disabled={freeze || rows.length>=60} onClick={()=>{
        const key=crypto.randomUUID();setDraft({...draft,rows:[...rows,{key,page:{title:t("新页面","New slide"),content:""}}]});select(key);
      }}>＋ {t("添加一页","Add slide")}</button></div>}</Panel>
      <section className="panel"><div className="phead"><div className="group"><Badge>{t("第","Slide")} {folio(index+1)} {t("页","")}</Badge><strong>{t("页面内容","Slide content")}</strong></div>
      {!locked && <button className="ghost" disabled={freeze || rows.length===1} onClick={()=>{
        const next=rows.filter(r=>r.key!==row.key);const key=next[Math.min(index,next.length-1)]!.key;
        setDraft({...draft,rows:next,sample:sample===row.key?key:sample}); select(key);
      }}>{t("删除此页","Delete slide")}</button>}</div>
      <fieldset className="form" disabled={freeze}>
      <label className="field"><span>{t("页面标题","Title")}</span><input value={row.page.title} maxLength={4000} onChange={e=>field("title",e.target.value)}/></label>
      <label className="field"><span>{t("这页要讲什么","Main takeaway")}</span><input value={row.page.takeaway??""} maxLength={4000} onChange={e=>field("takeaway",e.target.value)}/></label>
      <label className="field"><span>{t("内容要点","Key points")}</span><textarea rows={4} value={row.page.content} maxLength={4000} onChange={e=>field("content",e.target.value)}/></label>
      {!locked && <div className="move-actions"><button disabled={!index} onClick={()=>move(index,index-1)}>↑ {t("上移","Up")}</button><button disabled={index===rows.length-1} onClick={()=>move(index,index+1)}>↓ {t("下移","Down")}</button>
        <button className={row.key===sample?"sample-chosen":""} aria-pressed={row.key===sample} onClick={()=>setDraft({...draft,sample:row.key})}>{row.key===sample?t("✓ 当前样稿页","✓ Sample slide"):t("设为样稿页","Set as sample slide")}</button></div>}
      </fieldset>
      <ProjectMaterials action={action} t={t} value={presentation??emptyLayout()} disabled={freeze} onBusy={setUploading}
        change={v=>setDraft(old=>({...old,presentation:v}))} legacy={Boolean(w.brand&&!presentation)}/>
      </section></div>
      {stale && <p role="alert">{t("大纲已在其他位置更新。","Outline changed elsewhere.")} <button onClick={()=>{const next=initialDraft(props);original.current=next;previousRevision.current=undefined;revision.current=w.outlineRevision;setDraft(next);select(next.sample);setFault("");}}>{t("载入最新大纲","Load latest outline")}</button></p>}</main>
    {fault && <div className="project-action-error" role="alert">{fault}</div>}
    <Footer status={locked?t("大纲已确认","Outline approved"):sent?t("已确认 · 等待生成设计稿","Approved · Waiting for designs"):busy?t("正在提交…","Submitting…"):dirty?t("大纲有修改","Draft changes"):t("大纲已保存","Outline saved")} hint={t(`第 ${folio(samplePage)} 页为样稿 · 确认后才生成`,`Sample: slide ${folio(samplePage)} · Generate after approval`)}>
      {!locked && <><div className="outline-sample"><span>{t(`样稿 ${folio(samplePage)}`,`Sample ${folio(samplePage)}`)}</span><div className="seg" aria-label={t("设计稿数量","Design count")}>{[1,2,3].map(n=><button key={n} disabled={freeze} aria-label={t(`${n} 张设计稿`,`${n} designs`)} aria-pressed={count===n} className={count===n?"active":""} onClick={()=>setDraft({...draft,count:n})}>{n}</button>)}</div></div>
      {dirty && !sent && <button disabled={freeze || !valid || stale} onClick={()=>void submit(false)}>{t("保存","Save")}</button>}
      <button className="primary" disabled={freeze || !valid || stale} onClick={()=>void submit(true)}>
        {sent?t("✓ 已确认","✓ Approved"):busy?t("正在提交…","Submitting…"):fault?t("重试确认","Retry approval"):t(`确认大纲，生成 ${count} 稿`,`Approve and generate ${count}`)}</button></>}
    </Footer>
  </>;
}
