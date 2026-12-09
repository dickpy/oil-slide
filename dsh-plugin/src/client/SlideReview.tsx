import React, { useEffect, useRef, useState } from "react";
import type { NativePage } from "../shared/review.ts";
import type { DeckSlideInfo } from "../shared/types.ts";
import { EditableComparison, type ComparisonMode } from "./EditableComparison.tsx";
import { NativeEditor } from "./NativeEditor.tsx";
import { FeedbackForm, ReviewImage } from "./ReviewControls.tsx";
import { RegionReview } from "./RegionReview.tsx";
import { Badge, folio, Footer, Intro, Modal, Panel, type StageProps } from "./StudioFrame.tsx";

export function SlideReview(props: StageProps & { step: 3|4; page: number; onPage: (n:number)=>void; enterEditable:()=>void }) {
  const {step,page,onPage,deck,face,workspaceRoot,locale,t,action,request,open}=props;
  const w=deck.workflow;
  const native=step===4;
  const [compareMode, setCompareMode] = useState<ComparisonMode>("split");
  const [split, setSplit] = useState(50);
  const [tool,setTool]=useState<"edit"|"region"|"zoom"|"history"|"native-edit"|null>(null);
  const [renderNote,setRenderNote]=useState("");
  const latestRender=useRef("");
  const [restyle,setRestyle]=useState(false);
  const [object,setObject]=useState(-1);
  const [inspection,setInspection]=useState<{key:string; data?:NativePage; error?:string}>();
  const [sending,setSending]=useState(false);
  const [conversionError,setConversionError]=useState("");
  const convertLock=useRef(false);
  const [sent,setSent]=useState("");
  const [attempt,retry]=useState(0);
  const revision=w.deckRevision??1;
  const total=w.outline.length;
  const original=deck.slides.find(s=>s.slideNumber===page);
  const rendered=w.editableSlides?.find(s=>s.slideNumber===page);
  const canRevise=["image_ready","editable_ready"].includes(w.stage) && !w.regionProposal;
  const hasBase=!!w.editablePptxRelPath || !!w.previousDownloads?.some(d=>d.editable);
  const fileKey=JSON.stringify([w.stage,revision,w.editablePptxRelPath,w.editableSlides?.[0]?.mtimeMs,deck.updatedAt]);
  const inspectKey=fileKey+":"+page+":"+attempt;
  useEffect(()=>{
    if (!native || !hasBase) return;
    let live=true;
    action({kind:"inspect-native",number:page}).then(r=>{
      if (!r.native) throw new Error(t("请重新加载插件后重试。","Reload the plugin and retry."));
      if(live)setInspection({key:inspectKey,data:r.native});
    }).catch(e=>{if(live)setInspection({key:inspectKey,error:String(e)});});
    return ()=>{live=false;};
  },[action,native,hasBase,inspectKey,page,locale]);
  useEffect(()=>{setTool(old=>old==="zoom"?"zoom":null);setObject(-1);setRestyle(false);latestRender.current="";setRenderNote("");},[page,step]);
  const info=inspection?.key===inspectKey?inspection:undefined;
  const data=info?.data;
  const changed=data?.changed;
  const filePath=(p:string)=>deck.relPath==="."?p:deck.relPath+"/"+p;
  const nativePath=data ? (data.preview && filePath(data.preview)) : rendered?.relPath;
  const download=w.editablePptxRelPath ?? (data?.file && filePath(data.file));
  const image=(s:DeckSlideInfo,thumb=false)=><ReviewImage face={face} workspaceRoot={workspaceRoot} path={s.relPath} stamp={s.mtimeMs} thumb={thumb} label={t("第 ","Slide ")+s.slideNumber+t(" 页","")}/>;
  const updated=!!changed?.includes(page);
  const pending=sent===fileKey;
  const convert=async(number?:number)=>{
    if(convertLock.current||sending||pending)return;
    convertLock.current=true;setSending(true);setConversionError("");
    try {
      const msg=w.stage==="converting"?t("继续当前可编辑转换，从已有进度继续。","Resume the existing editable conversion."):
        t("我确认图片成稿。使用 ","I approve the image deck. Run ")+(number?"approve-images --number "+number:"approve-images")+
        t("，执行 editable-prepare，仅重建计划中的页面，最后 editable-finalize 并尝试生成可编辑预览。保留原有其他页及纯图版。",
        ", then editable-prepare. Rebuild only planned slides, finalize and render the editable preview. Keep untouched slides and image PPTX.");
      if(!await request(msg,false,undefined,true)) throw new Error(t("未提交转换请求，请检查当前会话后重试。","The conversion request was not submitted. Check the conversation and retry."));
      setSent(fileKey);
    } catch(e) {setConversionError(String(e));}
    finally {convertLock.current=false;setSending(false);}
  };
  const waitingForInspection = hasBase && !info;
  const missingPreview = waitingForInspection
    ? t("正在检查可编辑预览…", "Checking the editable preview…")
    : hasBase ? t("暂无可编辑版渲染预览", "Editable preview has not been rendered")
      : t("这份演示文稿还没有可编辑版", "No editable version yet");
  const editablePreview = <EditableComparison
    face={face} workspaceRoot={workspaceRoot} t={t}
    original={original && { path: original.relPath, stamp: original.mtimeMs }}
    editable={nativePath ? { path: nativePath, stamp: rendered?.mtimeMs ?? 0 } : undefined}
    mode={compareMode} onMode={setCompareMode} split={split} onSplit={setSplit}
    object={object >= 0 ? data?.objects[object] : undefined}
    missingPreview={missingPreview}
    renderPreview={w.editablePptxRelPath && !waitingForInspection ? () => void request(t(
      "请使用 preview-editable 为当前 PPTX 生成预览，再刷新面板。",
      "Run preview-editable on this PPTX, then refresh.",
    )) : undefined}
  />;
  const blocked=sending||pending||!!w.regionProposal;
  const thumbTitle=(n:number)=>w.outline[n-1]?.title ?? "";
  const nav=<div className="group pagenav"><button aria-label={t("上一页","Previous slide")} disabled={page<=1} onClick={()=>onPage(page-1)}>‹</button>
    <span>{folio(page)} / {folio(total)}</span><button aria-label={t("下一页","Next slide")} disabled={page>=total} onClick={()=>onPage(page+1)}>›</button></div>;
  return <><main><Intro project={deck.name} step={step} title={native?t("检查可编辑版","Inspect editable deck"):t("逐页审阅成稿","Review finished slides")}
    hint={native?t("对照原图检查文字和图形，原图修改后可以按页更新。","Compare native objects with the image and update changed slides individually."):
      t("在右侧直接翻页，圈出要改的位置，或者给整页提意见。","Review each slide here. Select an area or give feedback on the whole slide.")}>
    <Badge tone="gray">{total} {t("页","slides")}</Badge></Intro>
    <div className="work slide-review-work"><Panel title={native?t("页面状态","Page status"):t("成稿页面","Slides")} meta={<Badge tone="gray">v{revision}</Badge>}>
      <div className="leftinner">{w.outline.map((p,i)=>{const n=i+1;const s=deck.slides.find(a=>a.slideNumber===n);return <button key={n} aria-current={n===page?"page":undefined}
        className={"listbtn "+(native?"":"previewThumb ")+(page===n?"active":"")} onClick={()=>onPage(n)}>
        {!native && (s?image(s,true):<span className="thumb-empty">{folio(n)}</span>)}<span className="label"><span className="num">{folio(n)}</span> {p.title}</span>
        {native && <Badge tone={changed?.includes(n)&&hasBase?"warn":"gray"}>{!hasBase?t("待转换","Pending"):!changed?t("核对中","Checking"):
          changed.includes(n)?t("待更新","Changed"):t("已转换","Ready")}</Badge>}</button>;})}</div></Panel>
      <section className="panel stageside"><div className="phead"><strong>{thumbTitle(page)}</strong>{nav}</div>
      {native ? editablePreview : <div className="stagebody review-body">
        {original ? <RegionReview workflow={w} deck={deck.relPath} {...{face,workspaceRoot,locale,action,page}} drawing={tool==="region"}
          stop={()=>setTool(null)} original={image(original)} jump={onPage}/>:<p>{t("等待这一页生成","Waiting for this slide")}</p>}
      </div>}
      <div className="stagefoot">{native && w.stage==="editable_ready" && <button className="primary" onClick={()=>setTool("native-edit")}>{t("编辑本页","Edit this slide")}</button>}<button disabled={!original && !(native && nativePath)} onClick={()=>setTool("zoom")}>{t("放大","Enlarge")}</button>
        <div className="group"><button disabled={!w.previousDownloads?.length} onClick={()=>setTool("history")}>{t("历史版本","History")}</button>
          {!native && <><button disabled={!canRevise||!original} aria-pressed={tool==="region"} onClick={()=>setTool(tool==="region"?null:"region")}>{t("圈选修改","Edit region")}</button>
            <button disabled={!canRevise||!original} onClick={()=>setTool(tool==="edit"?null:"edit")}>{t("修改整页","Revise slide")}</button></>}</div></div>
      {!native && tool==="edit" && <FeedbackForm locale={locale} onCancel={()=>setTool(null)} onSend={feedback=>request(
        t("请修改本页并重新导出纯图 PPTX。","Revise this slide and export the image PPTX. ")+
        " revise-pages --revision "+revision+" --number "+page+(restyle?" --restyle":"")+" --feedback "+JSON.stringify(feedback))}>
        {w.samplePage===page && <select value={String(restyle)} onChange={e=>setRestyle(e.target.value==="true")}><option value="false">{t("只改这一页","This slide only")}</option><option value="true">{t("同步调整整套风格","Restyle all slides")}</option></select>}</FeedbackForm>}
      {native && renderNote && <p role="status" className="native-render-note">{renderNote}</p>}
      {native && <div className="layers">{info?.error && <p role="alert">{info.error} <button onClick={()=>retry(a=>a+1)}>{t("重试","Retry")}</button></p>}
        {data?.file && <details open key={page}><summary>{t("页面对象","Slide objects")} · {data.objects.length}</summary>
          <div className="object-list">{data.objects.map((o,i)=><button aria-pressed={object===i} className={object===i?"active":""} key={i} onClick={()=>{setObject(object===i?-1:i);setCompareMode("editable");}}>
            <span>{o.label}</span><small>{{text:t("文字","Text"),image:t("图片","Image"),table:t("表格","Table"),shape:t("形状","Shape")}[o.kind]}</small></button>)}</div></details>}
        {updated && <div className="sync-row"><Badge tone="warn">{t("原图已更新","Source changed")}</Badge><button disabled={blocked||w.stage==="converting"} onClick={()=>void convert(page)}>{t("只更新这一页","Update just this slide")}</button></div>}</div>}
      </section></div></main>
    {conversionError&&<div className="project-action-error" role="alert">{conversionError}</div>}
    <Footer status={sending?t("正在提交转换…","Submitting conversion…"):pending?t("转换请求已发送","Conversion requested"):w.stage==="converting"?t("正在转换可编辑版","Converting editable deck"):native?
      (hasBase?(changed?.length?t("有页面待更新","Changes pending"):t("检查可编辑文件","Review editable file")):t("可编辑转换为可选步骤","Editable conversion is optional")):
      (w.imagePptxRelPath?t("纯图版已生成","Image PPTX ready"):t("成稿生成中","Producing slides"))}
      hint={!native && !w.imagePptxRelPath?w.produced+" / "+total+t(" 页已生成"," slides ready"):native?t("可在面板内编辑，保存后下载新版 PPTX。","Edit here, save changes and download the updated PPTX."):t("满意后可直接下载纯图版。","Download the image deck when ready.")}>
      {!native && w.imagePptxRelPath && <><button onClick={()=>open(w.imagePptxRelPath!)}>{t("下载纯图 PPTX","Download image PPTX")}</button>
        {w.stage==="image_ready"&&!hasBase&&<button className="primary" disabled={blocked} onClick={()=>void convert()}>
          {sending?t("正在提交…","Submitting…"):pending?t("已请求转换","Conversion requested"):conversionError?t("重试转换","Retry conversion"):t("生成可编辑版","Generate editable version")}</button>}
        {hasBase&&<button onClick={props.enterEditable}>{t("查看可编辑版","View editable version")}</button>}</>}
      {native && <>{download && <button className="primary" onClick={()=>open(download)}>{t("下载可编辑 PPTX","Download editable PPTX")}</button>}
        {(!hasBase || !!changed?.length || w.stage==="converting") && <button className={download?"":"primary"} disabled={blocked} onClick={()=>void convert()}>
          {w.stage==="converting"?t("继续转换","Resume conversion"):hasBase?t("更新全部变更页","Update changed slides"):t("生成可编辑 PPTX","Generate editable PPTX")}</button>}</>}</Footer>
    {tool==="native-edit" && <NativeEditor page={page} action={action} t={t} close={()=>setTool(null)} onSaved={version=>{
      latestRender.current=version;retry(n=>n+1);setRenderNote(t("PPTX 已保存，正在更新页面预览…","Saved to PPTX. Updating the preview…"));
      void action({kind:"render-native",number:page,version}).then(()=>{if(latestRender.current===version){retry(n=>n+1);setRenderNote("");}})
        .catch(()=>{if(latestRender.current===version)setRenderNote(t("PPTX 已保存。精确预览需要本机渲染器，可继续在对象画布编辑。","PPTX saved. The exact preview needs a local renderer. You can continue editing the object layout."));});
    }}/>}
    {tool==="zoom" && <Modal wide title={thumbTitle(page)} close={()=>setTool(null)}>{native ? editablePreview : original && image(original)}{nav}</Modal>}
    {tool==="history" && <Modal title={t("历史成稿","Previous exports")} close={()=>setTool(null)}>{w.previousDownloads?.map(h=><div className="brand-row" key={h.revision}><b>v{h.revision}</b>
      <button onClick={()=>open(h.image)}>{t("纯图 PPTX","Image PPTX")}</button>{h.editable && <button onClick={()=>open(h.editable!)}>{t("可编辑 PPTX","Editable PPTX")}</button>}</div>)}</Modal>}</>;
}
