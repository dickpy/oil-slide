import React, { useEffect, useState } from "react";
import type {
  ImageChannel, ImageChannelSettings as Settings, ImageChannelUpdate, ImageModelDiscovery, ImageModelRef,
} from "../shared/types.ts";
import type { UiLocale } from "./i18n.ts";
import type { OilSlideClientFace } from "./rpc.ts";

type ChannelFace = Pick<OilSlideClientFace, "getImageChannels" | "saveImageChannels" | "discoverImageModels">;
type Translate = (zh: string, en: string) => string;

function sameRoute(a: ImageModelRef, b: ImageModelRef) {
  return a.channelId === b.channelId && a.model === b.model;
}

function ChannelEditor({ channel, face, t, onSave, onBack }: {
  channel: ImageChannel | null;
  face: ChannelFace;
  t: Translate;
  onSave: (channel: ImageChannelUpdate) => Promise<void>;
  onBack: () => void;
}) {
  const [id] = useState(() => channel?.id ?? "channel-" + crypto.getRandomValues(new Uint32Array(2)).join("-"));
  const [name, setName] = useState(channel?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(channel?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [models, setModels] = useState(channel?.models ?? []);
  const [catalog, setCatalog] = useState<ImageModelDiscovery>();
  const [visibleCount, setVisibleCount] = useState(100);
  const [imagesOnly, setImagesOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState<"detect" | "save">();
  const [error, setError] = useState("");
  const connection = {id, baseUrl: baseUrl.trim(), apiKey: removeKey ? "" : apiKey.trim() || undefined};
  const keepKey = channel?.hasKey && !removeKey && baseUrl.trim().replace(/\/+$/, "") === channel.baseUrl.replace(/\/+$/, "");
  const toggleModel = (id: string) => setModels(current =>
    current.includes(id) ? current.filter(model => model !== id) : [...current, id]);
  const allModels = catalog?.models ?? [];
  const imageCount = allModels.filter(model => model.imageHint).length;
  const matches = allModels.filter(model => (!imagesOnly || model.imageHint) &&
    model.id.toLowerCase().includes(search.trim().toLowerCase()));
  const addManual = () => {
    const model = manual.trim();
    if (model && !models.includes(model)) setModels(current => [...current, model]);
    setManual("");
  };
  async function detect() {
    setBusy("detect");
    setError("");
    setCatalog(undefined);
    try {
      const result = await face.discoverImageModels(connection);
      setSearch("");
      setVisibleCount(100);
      setImagesOnly(result.models.some(model => model.imageHint));
      setCatalog(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(undefined);
    }
  }

  return <form className="os-image-editor" onSubmit={async event => {
    event.preventDefault();
    if (busy || !connection.baseUrl) return;
    setBusy("save");
    setError("");
    try {
      await onSave({...connection, name: name.trim() || new URL(connection.baseUrl).host, models});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(undefined);
    }
  }}>
    <fieldset className="os-image-card" disabled={Boolean(busy)}>
      <h4>{t("连接信息", "Connection")}</h4>
      <label>{t("渠道名称", "Provider name")}
        <input value={name} maxLength={80} placeholder={t("例如 公司网关", "e.g. Company gateway")} onChange={e => setName(e.target.value)} />
      </label>
      <label>{t("API 根地址", "API base URL")}
        <input required type="url" value={baseUrl} maxLength={2048} placeholder="https://gateway.example.com/v1"
          onChange={e => { setBaseUrl(e.target.value); setCatalog(undefined); }} />
      </label>
      <label>API Key
        <input type="password" autoComplete="new-password" value={apiKey} maxLength={8192}
          placeholder={keepKey ? t("已保存，留空沿用", "Saved. Leave blank to keep.") : t("免鉴权渠道可留空", "Optional for keyless providers")}
          onChange={e => { setApiKey(e.target.value); setRemoveKey(false); setCatalog(undefined); }} />
      </label>
      {keepKey || removeKey ? <label className="os-image-checkbox">
        <input type="checkbox" checked={removeKey} onChange={e => {
          setRemoveKey(e.target.checked); setApiKey(""); setCatalog(undefined);
        }} />
        {t("清除已保存的密钥", "Remove saved key")}
      </label> : null}
      <div className="os-image-detect">
        <button type="button" className="os-btn-primary os-btn-sm" disabled={!connection.baseUrl} onClick={() => void detect()}>
          {busy === "detect" ? t("检测中…", "Detecting…") : t("检测模型", "Detect models")}
        </button>
        <span>{t("读取模型列表，无生图请求。", "Lists models without generating an image.")}</span>
      </div>
    </fieldset>

    <fieldset className="os-image-card" disabled={Boolean(busy)}>
      <h4>{t("添加生图模型", "Add image models")}</h4>
      {catalog && <div className="os-image-catalog">
        <p role="status">{t(`渠道返回 ${allModels.length} 个模型，其中 ${imageCount} 个是生图候选。`, `The provider listed ${allModels.length} models, including ${imageCount} image candidates.`)}</p>
        {allModels.length > 0 && <>
          <div className="os-image-model-tools">
            {imageCount > 0 && imageCount < allModels.length && <label>
              {t("显示范围", "Show")}
              <select value={imagesOnly ? "images" : "all"} onChange={e => { setImagesOnly(e.target.value === "images"); setVisibleCount(100); }}>
                <option value="images">{t("生图候选", "Image candidates")}</option>
                <option value="all">{t("全部模型", "All models")}</option>
              </select>
            </label>}
            <input type="search" aria-label={t("搜索模型", "Search models")} placeholder={t("搜索模型", "Search models")} value={search} onChange={e => { setSearch(e.target.value); setVisibleCount(100); }} />
          </div>
          <div className="os-image-model-list">
            {matches.slice(0, visibleCount).map(model => <label className="os-image-checkbox" key={model.id}>
              <input type="checkbox" checked={models.includes(model.id)} onChange={() => toggleModel(model.id)} />
              <span>{model.id}</span>
              {model.imageHint && <span className="os-image-badge">{t("可能支持生图", "Likely image")}</span>}
            </label>)}
            {matches.length === 0 && <p>{t("没有匹配的模型。", "No matching models.")}</p>}
            {matches.length > visibleCount && <button type="button" className="os-btn-surface os-btn-sm"
              onClick={() => setVisibleCount(count => count + 100)}>
              {t(`显示更多（剩余 ${matches.length - visibleCount}）`, `Show more (${matches.length - visibleCount} remaining)`)}
            </button>}
          </div>
          {allModels.some(model => model.imageHint) && <p>{t("生图能力根据渠道信息和模型名推测，以实际调用为准。", "Image support is inferred from the listing. Actual generation verifies it.")}</p>}
        </>}
      </div>}
      <div className="os-image-model-tools">
        <input aria-label={t("手动输入模型名", "Enter model ID manually")} placeholder={t("手动输入模型名", "Enter model ID manually")}
          maxLength={256} value={manual} onChange={e => setManual(e.target.value)} onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); addManual(); }
          }} />
        <button type="button" className="os-btn-surface os-btn-sm" disabled={!manual.trim()} onClick={addManual}>{t("添加", "Add")}</button>
      </div>
      {models.length > 0 && <ul className="os-image-chips">
        {models.map(model => <li key={model}><span>{model}</span>
          <button type="button" aria-label={t(`移除 ${model}`, `Remove ${model}`)} onClick={() => toggleModel(model)}>×</button>
        </li>)}
      </ul>}
    </fieldset>
    {error && <p className="os-image-error" role="alert">{error}</p>}
    <footer className="os-image-actions">
      <button type="button" className="os-btn-surface os-btn-sm" disabled={Boolean(busy)} onClick={onBack}>{t("返回", "Back")}</button>
      <button type="submit" className="os-btn-primary os-btn-sm" disabled={Boolean(busy) || !connection.baseUrl}>{t("保存渠道", "Save provider")}</button>
    </footer>
  </form>;
}

