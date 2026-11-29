import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { BrandAssetsResult } from "../shared/types.ts";

export interface ResolvedPluginAssets {
  mode: "monorepo" | "bundled";
  pluginRoot: string;
  repoRoot: string | null;
  skillDir: string;
  skillFile: string;
  scriptsDir: string;
  brandDir: string;
}

const MIME_BY_EXT: Record<string, string> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

const brandCache = new Map<string, BrandAssetsResult>();

/**
 * Find the dsh-plugin package root starting from the executing module directory.
 */
export function findPluginRoot(fromUrl: string = import.meta.url): string {
  let cursor = dirname(fileURLToPath(fromUrl));
  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(join(cursor, "package.json"))) {
      return cursor;
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return resolve(dirname(fileURLToPath(fromUrl)), "..");
}

/**
 * Single-source asset resolution:
 * 1. Dev/monorepo mode: resolves directly from parent repo (`../oil-slide`, `./assets`).
 * 2. Packed/installed mode: falls back to `bundled-assets/` produced by `scripts/sync-assets.mjs`.
 */
export function resolvePluginAssets(options?: {
  pluginRoot?: string;
  preferBundled?: boolean;
}): ResolvedPluginAssets {
  const pluginRoot = resolve(options?.pluginRoot ?? findPluginRoot());
  const parentRepo = resolve(pluginRoot, "..");

  const monoSkillDir = join(parentRepo, "oil-slide");
  const monoSkillFile = join(monoSkillDir, "SKILL.md");
  const monoBrandDir = join(pluginRoot, "assets");

  const bundledRoot = join(pluginRoot, "bundled-assets");
  const bundledSkillDir = join(bundledRoot, "skill");
  const bundledSkillFile = join(bundledSkillDir, "SKILL.md");
  const bundledBrandDir = join(bundledRoot, "brand");

  const hasMonorepo = existsSync(monoSkillFile) && existsSync(monoBrandDir);
  const hasBundled = existsSync(bundledSkillFile) && existsSync(bundledBrandDir);

  if (options?.preferBundled === true && hasBundled) {
    return {
      mode: "bundled",
      pluginRoot,
      repoRoot: hasMonorepo ? parentRepo : null,
      skillDir: bundledSkillDir,
      skillFile: bundledSkillFile,
      scriptsDir: join(bundledSkillDir, "scripts"),
      brandDir: bundledBrandDir,
    };
  }

  if (hasMonorepo) {
    return {
      mode: "monorepo",
      pluginRoot,
      repoRoot: parentRepo,
      skillDir: monoSkillDir,
      skillFile: monoSkillFile,
      scriptsDir: join(monoSkillDir, "scripts"),
      brandDir: monoBrandDir,
    };
  }

  if (hasBundled) {
    return {
      mode: "bundled",
      pluginRoot,
      repoRoot: null,
      skillDir: bundledSkillDir,
      skillFile: bundledSkillFile,
      scriptsDir: join(bundledSkillDir, "scripts"),
      brandDir: bundledBrandDir,
    };
  }

  throw new Error(
    `dsh-oil-slide assets not found. Checked monorepo (${monoSkillFile}) and bundled (${bundledSkillFile}). Run "pnpm sync:assets" before packaging.`,
  );
}

async function readFileAsDataUrl(absPath: string): Promise<string> {
  if (!existsSync(absPath)) return "";
  const ext = extname(absPath).toLowerCase();
  const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const bytes = await readFile(absPath);
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

export async function loadBrandAssets(brandDir: string): Promise<BrandAssetsResult> {
  const cached = brandCache.get(brandDir);
  if (cached !== undefined) return cached;

  const [markDataUrl, emptyDeckCobaltDataUrl] = await Promise.all([
    readFileAsDataUrl(join(brandDir, "oil-slide-mark-512.png")),
    readFileAsDataUrl(join(brandDir, "empty-deck-cobalt.webp")),
  ]);

  const result: BrandAssetsResult = { markDataUrl, emptyDeckCobaltDataUrl };
  brandCache.set(brandDir, result);
  return result;
}
