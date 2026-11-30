import { existsSync } from "node:fs";
import { lstat, readdir, readFile, readlink, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type {
  DeckHtmlPreviewResult,
  DeckSlideInfo,
  DeckSummary,
  WorkspaceImageResult,
} from "../shared/types.ts";

const IGNORED_DIRS = new Set([
  ".git",
  ".next",
  ".venv",
  ".cache",
  ".oil-ppt",
  "node_modules",
  "__pycache__",
  "oil-slide",
  "dsh-plugin",
  "bundled-assets",
  "landing",
  "research",
  "evals",
  "tests",
  "docs",
  "scripts",
]);

const IMAGE_EXTENSIONS = new Set([".png", ".webp", ".jpg", ".jpeg", ".svg", ".gif"]);
const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
};

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_SCAN_DEPTH = 3;

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

export function assertAbsoluteWorkspace(workspaceRoot: string): string {
  const trimmed = workspaceRoot.trim();
  if (trimmed === "" || !isAbsolute(trimmed)) {
    throw new Error(`Invalid workspaceRoot (must be an absolute path): "${workspaceRoot}"`);
  }
  if (trimmed.includes("\0")) {
    throw new Error("Invalid workspaceRoot containing NUL byte");
  }
  return resolve(trimmed);
}

/**
 * Resolve a workspace-relative path and guarantee containment inside `workspaceRoot`,
 * defending against `..` traversal and symlink escapes.
 */
export async function resolveConfinedWorkspacePath(
  workspaceRoot: string,
  relPath: string,
): Promise<string> {
  const normalizedRoot = assertAbsoluteWorkspace(workspaceRoot);
  const cleaned = relPath.replace(/\\/g, "/").trim();
  if (cleaned === "" || cleaned.includes("\0") || cleaned.startsWith("/")) {
    throw new Error(`Invalid workspace-relative path: "${relPath}"`);
  }
  const realRoot = await realpath(normalizedRoot);
  const candidate = resolve(realRoot, cleaned);
  if (candidate !== realRoot && !candidate.startsWith(`${realRoot}${sep}`)) {
    throw new Error(`Path escapes workspace: "${relPath}"`);
  }
  const isInside = (target: string) =>
    target === realRoot || target.startsWith(`${realRoot}${sep}`);

  const assertNearestExistingAncestorInside = async (target: string): Promise<void> => {
    let cur = dirname(target);
    while (true) {
      if (existsSync(cur)) {
        const realAnc = await realpath(cur);
        if (!isInside(realAnc)) {
          throw new Error(`Symlink escapes workspace: "${relPath}"`);
        }
        return;
      }
      const parent = dirname(cur);
      if (parent === cur) return;
      cur = parent;
    }
  };

  if (existsSync(candidate)) {
    const realTarget = await realpath(candidate);
    if (!isInside(realTarget)) {
      throw new Error(`Symlink escapes workspace: "${relPath}"`);
    }
    return realTarget;
  }

  // Handle dangling symlinks (including multi-hop chains) and symlinked parent directories
  let current = candidate;
  for (let hop = 0; hop < 16; hop += 1) {
    let lst;
    try {
      lst = await lstat(current);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        await assertNearestExistingAncestorInside(current);
        return current;
      }
      throw err;
    }
    if (!lst.isSymbolicLink()) {
      const realTarget = await realpath(current);
      if (!isInside(realTarget)) {
        throw new Error(`Symlink escapes workspace: "${relPath}"`);
      }
      return realTarget;
    }
    const linkTarget = await readlink(current);
    const resolvedLink = resolve(dirname(current), linkTarget);
    if (!isInside(resolvedLink)) {
      throw new Error(`Symlink escapes workspace: "${relPath}"`);
    }
    await assertNearestExistingAncestorInside(resolvedLink);
    current = resolvedLink;
  }
  throw new Error(`Symlink loop or excessive indirection: "${relPath}"`);
}

