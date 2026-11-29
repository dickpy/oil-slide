#!/usr/bin/env node
/**
 * Sync single-source assets from the Oil Slide repository into
 * `dsh-plugin/bundled-assets/` for `npm pack` / `pnpm pack` publishing.
 *
 * Source of truth (never duplicated in git):
 * - ../oil-slide/                        -> bundled-assets/skill/
 * - ./assets/oil-slide-mark-512.png      -> bundled-assets/brand/oil-slide-mark-512.png
 * - ./assets/empty-deck-cobalt.webp      -> bundled-assets/brand/empty-deck-cobalt.webp
 */
import { cp, mkdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IGNORED_NAMES = new Set([
  "__pycache__",
  ".DS_Store",
  ".git",
  ".pytest_cache",
  ".venv",
  "node_modules",
  "Thumbs.db",
  "Desktop.ini",
]);

const BRAND_FILES = [
  "oil-slide-mark-512.png",
  "empty-deck-cobalt.webp",
];

function shouldCopy(srcPath) {
  const name = basename(srcPath);
  return !IGNORED_NAMES.has(name) && !name.startsWith(".env") && !name.endsWith(".pyc");
}

async function assertExists(targetPath, label) {
  try {
    await stat(targetPath);
  } catch {
    throw new Error(`Missing required source (${label}): ${targetPath}`);
  }
}

export async function syncBundledAssets(options = {}) {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const pluginRoot = resolve(options.pluginRoot ?? resolve(scriptDir, ".."));
  const repoRoot = resolve(options.repoRoot ?? resolve(pluginRoot, ".."));
  const outRoot = resolve(options.outRoot ?? join(pluginRoot, "bundled-assets"));

  const skillSrc = join(repoRoot, "oil-slide");
  const brandSrc = join(pluginRoot, "assets");

  await assertExists(join(skillSrc, "SKILL.md"), "oil-slide/SKILL.md");
  for (const file of BRAND_FILES) {
    await assertExists(join(brandSrc, file), `dsh-plugin/assets/${file}`);
  }

  await rm(outRoot, { recursive: true, force: true });
  await mkdir(join(outRoot, "skill"), { recursive: true });
  await mkdir(join(outRoot, "brand"), { recursive: true });

  await cp(skillSrc, join(outRoot, "skill"), {
    recursive: true,
    filter: shouldCopy,
  });
  for (const file of BRAND_FILES) {
    await cp(join(brandSrc, file), join(outRoot, "brand", file));
  }

  return {
    outRoot,
    skillDir: join(outRoot, "skill"),
    brandDir: join(outRoot, "brand"),
  };
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const args = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--out" && args[i + 1]) {
      options.outRoot = args[i + 1];
      i += 1;
    } else if (args[i] === "--plugin-root" && args[i + 1]) {
      options.pluginRoot = args[i + 1];
      i += 1;
    } else if (args[i] === "--repo-root" && args[i + 1]) {
      options.repoRoot = args[i + 1];
      i += 1;
    }
  }
  const result = await syncBundledAssets(options);
  console.log(`[sync-assets] synced single-source assets to ${result.outRoot}`);
}
