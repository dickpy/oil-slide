import React, { useEffect, useRef, useState } from "react";
import type { ReviewAction, SlideEdit, SlideEditorData } from "../shared/review.ts";
import { Modal, type Translate } from "./StudioFrame.tsx";
import { ImageIcon } from "./icons.tsx";

type Box = NonNullable<SlideEdit["box"]>;
type Layer = SlideEditorData["objects"][number];
type Edits = Record<number, SlideEdit>;
type Drag = { id: number; pointer: number; x: number; y: number; box: Box; resize: boolean };
const percent = (v: number) => Number((v*100).toFixed(2));
const limit = (v: number, lo: number, hi: number) => Math.max(lo,Math.min(hi,v));

function cellValue(layer: Layer, edit: SlideEdit | undefined, row: number, col: number) {
  return edit?.cells?.find(c=>c.row===row && c.col===col)?.text ?? layer.cells?.[row]?.[col] ?? "";
}

function PercentField({label, value, disabled, commit}: {
  label: string; value: number; disabled: boolean; commit: (n:number)=>void;
}) {
  const [input,setInput]=useState(String(percent(value)));
  useEffect(()=>setInput(String(percent(value))),[value]);
  function apply() {
    const n=Number(input);
    if (input.trim() && Number.isFinite(n) && n!==percent(value)) commit(n/100);
    setInput(String(percent(value)));
  }
  return <label className="native-metric"><span>{label}</span><div><input aria-label={label} inputMode="decimal" value={input} disabled={disabled}
    onChange={e=>setInput(e.target.value)} onBlur={apply} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/><small>%</small></div></label>;
}