function parseSlideNumber(filename: string): number | null {
  const match = filename.match(/(?:^|[_-])(?:s|slide)[_-]?0*(\d+)/i);
  if (match?.[1] !== undefined) {
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const leading = filename.match(/^0*(\d+)[_.-]/);
  if (leading?.[1] !== undefined) {
    const parsed = Number.parseInt(leading[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isOverviewFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    lower.includes("2x2") ||
    lower.includes("overview") ||
    lower.includes("contact-sheet") ||
    lower.includes("grid")
  );
}

function isIgnoredAuxImage(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    lower.includes("style-swatch") ||
    lower.includes("bg-plate") ||
    lower.includes("brand-ref") ||
    lower === "s1-ref.jpg" ||
    lower.endsWith("-ref.jpg") ||
    lower.endsWith("-ref.png")
  );
}

function isIgnoredSlideRelPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").toLowerCase();
  return /(?:^|\/)assets\/media\/(?:research|derived)(?:\/|$)/.test(normalized);
}

function labelForSlide(
  filename: string,
  slideNumber: number | null,
  kind: "slide" | "overview" | "verify" | "explore",
): string {
  if (kind === "overview") return "2×2 总览";
  if (kind === "verify" || kind === "explore") return filename.replace(/\.[^.]+$/, "");
  if (slideNumber !== null) {
    return `第 ${slideNumber} 页`;
  }
  return filename.replace(/\.[^.]+$/, "");
}

async function listImagesInDir(
  workspaceRoot: string,
  dirPath: string,
  forceKind?: "verify" | "explore",
): Promise<DeckSlideInfo[]> {
  if (!existsSync(dirPath)) return [];
  const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
  const items: DeckSlideInfo[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = extname(entry.name).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext) || ext === ".svg") continue;
    if (forceKind !== "verify" && isIgnoredAuxImage(entry.name)) continue;

    const abs = join(dirPath, entry.name);
    const relPath = toPosix(relative(workspaceRoot, abs));
    if (isIgnoredSlideRelPath(relPath)) continue;
    const info = await stat(abs).catch(() => null);
    if (info === null) continue;

    const kind: "slide" | "overview" | "verify" | "explore" =
      forceKind === "verify"
        ? "verify"
        : forceKind === "explore"
          ? "explore"
          : isOverviewFilename(entry.name)
            ? "overview"
            : "slide";
    const slideNumber = kind === "slide" ? parseSlideNumber(entry.name) : null;

    items.push({
      name: entry.name,
      relPath,
      label: labelForSlide(entry.name, slideNumber, kind),
      slideNumber,
      kind,
      sizeBytes: info.size,
      mtimeMs: info.mtimeMs,
    });
  }

  items.sort((a, b) => {
    if (a.slideNumber !== null && b.slideNumber !== null && a.slideNumber !== b.slideNumber) {
      return a.slideNumber - b.slideNumber;
    }
    if (a.slideNumber !== null && b.slideNumber === null) return -1;
    if (a.slideNumber === null && b.slideNumber !== null) return 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });

  return items;
}

async function findPptxInDist(
  workspaceRoot: string,
  deckDir: string,
): Promise<{ relPath: string; mtimeMs: number } | null> {
  const distDir = join(deckDir, "dist");
  if (!existsSync(distDir)) return null;
  const entries = await readdir(distDir, { withFileTypes: true }).catch(() => []);
  const pptxFiles: Array<{ relPath: string; mtimeMs: number; preferred: boolean }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || extname(entry.name).toLowerCase() !== ".pptx") continue;
    if (entry.name.startsWith("~$")) continue;
    const abs = join(distDir, entry.name);
    const info = await stat(abs).catch(() => null);
    if (info === null) continue;
    pptxFiles.push({
      relPath: toPosix(relative(workspaceRoot, abs)),
      mtimeMs: info.mtimeMs,
      preferred: entry.name === "deck.pptx",
    });
  }
  if (pptxFiles.length === 0) return null;
  pptxFiles.sort((a, b) => {
    if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
    if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
    return a.relPath.localeCompare(b.relPath);
  });
  const top = pptxFiles[0];
  return top !== undefined ? { relPath: top.relPath, mtimeMs: top.mtimeMs } : null;
}

