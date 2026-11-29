import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import { loadBrandAssets, resolvePluginAssets } from "../src/host/assets.ts";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("single-source asset resolution & sync-assets.mjs", () => {
  it("resolves monorepo skill and brand assets in dev mode", async () => {
    const assets = resolvePluginAssets();
    expect(assets.mode).toBe("monorepo");
    expect(existsSync(assets.skillFile)).toBe(true);
    expect(existsSync(join(assets.scriptsDir, "html_to_pptx.py"))).toBe(true);
    expect(existsSync(join(assets.brandDir, "oil-slide-mark-512.png"))).toBe(true);
    expect(existsSync(join(assets.brandDir, "empty-deck-cobalt.webp"))).toBe(true);

    const brand = await loadBrandAssets(assets.brandDir);
    expect(brand.markDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(brand.emptyDeckCobaltDataUrl.startsWith("data:image/webp;base64,")).toBe(true);
  });

  it("packages self-contained bundled-assets in an isolated temp directory", async () => {
    const tempPluginRoot = await mkdtemp(join(tmpdir(), "dsh-oil-slide-pack-"));
    tempDirs.push(tempPluginRoot);
    const tempAssetsDir = join(tempPluginRoot, "assets");
    const mono = resolvePluginAssets();
    await cp(mono.brandDir, tempAssetsDir, { recursive: true });
    const tempSkillDir = join(tempPluginRoot, "oil-slide");
    await cp(mono.skillDir, tempSkillDir, { recursive: true });
    await writeFile(join(tempSkillDir, ".env.local"), "");
    await mkdir(join(tempSkillDir, "scripts", "__pycache__"), { recursive: true });

    const outRoot = join(tempPluginRoot, "bundled-assets");
    const scriptPath = join(mono.pluginRoot, "scripts", "sync-assets.mjs");
    await execFileAsync(process.execPath, [
      scriptPath,
      "--plugin-root",
      tempPluginRoot,
      "--repo-root",
      tempPluginRoot,
      "--out",
      outRoot,
    ]);

    const skillDir = join(outRoot, "skill");
    const brandDir = join(outRoot, "brand");

    expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
    expect(existsSync(join(skillDir, "scripts", "html_to_pptx.py"))).toBe(true);
    expect(existsSync(join(skillDir, ".env.local"))).toBe(false);
    expect(existsSync(join(skillDir, "scripts", "__pycache__"))).toBe(false);
    expect(existsSync(join(brandDir, "oil-slide-mark-512.png"))).toBe(true);
    expect(existsSync(join(brandDir, "empty-deck-cobalt.webp"))).toBe(true);

    const bundled = resolvePluginAssets({ pluginRoot: tempPluginRoot });
    expect(bundled.mode).toBe("bundled");
    expect(bundled.skillDir).toBe(skillDir);
    expect(bundled.brandDir).toBe(brandDir);
  });
});
