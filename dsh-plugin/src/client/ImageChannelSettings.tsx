import React, { useEffect, useState } from "react";
import type { ImageChannelSettings as Settings } from "../shared/types.ts";
import type { UiLocale } from "./i18n.ts";
import type { OilSlideClientFace } from "./rpc.ts";

export function ImageChannelSettings({ face, locale, onClose, onSaved }: {
  face: Pick<OilSlideClientFace, "getImageChannel" | "saveImageChannel">; locale: UiLocale; onClose: () => void; onSaved: () => void;
}) {
  const zh = locale === "zh";
  const [saved, setSaved] = useState<Settings>();
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    face.getImageChannel().then(value => {
      if (active) { setSaved(value); setUrl(value.baseUrl); setModel(value.model); }
    }).catch(err => { if (active) setError(String(err.message ?? err)); });
    return () => { active = false; };
  }, [face]);
  const keepKey = saved?.hasKey && !clearKey && url.trim().replace(/\/+$/, "") === saved.baseUrl;
  return <form className="os-channel-form" onSubmit={async event => {
    event.preventDefault();
    if (busy || !saved) return;
    setBusy(true); setError("");
    try {
      await face.saveImageChannel({baseUrl: url.trim(), model: model.trim(),
        ...(key.trim() || clearKey ? {apiKey: key.trim()} : {})});
      onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }}>
    <h3>{zh ? "生图渠道设置" : "Image API settings"}</h3>
    <p>{zh ? "设计稿、成稿和补图均使用此渠道，费用按渠道规则结算。" : "Designs, final slides and reconstruction assets use this provider and its billing."}</p>
    {saved?.fromEnv && <p>{zh ? "当前使用环境变量。保存后以这里的设置为准，请重新填写所需密钥。" : "Environment settings are active. Saving replaces them; enter the key your provider requires."}</p>}
    <label>Base URL<input type="url" required value={url} placeholder="https://gateway.example.com/v1" onChange={e => setUrl(e.target.value)} /></label>
    <label>{zh ? "生图模型名" : "Image model"}<input required value={model} placeholder="gpt-image-2" onChange={e => setModel(e.target.value)} /></label>
    <label>API Key<input type="password" autoComplete="new-password" value={key} onChange={e => {setKey(e.target.value); setClearKey(false);}}
      placeholder={keepKey ? (zh ? "已保存，留空沿用" : "Saved; leave blank to keep") : (zh ? "免鉴权渠道可留空" : "Optional for keyless providers")} /></label>
    {saved?.hasKey && <label className="os-channel-check"><input type="checkbox" checked={clearKey} onChange={e => {setClearKey(e.target.checked); setKey("");}} />{zh ? "清除已保存的密钥" : "Remove saved key"}</label>}
    {error && <p role="alert">{error}</p>}
    <div className="os-workflow-actions"><button className="os-btn-primary os-btn-sm" type="submit" disabled={busy || !saved || !url.trim() || !model.trim()}>{zh ? "保存渠道" : "Save channel"}</button>
    <button className="os-btn-surface os-btn-sm" type="button" disabled={busy} onClick={onClose}>{zh ? "关闭" : "Close"}</button></div>
  </form>;
}