async function inspectDeckDir(
  workspaceRoot: string,
  deckDir: string,
): Promise<DeckSummary | null> {
  const refDirs = [join(deckDir, "assets", "reference"), join(deckDir, "reference")];
  let rawRefImages: DeckSlideInfo[] = [];
  for (const refDir of refDirs) {
    const found = await listImagesInDir(workspaceRoot, refDir);
    if (found.length > 0) {
      rawRefImages = found;
      break;
    }
  }

  const exploreSlides = await listImagesInDir(
    workspaceRoot,
    join(deckDir, "assets", "explore"),
    "explore",
  );

  const htmlAbs = join(deckDir, "web", "index.html");
  const htmlInfo = existsSync(htmlAbs) ? await stat(htmlAbs).catch(() => null) : null;
  const pptx = await findPptxInDist(workspaceRoot, deckDir);

  if (
    rawRefImages.length === 0 &&
    exploreSlides.length === 0 &&
    htmlInfo === null &&
    pptx === null
  ) {
    return null;
  }

  const overview = rawRefImages.find((img) => img.kind === "overview") ?? null;
  const slides = rawRefImages.filter((img) => img.kind === "slide");
  const verifyImages = await listImagesInDir(workspaceRoot, join(deckDir, "verify"), "verify");

  const rel = toPosix(relative(workspaceRoot, deckDir));
  const relPath = rel === "" ? "." : rel;
  const name = relPath === "." ? basename(workspaceRoot) : basename(deckDir);

  const mtimes: number[] = [];
  for (const img of rawRefImages) mtimes.push(img.mtimeMs);
  for (const img of exploreSlides) mtimes.push(img.mtimeMs);
  for (const img of verifyImages) mtimes.push(img.mtimeMs);
  if (htmlInfo !== null) mtimes.push(htmlInfo.mtimeMs);
  if (pptx !== null) mtimes.push(pptx.mtimeMs);
  const latestMs = mtimes.length > 0 ? Math.max(...mtimes) : Date.now();

  const htmlRelPath = htmlInfo !== null ? toPosix(relative(workspaceRoot, htmlAbs)) : null;
  const pptxRelPath = pptx?.relPath ?? null;
  const pptxStale =
    htmlInfo !== null && pptx !== null ? htmlInfo.mtimeMs > pptx.mtimeMs + 1000 : false;

  return {
    id: relPath,
    name,
    relPath,
    absPath: deckDir,
    slides,
    exploreSlides,
    overview,
    verifyImages,
    htmlRelPath,
    pptxRelPath,
    htmlUpdatedAt: htmlInfo !== null ? new Date(htmlInfo.mtimeMs).toISOString() : null,
    pptxUpdatedAt: pptx !== null ? new Date(pptx.mtimeMs).toISOString() : null,
    pptxStale,
    updatedAt: new Date(latestMs).toISOString(),
  };
}

/**
 * Scan workspace root and nested folders (up to depth 3) for Oil Slide decks.
 */
export async function scanWorkspaceDecks(workspaceRoot: string): Promise<DeckSummary[]> {
  const root = assertAbsoluteWorkspace(workspaceRoot);
  if (!existsSync(root)) return [];

  const found: DeckSummary[] = [];
  const visited = new Set<string>();

  async function walk(dir: string, depth: number): Promise<void> {
    if (visited.has(dir)) return;
    visited.add(dir);

    const deck = await inspectDeckDir(root, dir);
    if (deck !== null) {
      found.push(deck);
      if (dir !== root) return;
    }

    if (depth >= MAX_SCAN_DEPTH) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) continue;
      if (
        entry.name === "assets" ||
        entry.name === "reference" ||
        entry.name === "media" ||
        entry.name === "derived" ||
        entry.name === "web" ||
        entry.name === "dist" ||
        entry.name === "verify" ||
        entry.name === "brand" ||
        entry.name === "plates" ||
        entry.name === "spec"
      ) {
        continue;
      }
      await walk(join(dir, entry.name), depth + 1);
    }
  }

  await walk(root, 0);

  found.sort((a, b) => {
    const tDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (tDiff !== 0) return tDiff;
    return a.relPath.localeCompare(b.relPath);
  });

  return found;
}