export function ImageChannelSettings({ face, locale, onClose, onSaved }: {
  face: ChannelFace; locale: UiLocale; onClose: () => void; onSaved: () => void;
}) {
  const t: Translate = (zh, en) => locale === "zh" ? zh : en;
  const [settings, setSettings] = useState<Settings>();
  const [editing, setEditing] = useState<ImageChannel | null>();
  const [confirmRemove, setConfirmRemove] = useState<string>();
  const [routeChoice, setRouteChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    face.getImageChannels().then(value => {
      if (active) setSettings(value);
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : String(err));
    });
    return () => { active = false; };
  }, [face]);

  async function save(channels: ImageChannelUpdate[], routes: ImageModelRef[]) {
    if (!settings || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await face.saveImageChannels({revision: settings.revision, channels, routes});
      setSettings(updated);
      setEditing(undefined);
      setConfirmRemove(undefined);
      setRouteChoice("");
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  const channels = settings?.channels ?? [];
  const routes = settings?.routes ?? [];
  const candidates = channels.flatMap(channel => channel.models.map(model => ({channelId: channel.id, model, name: channel.name})))
    .filter(candidate => !routes.some(route => sameRoute(route, candidate)));
  function saveRoutes(updated: ImageModelRef[]) {
    void save(channels, updated).catch(err => setError(err instanceof Error ? err.message : String(err)));
  }

  function addRoute(makeDefault: boolean) {
    const candidate = candidates[Number(routeChoice)];
    if (!candidate) return;
    const route = {channelId: candidate.channelId, model: candidate.model};
    saveRoutes(makeDefault ? [route, ...routes] : [...routes, route]);
  }

  return <section className="os-image-settings" aria-label={t("生图设置", "Image settings")}>
    <header className="os-image-heading">
      <div>
        <h3>{editing === undefined ? t("生图设置", "Image settings") :
          editing ? t("编辑渠道", "Edit provider") : t("添加生图渠道", "Add image provider")}</h3>
        {editing === undefined && <p>{t("为设计稿、成稿和可编辑补图设置默认与备用模型。", "Choose default and backup models for drafts, final slides, and editable assets.")}</p>}
      </div>
      <button type="button" className="os-btn-surface os-btn-sm" onClick={onClose} disabled={busy}>{t("关闭", "Close")}</button>
    </header>

    {editing !== undefined ? <ChannelEditor channel={editing} t={t} face={face} onBack={() => setEditing(undefined)}
      onSave={async channel => {
        const updatedRoutes = routes.filter(route => route.channelId !== channel.id || channel.models.includes(route.model));
        if (!updatedRoutes.length && !channels.some(saved => saved.models.length) && channel.models[0]) {
          updatedRoutes.push({channelId: channel.id, model: channel.models[0]});
        }
        const updatedChannels = channels.some(saved => saved.id === channel.id)
          ? channels.map(saved => saved.id === channel.id ? channel : saved) : [...channels, channel];
        await save(updatedChannels, updatedRoutes);
      }} /> : settings && <>
      <section className="os-image-card">
        <div className="os-image-section-title">
          <h4>{t("调用顺序", "Model order")}</h4>
          <span>{t("默认模型优先，失败时按顺序切换", "Default first, then backups in order")}</span>
        </div>
        {routes.length ? <ol className="os-image-rows">
          {routes.map((route, i) => <li key={JSON.stringify(route)} className="os-image-row">
            <div className="os-image-row-text">
              <strong>{route.model}</strong>
              <span>{channels.find(channel => channel.id === route.channelId)?.name}</span>
            </div>
            <span className={i === 0 ? "os-image-badge os-image-badge-default" : "os-image-badge"}>
              {i === 0 ? t("默认", "Default") : t(`备用 ${i}`, `Backup ${i}`)}
            </span>
            <div className="os-image-actions">
              {i > 0 && <button className="os-btn-surface os-btn-sm" type="button" disabled={busy}
                onClick={() => saveRoutes([route, ...routes.filter(item => !sameRoute(item, route))])}>{t("设为默认", "Make default")}</button>}
              {i > 1 && <button className="os-btn-surface os-btn-sm" type="button" disabled={busy}
                aria-label={t(`上移 ${route.model}`, `Move ${route.model} up`)}
                onClick={() => saveRoutes([...routes.slice(0, i - 1), route, routes[i - 1]!, ...routes.slice(i + 1)])}>↑</button>}
              <button className="os-btn-surface os-btn-sm" type="button" disabled={busy}
                aria-label={t(`从调用顺序移除 ${route.model}`, `Remove ${route.model} from order`)}
                onClick={() => saveRoutes(routes.filter(item => !sameRoute(item, route)))}>×</button>
            </div>
          </li>)}
        </ol> : <p>{settings.environmentModel
          ? t(`当前使用环境变量里的 ${settings.environmentModel}。保存渠道后以这里的设置为准。`, `Using ${settings.environmentModel} from the environment until you save a provider.`)
          : t("先添加渠道和模型，再选择默认模型。", "Add a provider and models to choose a default.")}</p>}
        {candidates.length > 0 && <div className="os-image-model-tools">
          <select aria-label={t("选择模型", "Select model")} disabled={busy} value={routeChoice} onChange={e => setRouteChoice(e.target.value)}>
            <option value="">{t("选择已添加的模型…", "Choose an added model…")}</option>
            {candidates.map((candidate, index) => <option key={JSON.stringify([candidate.channelId, candidate.model])} value={String(index)}>
              {candidate.model} · {candidate.name}
            </option>)}
          </select>
          {routes.length > 0 && <button className="os-btn-surface os-btn-sm" type="button" disabled={busy || routeChoice === ""}
            onClick={() => addRoute(false)}>{t("加入备用", "Add backup")}</button>}
          <button className="os-btn-surface os-btn-sm" type="button" disabled={busy || routeChoice === ""}
            onClick={() => addRoute(true)}>{t("设为默认", "Set default")}</button>
        </div>}
      </section>

      <section className="os-image-card">
        <div className="os-image-section-title">
          <h4>{t("API 渠道", "API providers")}</h4>
          <button type="button" className="os-btn-primary os-btn-sm" disabled={busy} onClick={() => { setError(""); setEditing(null); }}>
            {t("＋ 添加渠道", "＋ Add provider")}
          </button>
        </div>
        {channels.length ? <ul className="os-image-rows">
          {channels.map(channel => <li key={channel.id} className="os-image-row">
            <div className="os-image-row-text">
              <strong>{channel.name}</strong>
              <span title={channel.baseUrl}>{channel.baseUrl}</span>
              <span>{t(`${channel.models.length} 个模型 · ${channel.hasKey ? "已保存密钥" : "未设置密钥"}`,
                `${channel.models.length} models · ${channel.hasKey ? "Key saved" : "No key"}`)}</span>
            </div>
            <div className="os-image-actions">
              <button type="button" className="os-btn-surface os-btn-sm" disabled={busy} onClick={() => {
                setError(""); setConfirmRemove(undefined); setEditing(channel);
              }}>{t("编辑", "Edit")}</button>
              <button type="button" className="os-btn-surface os-btn-sm" disabled={busy} onClick={() => {
                if (confirmRemove !== channel.id) { setConfirmRemove(channel.id); return; }
                void save(channels.filter(item => item.id !== channel.id), routes.filter(route => route.channelId !== channel.id))
                  .catch(err => setError(err instanceof Error ? err.message : String(err)));
              }}>{confirmRemove === channel.id ? t("确认移除", "Confirm removal") : t("移除", "Remove")}</button>
            </div>
          </li>)}
        </ul> : <p>{t("连接自己的 OpenAI 兼容生图 API。", "Connect your OpenAI-compatible Images API.")}</p>}
      </section>
    </>}
    {!settings && !error && <p role="status">{t("正在读取设置…", "Loading settings…")}</p>}
    {error && <p className="os-image-error" role="alert">{error}</p>}
  </section>;
}
