import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, realpath, stat } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { promisify } from "node:util";

import type { ResolvedPluginAssets } from "./assets.ts";
import { assertAbsoluteWorkspace, resolveConfinedWorkspacePath } from "./decks.ts";
import { resolveBestPython } from "./doctor.ts";
import type { CompileDeckPptxResult } from "../shared/types.ts";

const execFileAsync = promisify(execFile);

function isSlideFragmentFilename(name: string): boolean {
  return (
    !name.startsWith(".") &&
    name.toLowerCase() !== "index.html" &&
    /\.(?:html|htm|json)$/i.test(name)
  );
}

export async function maybeRebuildIndexFromSlides(options: {
  pythonBin: string | (() => Promise<string | null>);
  scriptsDir: string;
  deckAbs: string;
  htmlAbs: string;
  workspaceRoot?: string;
  signal?: AbortSignal;
}): Promise<void> {
  const rawRoot = options.workspaceRoot ?? options.deckAbs;
  const realRoot = await realpath(rawRoot);
  const realDeckAbs = await realpath(options.deckAbs);
  const deckRel = relative(realRoot, realDeckAbs);
  if (deckRel.startsWith("..") || deckRel.includes(`..${sep}`)) {
    throw new Error(`Deck path escapes workspace: "${options.deckAbs}"`);
  }
  const relJoin = (...parts: string[]) => (deckRel === "" ? join(...parts) : join(deckRel, ...parts));
  const htmlRel =
    options.htmlAbs === realRoot || options.htmlAbs.startsWith(`${realRoot}${sep}`)
      ? relative(realRoot, options.htmlAbs)
      : relative(rawRoot, options.htmlAbs);

  const slidesDir = await resolveConfinedWorkspacePath(realRoot, relJoin("web", "slides"));
  const themePath = await resolveConfinedWorkspacePath(realRoot, relJoin("web", "theme.json"));
  const confinedHtmlAbs = await resolveConfinedWorkspacePath(realRoot, htmlRel);
  const shellScript = join(options.scriptsDir, "deck_shell.py");
  if (!existsSync(slidesDir) || !existsSync(shellScript)) return;

  let entries: string[];
  try {
    entries = (await readdir(slidesDir)).filter(isSlideFragmentFilename);
  } catch {
    return;
  }
  if (entries.length === 0) return;

  let htmlMtimeMs = 0;
  if (existsSync(confinedHtmlAbs)) {
    try {
      htmlMtimeMs = (await stat(confinedHtmlAbs)).mtimeMs;
    } catch {
      htmlMtimeMs = 0;
    }
  }

  let newestSrcMs = 0;
  try {
    newestSrcMs = (await stat(slidesDir)).mtimeMs;
  } catch {
    // ignore race
  }
  for (const name of entries) {
    try {
      const m = (await stat(join(slidesDir, name))).mtimeMs;
      if (m > newestSrcMs) newestSrcMs = m;
    } catch {
      // ignore race
    }
  }
  if (existsSync(themePath)) {
    try {
      const m = (await stat(themePath)).mtimeMs;
      if (m > newestSrcMs) newestSrcMs = m;
    } catch {
      // ignore race
    }
  }

  if (htmlMtimeMs > 0 && newestSrcMs <= htmlMtimeMs) return;

  const resolvedBin =
    typeof options.pythonBin === "function" ? await options.pythonBin() : options.pythonBin;
  if (resolvedBin === null || resolvedBin === "") return;

  const args = [shellScript, "--slides-dir", slidesDir, "--out", confinedHtmlAbs, "--json"];
  if (existsSync(themePath)) {
    args.push("--theme", themePath);
  }
  await execFileAsync(resolvedBin, args, {
    cwd: options.deckAbs,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
    signal: options.signal,
  });
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function trimLog(text: string, maxChars = 4000): string {
  if (text.length <= maxChars) return text;
  return `…(truncated)\n${text.slice(-maxChars)}`;
}

export async function compileDeckToPptx(options: {
  assets: ResolvedPluginAssets;
  workspaceRoot: string;
  deckRelPath: string;
  outRelPath?: string;
  signal?: AbortSignal;
}): Promise<CompileDeckPptxResult> {
  const started = Date.now();
  const root = assertAbsoluteWorkspace(options.workspaceRoot);
  const realRoot = await realpath(root);
  const normalizedDeckRel = options.deckRelPath.trim() === "" ? "." : options.deckRelPath.trim();

  const deckAbs =
    normalizedDeckRel === "."
      ? realRoot
      : await resolveConfinedWorkspacePath(realRoot, normalizedDeckRel);

  const htmlRel =
    normalizedDeckRel === "."
      ? "web/index.html"
      : `${normalizedDeckRel.replace(/\/+$/, "")}/web/index.html`;
  const htmlAbs = await resolveConfinedWorkspacePath(realRoot, htmlRel);
  const defaultOutRel =
    normalizedDeckRel === "."
      ? "dist/deck.pptx"
      : `${normalizedDeckRel.replace(/\/+$/, "")}/dist/deck.pptx`;
  const targetOutRel =
    options.outRelPath !== undefined && options.outRelPath.trim() !== ""
      ? options.outRelPath.trim()
      : defaultOutRel;
  const outAbs = await resolveConfinedWorkspacePath(realRoot, targetOutRel);
  const pptxRelPath = toPosix(relative(realRoot, outAbs));

  const scriptPath = join(options.assets.scriptsDir, "html_to_pptx.py");
  if (!existsSync(scriptPath)) {
    return {
      ok: false,
      deckRelPath: normalizedDeckRel,
      htmlPath: htmlAbs,
      outPath: outAbs,
      pptxRelPath,
      durationMs: Date.now() - started,
      stdout: "",
      stderr: "",
      error: `Missing compiler script: ${scriptPath}`,
    };
  }

  const py = await resolveBestPython(options.assets, options.signal);
  if (py === null) {
    return {
      ok: false,
      deckRelPath: normalizedDeckRel,
      htmlPath: htmlAbs,
      outPath: outAbs,
      pptxRelPath,
      durationMs: Date.now() - started,
      stdout: "",
      stderr: "",
      error: "Python 3.10+ runtime not found. Run oil_slide_doctor for details.",
    };
  }

  try {
    await maybeRebuildIndexFromSlides({
      pythonBin: py.bin,
      scriptsDir: options.assets.scriptsDir,
      deckAbs,
      htmlAbs,
      workspaceRoot: realRoot,
      signal: options.signal,
    });
  } catch (error) {
    const err = error as Error & { stdout?: string; stderr?: string };
    return {
      ok: false,
      deckRelPath: normalizedDeckRel,
      htmlPath: htmlAbs,
      outPath: outAbs,
      pptxRelPath,
      durationMs: Date.now() - started,
      stdout: trimLog(err.stdout ?? ""),
      stderr: trimLog(err.stderr ?? ""),
      error: `Failed to rebuild web/index.html from web/slides/: ${err.message}`,
    };
  }

  if (!existsSync(htmlAbs)) {
    return {
      ok: false,
      deckRelPath: normalizedDeckRel,
      htmlPath: htmlAbs,
      outPath: outAbs,
      pptxRelPath,
      durationMs: Date.now() - started,
      stdout: "",
      stderr: "",
      error: `Missing HTML deck entry: ${htmlAbs}`,
    };
  }

  await mkdir(dirname(outAbs), { recursive: true });

  try {
    const { stdout, stderr } = await execFileAsync(
      py.bin,
      [scriptPath, "--html", htmlAbs, "--out", outAbs, "--audit"],
      {
        cwd: deckAbs,
        timeout: 180_000,
        maxBuffer: 8 * 1024 * 1024,
        signal: options.signal,
      },
    );
    return {
      ok: true,
      deckRelPath: normalizedDeckRel,
      htmlPath: htmlAbs,
      outPath: outAbs,
      pptxRelPath,
      durationMs: Date.now() - started,
      stdout: trimLog(stdout),
      stderr: trimLog(stderr),
    };
  } catch (error) {
    const err = error as Error & { stdout?: string; stderr?: string };
    return {
      ok: false,
      deckRelPath: normalizedDeckRel,
      htmlPath: htmlAbs,
      outPath: outAbs,
      pptxRelPath,
      durationMs: Date.now() - started,
      stdout: trimLog(err.stdout ?? ""),
      stderr: trimLog(err.stderr ?? ""),
      error: err.message,
    };
  }
}
