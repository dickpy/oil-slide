import React, { useRef, useState } from "react";
import type { Brand, LogoPlacement, ReviewAction } from "../shared/review.ts";
import type { Translate } from "./StudioFrame.tsx";
import { ImageIcon, FileOutputIcon } from "./icons.tsx";

const imageTypes = "image/png,image/jpeg,image/webp";
const defaultLogo: LogoPlacement = { corner: "top-right", size: "medium", scope: "all" };
const corners = {
  "top-left": ["左上角", "Top left"], "top-right": ["右上角", "Top right"],
  "bottom-left": ["左下角", "Bottom left"], "bottom-right": ["右下角", "Bottom right"],
} as const;
type Upload = { data: string; preview: string; name: string };
type Reference = { file?: string; name: string; upload?: Upload };

async function loadFile(file: File, t: Translate): Promise<Upload> {
  if (file.size > 3 * 1024 * 1024) throw new Error(t("单个上传文件限 3 MB。较大的 PPTX 可以从工作区导入。", "Uploads are limited to 3 MB each. For a larger PPTX, use a workspace path."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const preview = String(reader.result);
      resolve({ data: preview.slice(preview.indexOf(",") + 1), name: file.name.slice(0, 120), preview });
    };
    reader.onerror = () => reject(new Error(t("无法读取文件，请重新选择。", "Could not read the file. Choose it again.")));
    reader.readAsDataURL(file);
  });
}

function FileTile({ label, hint, accept, multiple, onFiles, thumbnail, disabled }: {
  label: string; hint: string; accept: string; multiple?: boolean; disabled: boolean; thumbnail?: string;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="kit-upload">
    <input hidden ref={input} aria-label={label} type="file" accept={accept} multiple={multiple} onChange={e=>{
      const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onFiles(files);
    }}/>
    <button type="button" className="kit-tile" disabled={disabled} onClick={()=>input.current?.click()}
      onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault(); if (!disabled) onFiles(Array.from(e.dataTransfer.files));}}>
      <span className="kit-icon">{thumbnail ? <img src={thumbnail} alt=""/> : accept === ".pptx" ? <FileOutputIcon size={20}/> : <ImageIcon size={20}/>}</span>
      <span><b>{label}</b><small>{hint}</small></span><span aria-hidden="true">＋</span>
    </button>
  </div>;
}

