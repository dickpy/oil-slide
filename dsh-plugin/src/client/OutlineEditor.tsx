import React, { useEffect, useState } from "react";
import type { Brand, OutlinePage, ReviewAction } from "../shared/review.ts";
import type { DeckWorkflowSummary } from "../shared/types.ts";
import type { UiLocale } from "./i18n.ts";

async function upload(file?: File) {
  if (!file) return undefined;
  if (file.size > 3 * 1024 * 1024) throw new Error("大文件请使用工作区相对路径 / Use a workspace path for files over 3 MB");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]!);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return { data };
}

function BrandForm({ action, zh, saved, cancel }: { action: ReviewAction; zh: boolean; saved: (b: Brand) => void; cancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <form className="os-brand-form" onSubmit={async e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const get = (k: string) => String(data.get(k) || "").trim();
    const asset = (k: string) => { const f = data.get(k) as File; return f?.size ? upload(f) : undefined; };
    setBusy(true); setError("");
    try {
      const result = await action({kind: "save-brand", name: get("name"), colors: get("colors"), font: get("font"), footer: get("footer"),
        logo: await asset("logo"), template: get("templatePath") ? {path: get("templatePath")} : await asset("template")});
      if (result.brand) saved(result.brand);
    } catch (err) { setError(String(err)); } finally { setBusy(false); }
  }}>
    {([["name", zh ? "品牌名称" : "Brand name"], ["colors", zh ? "品牌色" : "Colors"], ["font", zh ? "字体" : "Font"],
      ["footer", zh ? "页脚" : "Footer"]] as const).map(([key,label]) =>
      <label key={key}>{label}<input name={key} maxLength={key === "name" ? 120 : 500} required={key === "name"} /></label>)}
    <label>Logo<input name="logo" type="file" accept="image/png,image/webp,image/jpeg" /></label>
    <label>{zh ? "参考 PPTX" : "Reference PPTX"}<input name="template" type="file" accept=".pptx" /></label>
    <label>{zh ? "或填写工作区内 PPTX 路径（最大 80 MB）" : "Or enter a workspace PPTX path (up to 80 MB)"}<input name="templatePath" placeholder="brand/reference.pptx" /></label>
    {error && <p role="alert">{error}</p>}
    <div className="os-workflow-actions"><button type="button" onClick={cancel} disabled={busy}>{zh ? "取消" : "Cancel"}</button>
      <button className="os-btn-primary os-btn-sm" disabled={busy}>{zh ? "保存品牌资料" : "Save brand"}</button></div>
  </form>;
}

export function OutlineEditor({ workflow, locale, action, sample, onSample, onEditing }: {
  workflow: DeckWorkflowSummary; locale: UiLocale; action: ReviewAction; sample: number; onSample: (n: number) => void; onEditing: (v: boolean) => void;
}) {
  const zh = locale === "zh";
  const [base, setBase] = useState("");
  const [rows, setRows] = useState<Array<{key: string; page: OutlinePage}>>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [brand, setBrand] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState("");
  useEffect(() => {
    if (!base) return;
    let live = true;
    action({kind:"brands"}).then(r => { if (live) setBrands(r.brands ?? []); })
      .catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [base, action]);
  const start = () => {
    setBase(workflow.outlineRevision); setRows(workflow.outline.map((page, i) => ({key: String(i + 1), page})));
    setBrand(workflow.brand?.id ?? ""); setError(""); onEditing(true);
  };
  const close = () => { setBase(""); setCreating(false); onEditing(false); };
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= rows.length || from === to) return;
    const next = [...rows]; next.splice(to, 0, next.splice(from, 1)[0]!); setRows(next);
  };
  if (!base) return <details open><summary>{zh ? "逐页大纲" : "Outline"} · {workflow.outline.length}</summary>
    <div className="os-workflow-actions"><button type="button" className="os-btn-surface os-btn-sm" onClick={start}>{zh ? "编辑大纲与品牌" : "Edit outline and brand"}</button>
    {workflow.brand && <span>{workflow.brand.name}</span>}</div>
    <ol className="os-workflow-outline">{workflow.outline.map((p,i) => <li key={i}><strong>{p.title}</strong><span>{p.content}</span></li>)}</ol>
  </details>;
  const valid = rows.length > 0 && rows.every(r => r.page.title.trim() && r.page.content.trim());
  return <div className="os-outline-editor"><fieldset disabled={busy}>
    <div className="os-workflow-actions"><label>{zh ? "品牌资料" : "Brand preset"}
      <select value={brand} onChange={e => setBrand(e.target.value)}><option value="">{zh ? "不使用预设" : "No preset"}</option>
        {workflow.brand && !brands.some(b=>b.id===workflow.brand!.id) && <option value={workflow.brand.id}>{workflow.brand.name}</option>}
        {brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <button type="button" onClick={()=>setCreating(!creating)}>{zh ? "新建品牌" : "New preset"}</button></div>
    {creating && <BrandForm action={action} zh={zh} cancel={()=>setCreating(false)} saved={b=>{setBrands(v=>[...v.filter(preset=>preset.id!==b.id),b]);setBrand(b.id);setCreating(false);}} />}
    <ol>{rows.map(({key,page},i)=><li key={key} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(rows.findIndex(r=>r.key===drag),i);setDrag("");}}>
      <div className="os-workflow-actions"><span draggable onDragStart={e=>{e.dataTransfer.setData("text/plain",key);setDrag(key);}} onDragEnd={()=>setDrag("")}>⠿ {i+1}</span>
        <button type="button" disabled={i===0} aria-label={zh?"上移":"Move up"} onClick={()=>move(i,i-1)}>↑</button>
        <button type="button" disabled={i===rows.length-1} aria-label={zh?"下移":"Move down"} onClick={()=>move(i,i+1)}>↓</button>
        <button type="button" disabled={rows.length===1} onClick={()=>setRows(rows.filter(r=>r.key!==key))}>{zh?"删除页":"Remove"}</button></div>
      {(["title","content"] as const).map(field=>{
        const props={value:page[field],maxLength:4000,"aria-label":(field==="title"?(zh?"标题":"Title"):(zh?"正文":"Content"))+" "+(i+1),
          onChange:(e: React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>setRows(rows.map(r=>r.key===key?{...r,page:{...r.page,[field]:e.target.value}}:r))};
        return field==="title"?<input key={field} {...props}/>:<textarea key={field} rows={2} {...props}/>;
      })}</li>)}</ol>
    {error && <p role="alert">{error}</p>}
    <div className="os-workflow-actions"><button type="button" disabled={rows.length>=60} onClick={()=>setRows([...rows,{key:crypto.randomUUID(),page:{title:"",content:""}}])}>{zh?"添加一页":"Add slide"}</button>
      <button type="button" onClick={close}>{zh?"取消":"Cancel"}</button>
      <button type="button" className="os-btn-primary os-btn-sm" disabled={!valid || creating} onClick={async()=>{
        setBusy(true);setError("");
        try { await action({kind:"outline", revision:base, pages:rows.map(r=>r.page),brandId:brand||null});
          const next=rows.findIndex(r=>r.key===String(sample));onSample(next>=0?next+1:1);close();
        } catch(e){setError(String(e));} finally {setBusy(false);}
      }}>{zh?"保存大纲":"Save outline"}</button></div>
  </fieldset></div>;
}