export function NativeEditor({page, action, t, close, onSaved}: {
  page: number; action: ReviewAction; t: Translate; close: ()=>void; onSaved: (version:string)=>void;
}) {
  const [data,setData]=useState<SlideEditorData>();
  const [edits,setEdits]=useState<Edits>({});
  const [selected,select]=useState<number>();
  const [inline,setInline]=useState<number>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [fault,setFault]=useState("");
  const [discard,setDiscard]=useState<"close"|"reload"|null>(null);
  const [reload,setReload]=useState(0);
  const [loading,setLoading]=useState(true);
  const board=useRef<HTMLDivElement>(null);
  const upload=useRef<HTMLInputElement>(null);
  const drag=useRef<Drag | undefined>(undefined);
  const [moving,setMoving]=useState<{id:number;box:Box}>();
  const history=useRef<Edits[]>([]);
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  useEffect(()=>{
    let live=true;
    setLoading(true); setFault("");
    action({kind:"open-native",number:page}).then(r=>{
      if (!r.editor) throw Error(t("无法读取可编辑文件","Could not read the editable deck"));
      if(!live)return;
      setData(r.editor);setEdits({});history.current=[];
      select(id=>r.editor!.objects.some(s=>s.id===id)?id:(r.editor!.objects.find(s=>s.canText && s.text)??r.editor!.objects[0])?.id);
    }).catch(e=>{if(live)setFault(String(e));}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[page,action,reload]);
  const layer=data?.objects.find(o=>o.id===selected);
  const edit=selected===undefined?undefined:edits[selected];
  const box=(moving && moving.id===selected?moving.box:edit?.box)??layer?.box;
  const dirty=Object.keys(edits).length>0;
  const blocked=busy||loading;
  function change(id:number, patch:Partial<SlideEdit>) {
    if(blocked)return;
    history.current=[...history.current.slice(-29),edits];
    setEdits({...edits,[id]:{...edits[id],id,...patch}});
    setMessage("");setFault("");
  }
  function dismiss() {
    if(blocked && busy)return;
    if(dirty)setDiscard("close");else close();
  }
  function start(e:React.PointerEvent, o:Layer, resize:boolean) {
    if(blocked || !board.current || e.button!==0)return;
    e.stopPropagation();e.preventDefault();setInline(undefined);select(o.id);setDiscard(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:o.id,pointer:e.pointerId,x:e.clientX,y:e.clientY,box:edits[o.id]?.box??o.box,resize};
  }
  function dragged(e:React.PointerEvent):Box|undefined {
    const d=drag.current, bounds=board.current?.getBoundingClientRect();
    if(!d || d.pointer!==e.pointerId || !bounds || !bounds.width || !bounds.height)return;
    const dx=(e.clientX-d.x)/bounds.width,dy=(e.clientY-d.y)/bounds.height;
    const [x,y,w,h]=d.box;
    return d.resize?[x,y,limit(w+dx,.005,5),limit(h+dy,.005,5)]:[limit(x+dx,-5,5),limit(y+dy,-5,5),w,h];
  }
  function end(e:React.PointerEvent) {
    const next=dragged(e), d=drag.current;
    if(d && next && next.some((n,i)=>Math.abs(n-d.box[i]!)>.0001))change(d.id,{box:next});
    drag.current=undefined;setMoving(undefined);
  }
  async function replace(file: File, id: number) {
    if(file.size>3*1024*1024) {setFault(t("图片不能超过 3 MB","Choose an image up to 3 MB"));return;}
    setBusy(true);
    try {
      const picture=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]!);
        reader.onerror=()=>reject(Error(t("图片读取失败","Could not read the image")));reader.readAsDataURL(file);
      });
      if(alive.current)change(id,{picture});
    } catch(e){if(alive.current)setFault(String(e));}
    finally{if(alive.current)setBusy(false);}
  }
  async function save() {
    if(!data||!dirty||blocked)return;
    setBusy(true);setFault("");
    try{
      const result=await action({kind:"save-native",number:page,version:data.version,edits:Object.values(edits)});
      if(!result.version)throw Error(t("未收到保存结果","Could not confirm save"));
      onSaved(result.version);
      if(alive.current){
        setMessage(t("修改已写入 PPTX","Saved to PPTX"));setEdits({});history.current=[];
        setReload(n=>n+1);
      }
    }catch(e){if(alive.current)setFault(String(e));}
    finally{if(alive.current)setBusy(false);}
  }
  const kind=(o:Layer)=>({text:t("文字","Text"),image:t("图片","Image"),table:t("表格","Table"),shape:t("形状","Shape")}[o.kind]);
  const metricLabels=[t("横向位置","Left"),t("纵向位置","Top"),t("宽度","Width"),t("高度","Height")];
  return <Modal wide ownHeader title={t("在线编辑","Edit slide")} close={dismiss}>
    <div className="native-editor"><header><div><small>{t("可编辑 PPTX","Editable PPTX")}</small><h2>{t(`编辑第 ${page} 页`,`Edit slide ${page}`)}</h2></div>
      <button type="button" onClick={dismiss} disabled={busy}>{t("关闭","Close")}</button></header>
    {data && <>
      <div className="native-board" ref={board} role="group" aria-label={t("对象画布","Object canvas")}
        style={{aspectRatio:data.slideWidth+"/"+data.slideHeight,backgroundColor:data.background??"white",maxWidth:`min(100%, ${data.slideWidth/data.slideHeight*48}vh)`}}
        onPointerMove={e=>{const next=dragged(e);if(next && drag.current)setMoving({id:drag.current.id,box:next});}}
        onPointerUp={end} onPointerCancel={()=>{drag.current=undefined;setMoving(undefined);}}>
        {data.objects.map(o=>{
          const p=edits[o.id], b=(moving?.id===o.id?moving.box:p?.box)??o.box;
          const mime=p?.picture?.startsWith("iVBOR")?"png":p?.picture?.startsWith("UklGR")?"webp":"jpeg";
          const src=p?.picture?"data:image/"+mime+";base64,"+p.picture:o.image;
          return <button type="button" key={o.id} tabIndex={-1} aria-label={o.label} aria-pressed={selected===o.id}
            className={"native-object "+(selected===o.id?"selected":"")} disabled={blocked}
            style={{left:percent(b[0])+"%",top:percent(b[1])+"%",width:percent(b[2])+"%",height:percent(b[3])+"%",transform:`rotate(${o.rotation}deg)`,
              backgroundColor:o.fill??"transparent",color:p?.color??o.color??"#242824",fontWeight:(p?.bold??o.bold)?700:400,fontSize:((p?.fontSize??o.fontSize??18)/data.slideWidth*100)+"cqw"}}
            onPointerDown={e=>start(e,o,false)} onClick={()=>select(o.id)} onDoubleClick={()=>{if(o.canText)setInline(o.id);}}>
            {o.kind==="image"?(src?<img src={src} draggable={false} alt=""/>:<ImageIcon/>):o.cells?
              <span className="native-grid" style={{gridTemplateColumns:`repeat(${o.cells[0]?.length??1},1fr)`}}>
                {o.cells.flatMap((row,r)=>row.map((_,c)=><span key={r+"-"+c}>{cellValue(o,p,r,c)}</span>))}</span>:
              <span className="native-content">{p?.text??o.text??""}</span>}
          </button>;
        })}
        {layer?.canText && inline===layer.id && box && <textarea autoFocus className="native-inline" aria-label={t("画布文字","Canvas text")}
          style={{left:percent(box[0])+"%",top:percent(box[1])+"%",width:percent(box[2])+"%",height:percent(box[3])+"%",
            fontSize:((edit?.fontSize??layer.fontSize??18)/data.slideWidth*100)+"cqw",color:edit?.color??layer.color??"#242824",fontWeight:(edit?.bold??layer.bold)?700:400}}
          maxLength={32000} value={edit?.text??layer.text??""} onChange={e=>change(layer.id,{text:e.target.value})}
          onBlur={()=>setInline(undefined)} onKeyDown={e=>{if(e.key==="Escape" || (e.key==="Enter" && (e.metaKey||e.ctrlKey))){e.preventDefault();e.stopPropagation();setInline(undefined);}}}/>}
        {layer && box && inline!==layer.id && <div aria-hidden="true" className="native-selection" style={{left:percent(box[0])+"%",top:percent(box[1])+"%",width:percent(box[2])+"%",height:percent(box[3])+"%"}}>
          <span className="native-handle" onPointerDown={e=>start(e,layer,true)}/></div>}
      </div>
      <small className="native-hint">{t("双击文字直接修改，拖动对象移动，拖动选框右下角缩放。","Double-click text to edit. Drag to move, or resize from the bottom-right handle.")}</small>
      <div className="native-inspector"><div className="native-layer-list" role="group" aria-label={t("图层","Layers")}>{[...data.objects].reverse().map(o=>
        <button type="button" key={o.id} disabled={blocked} aria-pressed={o.id===selected} onClick={()=>select(o.id)}><small>{kind(o)}</small><span>{edits[o.id]?.text?.split("\n")[0]||o.label}</span></button>)}</div>
      {layer && box && <fieldset className="native-fields" disabled={blocked}><legend>{kind(layer)}</legend>
        {layer.canText && <><label>{t("文字内容","Text content")}<textarea value={edit?.text??layer.text??""} maxLength={32000} rows={3}
          onChange={e=>change(layer.id,{text:e.target.value})}/></label>
          <div className="native-type"><label>{t("字号 (pt)","Size (pt)")}<input key={layer.id+":"+(edit?.fontSize??layer.fontSize??"")} defaultValue={edit?.fontSize??layer.fontSize??""}
            placeholder={t("继承","Auto")} inputMode="decimal" onBlur={e=>{const n=Number(e.target.value);if(n>=1&&n<=400&&n!==(edit?.fontSize??layer.fontSize))change(layer.id,{fontSize:n});}}/></label>
          <div className="native-swatches" role="group" aria-label={t("文字颜色","Text color")}>
          {["#202923","#205341","#3264A8","#B43E47","#FFFFFF"].map(color=><button key={color} type="button" style={{background:color}}
            aria-label={t("文字颜色 ","Text color ")+color} aria-pressed={(edit?.color??layer.color)?.toUpperCase()===color}
            onClick={()=>change(layer.id,{color})}/>)}</div>
          <button type="button" aria-pressed={edit?.bold??layer.bold??false} onClick={()=>change(layer.id,{bold:!(edit?.bold??layer.bold)})}>{t("加粗","Bold")}</button></div></>}
        {layer.cells && <div className="native-cell-list">{layer.cells.map((row,r)=><div key={r}>{row.map((v,c)=>v!==null && <label key={c}>{t(`第 ${r+1} 行 · 第 ${c+1} 列`,`Row ${r+1} · Column ${c+1}`)}
          <textarea rows={1} maxLength={32000} value={cellValue(layer,edit,r,c)} onChange={e=>{
            const cells=(edit?.cells??[]).filter(cell=>cell.row!==r||cell.col!==c);
            change(layer.id,{cells:[...cells,{row:r,col:c,text:e.target.value}]});}}/></label>)}</div>)}</div>}
        {layer.canReplace && <><input ref={upload} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const f=e.target.files?.[0];e.target.value="";if(f)void replace(f,layer.id);}}/>
          <button type="button" onClick={()=>upload.current?.click()}><ImageIcon/>{t("替换图片","Replace image")}</button></>}
        <div className="native-metrics">{metricLabels.map((label,i)=><PercentField key={layer.id+":"+i} label={label} value={box[i]!} disabled={blocked} commit={n=>{
          const next:Box=[...box];next[i]=limit(n,i<2?-5:.005,5);change(layer.id,{box:next});
        }}/>)}</div></fieldset>}</div></>}
    {loading && <p role="status">{t("正在读取页面对象…","Reading slide objects…")}</p>}
    {fault && <div role="alert">{fault} <button type="button" onClick={()=>dirty?setDiscard("reload"):setReload(n=>n+1)}>{t("重载文件","Reload file")}</button></div>}
    {discard ? <div className="native-save"><span>{t("有尚未保存的修改","You have unsaved changes")}</span><button onClick={()=>setDiscard(null)}>{t("继续编辑","Keep editing")}</button>
      <button onClick={()=>{if(discard==="reload"){setDiscard(null);setReload(n=>n+1);}else close();}}>{t("放弃修改","Discard changes")}</button></div>:
      <div className="native-save"><small role="status">{dirty?t("有未保存的修改","Unsaved changes"):message}</small>
      <button disabled={blocked||!history.current.length} onClick={()=>{setEdits(history.current.pop()!);setFault("");}}>{t("撤销","Undo")}</button>
      <button className="primary" disabled={blocked||!dirty} onClick={()=>void save()}>{busy?t("处理中…","Working…"):t("保存修改","Save changes")}</button></div>}
    </div></Modal>;
}