export function BrandForm({ action, t, initial, ratio = "16:9", apply, saved, cancel }: {
  action: ReviewAction; t: Translate; initial?: Brand; ratio?: string; apply: boolean;
  saved: (b: Brand) => void; cancel: () => void;
}) {
  const [logo, setLogo] = useState<Upload|null>();
  const [template, setTemplate] = useState<Upload|null>();
  const [path, setPath] = useState("");
  const [refs, setRefs] = useState<Reference[]>(initial?.materials ?? []);
  const [placement, setPlacement] = useState(initial?.logoPlacement ?? defaultLogo);
  const [details, setDetails] = useState(Boolean(initial?.colors || initial?.font || initial?.footer));
  const [name, setName] = useState(initial?.name ?? "");
  const [colors, setColors] = useState(initial?.colors ?? "");
  const [font, setFont] = useState(initial?.font ?? "");
  const [footer, setFooter] = useState(initial?.footer ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const thumbnail = logo === undefined ? initial?.logoPreview : logo?.preview;
  const hasLogo = logo === undefined ? initial?.images.includes("logo.png") : Boolean(logo);
  const hasTemplate = Boolean(path || (template === undefined ? initial?.template : template));
  const updatePlacement = <K extends keyof LogoPlacement>(key: K, value: LogoPlacement[K]) => setPlacement(old=>({...old,[key]:value}));
  const width = {small:10,medium:14,large:18}[placement.size];
  const [vertical, horizontal] = placement.corner.split("-");
  async function pick(files: File[], kind: "logo"|"refs"|"template") {
    setError(""); setBusy(true);
    try {
      if (kind === "refs" && files.length + refs.length > 4) throw new Error(t("每套最多 4 张参考图，请先移除不需要的图片。", "A kit holds up to four references. Remove one first."));
      if (kind !== "refs" && files.length !== 1) throw new Error(t("请一次选择一个文件。", "Choose one file at a time."));
      for (const f of files) {
        if (kind === "template" ? !/\.pptx$/i.test(f.name) : !/\.(png|jpe?g|webp)$/i.test(f.name))
          throw new Error(t("文件格式不支持，请按上传区域的说明选择。", "Choose a file in the format shown."));
      }
      const uploads = await Promise.all(files.map(f=>loadFile(f,t)));
      if (kind === "refs") setRefs(old=>[...old,...uploads.map(upload=>({name:upload.name,upload}))]);
      if (kind === "logo") setLogo(uploads[0]);
      if (kind === "template") {setTemplate(uploads[0]); setPath("");}
    } catch (err) {setError(String(err instanceof Error ? err.message : err));}
    finally {setBusy(false);}
  }
  async function save() {
    if (!name.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const result = await action({kind:"save-brand", baseId:initial?.id, name:name.trim(), colors,font,footer,
        logo:logo && {data:logo.data}, logoPlacement:placement,
        template:path.trim()?{path:path.trim()}:template && {data:template.data},
        materials:refs.map(r=>({name:r.name,file:r.file,asset:r.upload && {data:r.upload.data}}))});
      if (!result.brand) throw new Error(t("保存失败，请重试。","Could not save this kit."));
      saved(result.brand);
    } catch (err) {setError(String(err instanceof Error ? err.message : err));}
    finally {setBusy(false);}
  }
  return <form className="kit-form" onSubmit={e=>{e.preventDefault();void save();}}>
    <label className="kit-field">{t("方案名称","Kit name")}<input value={name} maxLength={120} placeholder={t("例如：公司季度经营汇报","e.g. Quarterly business review")} onChange={e=>setName(e.target.value)}/></label>
    <section><h3>{t("企业 Logo","Company logo")}</h3>
      <FileTile label={hasLogo?t("替换 Logo","Replace logo"):t("上传企业 Logo","Upload company logo")} hint={logo?.name ?? t("PNG、JPG 或 WebP · 推荐透明 PNG","PNG, JPG or WebP · Transparent PNG recommended")}
        accept={imageTypes} disabled={busy} thumbnail={thumbnail} onFiles={f=>void pick(f,"logo")}/>
      {hasLogo && <div className="kit-layout">
        <div className="kit-preview-wrap"><div className="kit-preview" style={{aspectRatio:ratio.replace(":"," / ")}}>
          <div className="kit-fake-title"/><div className="kit-fake-copy"/><div className="kit-fake-chart"><i/><i/><i/><i/></div>
          {thumbnail && <img alt={t("Logo 位置预览","Logo placement preview")} style={{[vertical!]:"3%",[horizontal!]:"3%",width:width+"%",height:width/2+"%",objectPosition:horizontal+" "+vertical}} src={thumbnail}/>}
        </div><small>{t("位置预览","Placement preview")} · {ratio}</small></div>
        <div className="kit-options">
          <div role="group" aria-label={t("位置","Position")}><b>{t("位置","Position")}</b><div className="kit-corners">
            {(Object.keys(corners) as LogoPlacement["corner"][]).map(c=><button type="button" key={c} aria-pressed={placement.corner===c}
              onClick={()=>updatePlacement("corner",c)}>{t(corners[c][0],corners[c][1])}</button>)}</div></div>
          <div role="group" aria-label={t("大小","Size")}><b>{t("大小","Size")}</b><div className="kit-segments">
            {(["small","medium","large"] as const).map((v,i)=><button type="button" key={v} aria-pressed={placement.size===v}
              onClick={()=>updatePlacement("size",v)}>{t(["小","标准","大"][i]!,["Small","Medium","Large"][i]!)}</button>)}</div></div>
          <div role="group" aria-label={t("应用页面","Apply to")}><b>{t("应用页面","Apply to")}</b><div className="kit-segments">
            {(["all","cover","body"] as const).map((v,i)=><button type="button" key={v} aria-pressed={placement.scope===v}
              onClick={()=>updatePlacement("scope",v)}>{t(["全部页","仅封面","仅内页"][i]!,["All slides","Cover","Body"][i]!)}</button>)}</div></div>
          <button type="button" className="kit-link" onClick={()=>setLogo(null)}>{t("移除 Logo","Remove logo")}</button>
        </div></div>}
    </section>
    <section><h3>{t("参考素材","Reference materials")}</h3>
      <FileTile label={t("添加参考图片","Add reference images")} hint={t(`产品、场景或风格参考 · ${refs.length}/4 张`,`Product, scene or style references · ${refs.length}/4`)}
        accept={imageTypes} multiple disabled={busy || refs.length>=4} onFiles={f=>void pick(f,"refs")}/>
      {refs.map((r,i)=><div className="kit-file-row" key={i}><ImageIcon/><span>{r.name}</span><button type="button" onClick={()=>setRefs(refs.filter((_,n)=>n!==i))} aria-label={t("移除 ","Remove ")+r.name}>×</button></div>)}
      <FileTile label={hasTemplate ? t("替换参考 PPTX","Replace reference PPTX"):t("导入参考 PPTX","Import reference PPTX")}
        hint={template?.name || path || (hasTemplate?t("已保存参考演示文稿","Saved reference deck"):t("提取主题色、字体和内嵌缩略图","Use theme colors, fonts and the embedded thumbnail"))}
        accept=".pptx" disabled={busy} onFiles={f=>void pick(f,"template")}/>
      {hasTemplate && <button type="button" className="kit-link" onClick={()=>{setTemplate(null);setPath("");}}>{t("移除参考 PPTX","Remove reference PPTX")}</button>}
    </section>
    <button type="button" className="kit-more" aria-expanded={details} onClick={()=>setDetails(!details)}>{t("样式与工作区文件","Style and workspace files")} <span>{details?"−":"＋"}</span></button>
    {details && <div className="kit-details">{([
      [t("品牌色","Brand colors"),colors,setColors],[t("字体","Typeface"),font,setFont],[t("页脚文字","Footer text"),footer,setFooter],
      [t("工作区 PPTX 路径（最大 80 MB）","Workspace PPTX path (up to 80 MB)"),path,setPath],
    ] as const).map(([label,value,set],i)=><label className="kit-field" key={label}>{label}<input value={value} maxLength={i===3?2048:500} onChange={e=>set(e.target.value)}/></label>)}</div>}
    {error && <p role="alert">{error}</p>}
    <div className="kit-footer"><button type="button" disabled={busy} onClick={cancel}>{t("返回","Back")}</button>
      <button className="primary" disabled={busy || !name.trim()}>{apply?t("保存并选用于大纲","Save and select for outline"):t("保存素材方案","Save kit")}</button></div>
  </form>;
}
