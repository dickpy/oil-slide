import React, { useEffect, useRef, useState } from "react";
import type { PresentationLayout, ProjectImage, ReviewAction } from "../shared/review.ts";
import { Badge, Modal, type Translate } from "./StudioFrame.tsx";

export const MAX_MATERIAL_IMAGES = 8;
export function emptyLayout(): PresentationLayout {
  return {headerEnabled:false,logoEnabled:false,logoId:null,materialIds:[]};
}

async function upload(file: File, action: ReviewAction, t: Translate) {
  if (!/\.(png|jpe?g|webp)$/i.test(file.name) || file.size > 3*1024*1024) {
    throw new Error(t("请选择不超过 3 MB 的 PNG、JPG 或 WebP 图片。","Choose a PNG, JPG or WebP image under 3 MB."));
  }
  const data = await new Promise<string>((resolve,reject)=>{
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(t("无法读取图片","Could not read image")));
    reader.onload = () => {
      const payload = String(reader.result).split(",",2)[1];
      if (payload) resolve(payload);
      else reject(new Error(t("图片内容为空","Empty image")));
    };
    reader.readAsDataURL(file);
  });
  const result = await action({kind:"upload-project-image",name:file.name.slice(0,120),data});
  if (!result.image) throw new Error(t("没有收到上传结果","No upload result returned"));
  return result.image;
}

type Props = {action: ReviewAction; t: Translate; value: PresentationLayout; change: (v: PresentationLayout)=>void;
  disabled: boolean; onBusy: (busy:boolean)=>void; legacy: boolean};
const accept = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";