export async function readWorkspaceImageDataUrl(
  workspaceRoot: string,
  relPath: string,
): Promise<WorkspaceImageResult> {
  try {
    const absPath = await resolveConfinedWorkspacePath(workspaceRoot, relPath);
    if (!existsSync(absPath)) {
      return { found: false, relPath, mime: "", dataUrl: "", error: "File not found" };
    }
    const ext = extname(absPath).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (mime === undefined) {
      return { found: false, relPath, mime: "", dataUrl: "", error: "Unsupported image extension" };
    }
    const info = await stat(absPath);
    if (!info.isFile() || info.size > MAX_IMAGE_BYTES) {
      return { found: false, relPath, mime: "", dataUrl: "", error: "File is not a readable image under 15MB" };
    }
    const bytes = await readFile(absPath);
    return {
      found: true,
      relPath,
      mime,
      dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
    };
  } catch (error) {
    return {
      found: false,
      relPath,
      mime: "",
      dataUrl: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function isExternalOrSpecialUrl(raw: string): boolean {
  const s = raw.trim();
  return (
    s === "" ||
    s.startsWith("#") ||
    s.startsWith("data:") ||
    s.startsWith("blob:") ||
    s.startsWith("http://") ||
    s.startsWith("https://") ||
    s.startsWith("//")
  );
}

async function resolveConfinedDeckAsset(
  deckRealRoot: string,
  baseDir: string,
  rawRef: string,
): Promise<string | null> {
  const cleaned = rawRef.split(/[?#]/)[0]?.trim() ?? "";
  if (cleaned === "" || cleaned.includes("\0") || isExternalOrSpecialUrl(cleaned)) {
    return null;
  }
  const candidate = resolve(baseDir, cleaned);
  if (candidate !== deckRealRoot && !candidate.startsWith(`${deckRealRoot}${sep}`)) {
    return null;
  }
  if (!existsSync(candidate)) return null;
  const realTarget = await realpath(candidate).catch(() => null);
  if (realTarget === null) return null;
  if (realTarget !== deckRealRoot && !realTarget.startsWith(`${deckRealRoot}${sep}`)) {
    return null;
  }
  return realTarget;
}

async function inlineAssetUrl(
  deckRealRoot: string,
  baseDir: string,
  rawRef: string,
  cache: Map<string, string>,
): Promise<string | null> {
  const realTarget = await resolveConfinedDeckAsset(deckRealRoot, baseDir, rawRef);
  if (realTarget === null) return null;
  const cached = cache.get(realTarget);
  if (cached !== undefined) return cached;

  const ext = extname(realTarget).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (mime === undefined) return null;
  const info = await stat(realTarget).catch(() => null);
  if (info === null || !info.isFile() || info.size > MAX_IMAGE_BYTES) return null;

  const bytes = await readFile(realTarget);
  const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
  cache.set(realTarget, dataUrl);
  return dataUrl;
}

async function rewriteCssAssetUrls(
  cssText: string,
  deckRealRoot: string,
  cssDir: string,
  cache: Map<string, string>,
): Promise<string> {
  const matches = [...cssText.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)];
  if (matches.length === 0) return cssText;

  let out = "";
  let cursor = 0;
  for (const m of matches) {
    const start = m.index ?? 0;
    const full = m[0];
    const quote = m[1] || '"';
    const rawUrl = m[2] ?? "";
    out += cssText.slice(cursor, start);
    const inlined = await inlineAssetUrl(deckRealRoot, cssDir, rawUrl, cache);
    out += inlined !== null ? `url(${quote}${inlined}${quote})` : full;
    cursor = start + full.length;
  }
  out += cssText.slice(cursor);
  return out;
}

async function buildInlinedDeckHtml(
  workspaceRoot: string,
  deckRelPath: string,
  options: { stripScripts: boolean },
): Promise<DeckHtmlPreviewResult> {
  const normalizedDeck = deckRelPath.trim() === "" ? "." : deckRelPath.trim();
  const root = assertAbsoluteWorkspace(workspaceRoot);
  const deckAbs =
    normalizedDeck === "."
      ? root
      : await resolveConfinedWorkspacePath(root, normalizedDeck);
  const deckRealRoot = await realpath(deckAbs);
  const htmlAbs = join(deckRealRoot, "web", "index.html");
  const htmlRelPath = toPosix(relative(root, htmlAbs));

  if (!existsSync(htmlAbs)) {
    return {
      found: false,
      deckRelPath: normalizedDeck,
      htmlRelPath,
      slideCount: 0,
      html: "",
      error: `Missing HTML deck entry: ${htmlRelPath}`,
    };
  }

  const htmlDir = dirname(htmlAbs);
  const assetCache = new Map<string, string>();
  let html = await readFile(htmlAbs, "utf8");

  // 1. Inline relative <link rel="stylesheet" href="..."> tags confined within deck root
  const linkMatches = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)];
  for (const m of linkMatches) {
    const tag = m[0];
    const hrefMatch = tag.match(/\bhref=(["'])([^"']+)\1/i);
    const href = hrefMatch?.[2];
    if (href === undefined || isExternalOrSpecialUrl(href)) continue;
    const cssAbs = await resolveConfinedDeckAsset(deckRealRoot, htmlDir, href);
    if (cssAbs === null || extname(cssAbs).toLowerCase() !== ".css") continue;
    const cssRaw = await readFile(cssAbs, "utf8").catch(() => null);
    if (cssRaw === null) continue;
    const cssRewritten = await rewriteCssAssetUrls(cssRaw, deckRealRoot, dirname(cssAbs), assetCache);
    html = html.replace(tag, `<style data-inlined-href="${href}">${cssRewritten}</style>`);
  }

  // 2. Rewrite url(...) inside inline <style> blocks and style="..." attributes
  html = await rewriteCssAssetUrls(html, deckRealRoot, htmlDir, assetCache);

  // 3. Inline relative src="..." / xlink:href="..." / href="..." for image assets
  const attrMatches = [...html.matchAll(/\b(src|poster|xlink:href|href)=(["'])([^"']+)\2/gi)];
  if (attrMatches.length > 0) {
    let rebuilt = "";
    let cursor = 0;
    for (const m of attrMatches) {
      const start = m.index ?? 0;
      const full = m[0];
      const attrName = m[1] ?? "src";
      const quote = m[2] ?? '"';
      const rawUrl = m[3] ?? "";
      rebuilt += html.slice(cursor, start);
      const ext = extname((rawUrl.split(/[?#]/)[0] ?? "").trim()).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext) && !isExternalOrSpecialUrl(rawUrl)) {
        const inlined = await inlineAssetUrl(deckRealRoot, htmlDir, rawUrl, assetCache);
        rebuilt += inlined !== null ? `${attrName}=${quote}${inlined}${quote}` : full;
      } else {
        rebuilt += full;
      }
      cursor = start + full.length;
    }
    rebuilt += html.slice(cursor);
    html = rebuilt;
  }

  // 4. Strip <script> blocks only for sandboxed preview; keep interactive deck navigation for standalone HTML export
  if (options.stripScripts) {
    html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  }

  // Count `.slide` elements
  const slideMatches = html.match(/class=(["'])[^"']*\bslide\b[^"']*\1/gi);
  const slideCount = slideMatches?.length ?? 0;

  return {
    found: true,
    deckRelPath: normalizedDeck,
    htmlRelPath,
    slideCount,
    html,
  };
}

/**
 * Read a deck's `web/index.html` and inline all local stylesheets and images
 * (confined strictly within the deck directory) into self-contained `data:` URIs
 * so live HTML slides render identically in both `dsh web` and `DSH Desktop`.
 */
export async function readDeckHtmlPreview(
  workspaceRoot: string,
  deckRelPath: string,
): Promise<DeckHtmlPreviewResult> {
  return buildInlinedDeckHtml(workspaceRoot, deckRelPath, { stripScripts: true });
}

/**
 * Build a standalone, offline-ready single-file HTML deck with all local stylesheets
 * and images inlined as `data:` URIs while preserving interactive keyboard/navigation scripts.
 */
export async function readStandaloneDeckHtml(
  workspaceRoot: string,
  deckRelPath: string,
): Promise<DeckHtmlPreviewResult> {
  return buildInlinedDeckHtml(workspaceRoot, deckRelPath, { stripScripts: false });
}
