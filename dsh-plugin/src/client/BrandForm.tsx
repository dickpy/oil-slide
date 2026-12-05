import React, { useState } from "react";
import type { Brand, ReviewAction } from "../shared/review.ts";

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

export function BrandForm({ action, zh, saved, cancel }: { action: ReviewAction; zh: boolean; saved: (b: Brand) => void; cancel: () => void }) {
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