function MaterialPicker({action,t,current,apply,close,cached,put,onBusy}:{
  action:ReviewAction; t:Translate; current:string[]; apply:(ids:string[])=>void; close:()=>void;
  cached:Record<string,ProjectImage>; put:(images:ProjectImage[])=>void; onBusy:(busy:boolean)=>void;
}) {
  const [choice,select] = useState(current);
  const [offset,setOffset] = useState(0);
  const [next,setNext] = useState<number|null>(null);
  const [items,setItems] = useState<ProjectImage[]>([]);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [fault,setFault] = useState("");
  const [attempt,retry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const actions=useRef({action,put});actions.current={action,put};
  useEffect(()=>{
    let live=true; setLoading(true);
    actions.current.action({kind:"project-images",offset}).then(r=>{
      if(!live)return;
      setItems(r.images??[]);setNext(r.nextOffset??null);actions.current.put(r.images??[]);
    }).catch(e=>{if(live)setFault(String(e));}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[offset,attempt]);
  async function add(files: File[]) {
    if(busy || !files.length)return;
    setFault(""); setBusy(true); onBusy(true);
    try {
      const remaining=MAX_MATERIAL_IMAGES-choice.length;
      const added:ProjectImage[]=[]; const failures:string[]=[];
      for(const f of files.slice(0,Math.max(remaining,0))) {
        try { added.push(await upload(f,action,t)); } catch(e) { failures.push(f.name+"： "+String(e)); }
      }
      if(added.length) {
        put(added); select(old=>Array.from(new Set([...old,...added.map(img=>img.id)])).slice(0,MAX_MATERIAL_IMAGES));
        setItems(old=>[...new Map([...added,...old].map(img=>[img.id,img])).values()]);
      }
      if(files.length > remaining) failures.push(t("超过剩余可选数量的图片未上传。","Files beyond the selection limit were not uploaded."));
      setFault(failures.join("\n"));
    } finally {setBusy(false);onBusy(false);}
  }
  const shown=[...new Map([...(offset===0?choice.flatMap(id=>cached[id]?[cached[id]!]:[]):[]),...items].map(img=>[img.id,img])).values()];
  return <Modal wide title={t("选择素材图片","Choose reference images")} close={()=>{if(!busy)close();}}>
    <div className="project-picker">
      <div className="project-picker-head"><p>{t("可混选已保存的图片和本地上传的图片。仅作为这份 PPT 的内容参考。","Choose saved or new images as references for this presentation.")}</p>
        <button type="button" disabled={busy||choice.length>=MAX_MATERIAL_IMAGES} onClick={()=>input.current?.click()}>＋ {t("上传图片","Upload images")}</button>
        <input type="file" hidden ref={input} accept={accept} multiple onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";void add(files);}}/>
      </div>
      {fault&&<p className="project-error" role="alert">{fault} {!items.length&&!busy&&<button type="button" onClick={()=>{setFault("");retry(n=>n+1);}}>{t("重试","Retry")}</button>}</p>}
      {loading?<p role="status">{t("正在载入素材…","Loading images…")}</p>:!shown.length&&!fault?<div className="project-picker-empty">{t("素材库还是空的。上传几张图片，之后可以重复选用。","Your library is empty. Upload images to reuse in future decks.")}</div>:null}
      <div className="project-picker-grid">{shown.map(img=><button type="button" key={img.id} aria-pressed={choice.includes(img.id)}
        title={img.name} disabled={busy||choice.length>=MAX_MATERIAL_IMAGES&&!choice.includes(img.id)}
        onClick={()=>select(old=>old.includes(img.id)?old.filter(id=>id!==img.id):[...old,img.id])}>
        <img src={img.preview} alt=""/><span>{img.name}</span><i aria-hidden="true">{choice.includes(img.id)?"✓":""}</i></button>)}</div>
      <div className="project-picker-foot"><span role="status">{busy?t("正在上传…","Uploading…"):t(`已选 ${choice.length} / ${MAX_MATERIAL_IMAGES} 张`,`Selected ${choice.length} / ${MAX_MATERIAL_IMAGES}`)}</span>
        {(offset>0||next!=null)&&<div className="group"><button type="button" disabled={busy||loading||offset===0} onClick={()=>setOffset(n=>Math.max(0,n-24))}>{t("上一页","Previous")}</button>
        <button type="button" disabled={busy||loading||next==null} onClick={()=>setOffset(next??0)}>{t("下一页","Next")}</button></div>}
        <button type="button" className="primary" disabled={busy} onClick={()=>apply(choice)}>{t("使用选中的素材","Use selected images")}</button></div>
    </div>
  </Modal>;
}
export function ProjectMaterials({action,t,value,change,disabled,onBusy,legacy}:Props) {
  const [open,setOpen] = useState(false);
  const [items,setItems] = useState<Record<string,ProjectImage>>({});
  const [fault,setFault] = useState("");
  const [uploading,setUploading] = useState(false);
  const input=useRef<HTMLInputElement>(null);
  const live=useRef(true); useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  const current=useRef(value); current.current=value;
  const actions=useRef(action); actions.current=action;
  const remember=(images:ProjectImage[])=>setItems(old=>({...old,...Object.fromEntries(images.map(x=>[x.id,x]))}));
  const ids=JSON.stringify(Array.from(new Set([...value.materialIds,...(value.logoId?[value.logoId]:[])])));
  useEffect(()=>{
    let active=true; const selected=JSON.parse(ids) as string[];
    if(!selected.length)return;
    actions.current({kind:"project-images",selected}).then(r=>{if(active)remember(r.images??[]);}).catch(()=>{});
    return ()=>{active=false;};
  },[ids]);
  async function logo(file:File) {
    setFault("");setUploading(true);onBusy(true);
    try{
      const item=await upload(file,action,t);
      if(!live.current)return;
      remember([item]);change({...current.current,logoId:item.id,logoEnabled:true});
    }catch(e){if(live.current)setFault(String(e));}
    finally{if(live.current){setUploading(false);onBusy(false);}}
  }
  const row=(title:string,detail:string,on:boolean,flip:()=>void)=><div className="project-switch-row">
    <div><b>{title}</b><small>{detail}</small></div>
    <button type="button" role="switch" aria-label={title} aria-checked={on} disabled={disabled||uploading} onClick={flip}><i/></button>
  </div>;
  return <section className="project-options" aria-label={t("整套 PPT 设置","Presentation settings")}>
    <div className="project-options-title"><strong>{t("整套 PPT 设置","Presentation settings")}</strong><Badge tone="gray">{t("可选","Optional")}</Badge></div>
    <div className="project-material-line"><div><b>{t("素材图片","Reference images")}</b><small>{t("多选素材库图片，也可上传本地图片","Select multiple saved images or upload new ones")}</small></div>
      <button type="button" disabled={disabled} onClick={()=>setOpen(true)}>{value.materialIds.length?t(`管理 ${value.materialIds.length} 张`,`Manage ${value.materialIds.length}`):t("选择 / 上传","Choose / upload")}</button></div>
    {value.materialIds.length>0&&<div className="project-material-strip">{value.materialIds.map((id,k)=><div key={id} title={items[id]?.name}>
      {items[id]?<img src={items[id]!.preview} alt=""/>:<span>{k+1}</span>}
      <button type="button" disabled={disabled} aria-label={t("移除素材 ","Remove image ")+(items[id]?.name??k+1)}
        onClick={()=>change({...value,materialIds:value.materialIds.filter(x=>x!==id)})}>×</button></div>)}</div>}
    <div className="project-layout">
      {row(t("固定页眉","Fixed header"),t("每页顶部预留同一高度的空白区","Reserve the same band at the top of each slide"),value.headerEnabled,()=>change({...value,headerEnabled:!value.headerEnabled}))}
      {row(t("右上角企业 Logo","Company logo"),t("每页右上角使用上传的原图","Place the uploaded image at the top right on each slide"),value.logoEnabled,()=>change({...value,logoEnabled:!value.logoEnabled}))}
      {(value.logoEnabled||value.logoId)&&<div className="project-logo-row">
        {value.logoId&&items[value.logoId]&&<img src={items[value.logoId]!.preview} alt="Logo"/>}
        <button type="button" disabled={disabled||uploading} onClick={()=>input.current?.click()}>{uploading?t("上传中…","Uploading…"):value.logoId?t("更换 Logo","Replace logo"):t("上传 Logo","Upload logo")}</button>
        {value.logoId&&<button type="button" className="ghost" disabled={disabled||uploading}
          onClick={()=>change({...value,logoId:null,logoEnabled:false})}>{t("移除","Remove")}</button>}
      </div>}
      <input type="file" hidden ref={input} accept={accept} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void logo(file);}}/>
      {fault&&<p className="project-error" role="alert">{fault}</p>}
      {value.logoEnabled&&!value.logoId&&!uploading&&<p className="project-error">{t("请上传 Logo，或关闭此选项。","Upload a logo or turn off this option.")}</p>}
      {legacy&&<p className="project-legacy">{t("此项目有旧素材方案。出稿前修改本区任一选项，将改用新的项目设置；原有素材不会删除。","This project has legacy materials. Changing these settings opts in to the new layout without deleting old assets.")}</p>}
    </div>
    {open&&<MaterialPicker {...{action,t,onBusy}} current={value.materialIds} cached={items} put={remember} close={()=>setOpen(false)}
      apply={materialIds=>{change({...current.current,materialIds});setOpen(false);}}/>}
  </section>;
}
