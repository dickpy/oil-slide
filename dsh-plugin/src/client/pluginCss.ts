const STORE_KEY = "__dshOilSlideCss";
const PLUGIN_ATTR = "dsh-oil-slide";

interface CssStore {
  sheets: Map<string, string>;
}

function getCssStore(): CssStore {
  const g = globalThis as typeof globalThis & { [STORE_KEY]?: CssStore };
  g[STORE_KEY] ??= { sheets: new Map() };
  return g[STORE_KEY];
}

function mountSheet(tagId: string, css: string): void {
  if (typeof document === "undefined") return;
  const existing = document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`);
  const tag =
    existing !== null && existing.tagName.toLowerCase() === "style"
      ? (existing as HTMLStyleElement)
      : document.createElement("style");
  tag.dataset.plugin = PLUGIN_ATTR;
  tag.dataset.pluginCss = tagId;
  tag.textContent = css;
  if (existing === null) document.head.appendChild(tag);
}

export function registerPluginCss(tagId: string, css: string): void {
  getCssStore().sheets.set(tagId, css);
  mountSheet(tagId, css);
}

export function remountPluginCss(): void {
  for (const [tagId, css] of getCssStore().sheets) {
    mountSheet(tagId, css);
  }
}

export function releasePluginCss(): void {
  if (typeof document === "undefined") return;
  for (const tag of document.querySelectorAll(`style[data-plugin="${PLUGIN_ATTR}"]`)) {
    tag.remove();
  }
}
