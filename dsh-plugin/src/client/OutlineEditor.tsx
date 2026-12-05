import React, { useEffect, useRef, useState } from "react";
import type { Brand, OutlinePage, ReviewAction } from "../shared/review.ts";
import { BrandForm } from "./BrandForm.tsx";
import { Badge, folio, Footer, Intro, Modal, Panel, type StageProps, type Translate } from "./StudioFrame.tsx";

export function BrandLibrary({ action, t, zh, current, choose, close }: {
  action: ReviewAction; t: Translate; zh: boolean; current?: Brand; choose?: (b?: Brand) => void; close: () => void;
}) {
  const [items, setItems] = useState<Brand[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    action({kind:"brands"}).then(r => { if (live) setItems(r.brands ?? []); }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [action]);
  return <Modal title={t("品牌资料","Brand library")} close={close}>
    {current && <p>{t("当前品牌","Current brand")} · {current.name}</p>}
    {error && <p role="alert">{error}</p>}
    {creating ? <BrandForm action={action} zh={zh} cancel={()=>setCreating(false)} saved={b=>{
      setItems(old=>[...old,b]); setCreating(false); if (choose) choose(b);
    }}/> : <>
      {items.map(b=><div className="brand-row" key={b.id}><div><strong>{b.name}</strong><small>{[b.colors,b.font,b.footer].filter(Boolean).join(" · ")}</small></div>
        {choose && <button onClick={()=>choose(b)}>{t("使用","Use")}</button>}</div>)}
      <div className="group"><button onClick={()=>setCreating(true)}>＋ {t("新建品牌","New brand")}</button>
        {choose && current && <button onClick={()=>choose()}>{t("移除本项目品牌","Clear project brand")}</button>}</div>
    </>}
  </Modal>;
}

interface Draft { rows: {key: string; page: OutlinePage}[]; brand?: Brand; sample: string; count: number; }
function initialDraft(props: StageProps): Draft {
  const w = props.deck.workflow;
  return { rows: w.outline.map((page,i)=>({key:String(i+1),page})), brand:w.brand,
    sample:String(w.samplePage ?? Math.min(2,w.outline.length)), count:w.candidateCount ?? 2 };
}

export function OutlineEditor(props: StageProps & { brands: boolean; closeBrands: () => void }) {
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
  const [sent, setSent] = useState(false);
  const [fault,setFault] = useState("");
  const drag = useRef("");
  const revision = useRef(w.outlineRevision);
  const original = useRef(initialDraft(props));
  const { rows, brand, count, sample } = draft;
  const index = Math.max(0, rows.findIndex(r=>r.key === selected));
  const row = rows[index]!;
  const samplePage = Math.max(1,rows.findIndex(r=>r.key === sample)+1);
  const dirty = JSON.stringify(rows.map(r=>r.page)) !== JSON.stringify(original.current.rows.map(r=>r.page)) || brand?.id !== original.current.brand?.id;
  const valid = rows.every(r=>r.page.title.trim() && r.page.content.trim());
  const freeze = busy || locked || sent;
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
    if (busy || !valid || locked || (sent && !approve)) return;
    setBusy(true); setFault("");
    try {
      if (dirty) {
        const result=await action({kind:"outline",revision:revision.current,pages:rows.map(r=>r.page),brandId:brand?.id??null});
        if (!result.revision) throw new Error(t("大纲保存失败","Could not save outline"));
        revision.current=result.revision; original.current=draft;
      }
      if (approve) {
        const accepted=await request(t(`我确认大纲版本 ${revision.current}，用第 ${samplePage} 页生成 ${count} 张设计稿，完成后停下让我选。`,
          `Approve outline ${revision.current}. Generate ${count} design samples for page ${samplePage}, then stop for review.`));
        setSent(accepted);
      }
    } catch(e){ setFault(String(e)); } finally {setBusy(false);}
  }
  // A host refresh can deliver a newer outline while this editor has unsaved text.
  const stale = !locked && revision.current!==w.outlineRevision && !busy;
  return <>
    <main><Intro project={deck.name} step={1} title={t("编辑大纲","Edit outline")} hint={t("先排好内容，再决定用哪一页试做设计稿。","Arrange the content and choose a representative slide for the designs.")}>
      {w.ratio && <Badge tone="gray">{w.ratio}</Badge>}</Intro>
    <div className="work"><Panel title={t("幻灯片顺序","Slide order")} meta={<Badge tone="gray">{rows.length} {t("页","slides")}</Badge>}>
      <div className="leftinner">{rows.map((r,i)=><button key={r.key} className={"listbtn "+(r.key===row.key?"active":"")} aria-current={r.key===row.key?"page":undefined}
        draggable={!freeze} onDragStart={e=>{drag.current=r.key;e.dataTransfer.setData("text/plain",r.key);}} onDragOver={e=>e.preventDefault()} onDragEnd={()=>{drag.current="";}}
        onDrop={e=>{e.preventDefault();move(rows.findIndex(a=>a.key===drag.current),i);drag.current="";}} onClick={()=>select(r.key)}>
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
      <div className="settingsBand"><label>{t("样稿页","Sample slide")} <select value={sample} onChange={e=>setDraft({...draft,sample:e.target.value})}>{rows.map((r,i)=><option key={r.key} value={r.key}>{folio(i+1)} · {r.page.title}</option>)}</select></label>
      <label>{t("设计稿数量","Designs")}</label><div className="seg">{[1,2,3].map(n=><button key={n} aria-pressed={count===n} className={count===n?"active":""} onClick={()=>setDraft({...draft,count:n})}>{n}</button>)}</div></div>
      {!locked && <div className="move-actions"><button disabled={!index} onClick={()=>move(index,index-1)}>↑ {t("上移","Up")}</button><button disabled={index===rows.length-1} onClick={()=>move(index,index+1)}>↓ {t("下移","Down")}</button></div>}
      </fieldset></section></div>
      {fault && <p role="alert">{fault}</p>}
      {stale && <p role="alert">{t("大纲已在其他位置更新。","Outline changed elsewhere.")} <button onClick={()=>{const next=initialDraft(props);original.current=next;revision.current=w.outlineRevision;setDraft(next);select(next.sample);setFault("");}}>{t("载入最新大纲","Load latest outline")}</button></p>}</main>
    <Footer status={locked?t("大纲已确认","Outline approved"):sent?t("已提交设计稿请求","Designs requested"):dirty?t("大纲有修改","Draft changes"):t("大纲已保存","Outline saved")} hint={t("确认后才生成设计稿。","Design generation starts after approval.")}>
      {!locked && <>{dirty && <button disabled={freeze || !valid || stale} onClick={()=>void submit(false)}>{t("保存大纲","Save outline")}</button>}
      <button className="primary" disabled={busy || !valid || stale} onClick={()=>void submit(true)}>{sent?t("重新请求设计稿","Retry design request"):t(`确认大纲，生成 ${count} 张设计稿`,`Approve and generate ${count} designs`)} →</button></>}
    </Footer>
    {props.brands && <BrandLibrary t={t} zh={props.locale==="zh"} action={action} current={brand} close={props.closeBrands}
      choose={!freeze?b=>{setDraft({...draft,brand:b});props.closeBrands();}:undefined}/>}
  </>;
}
