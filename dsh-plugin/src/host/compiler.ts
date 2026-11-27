import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { promisify } from "node:util";

import type { ResolvedPluginAssets } from "./assets.ts";
import { assertAbsoluteWorkspace, resolveConfinedWorkspacePath } from "./decks.ts";
import { resolveBestPython } from "./doctor.ts";
import type { CompileDeckPptxResult } from "../shared/types.ts";

const execFileAsync = promisify(execFile);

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
  const normalizedDeckRel = options.deckRelPath.trim() === "" ? "." : options.deckRelPath.trim();

  const deckAbs =
    normalizedDeckRel === "."
      ? root
      : await resolveConfinedWorkspacePath(root, normalizedDeckRel);

  const htmlAbs = join(deckAbs, "web", "index.html");
  const defaultOutRel =
    normalizedDeckRel === "."
      ? "dist/deck.pptx"
      : `${normalizedDeckRel.replace(/\/+$/, "")}/dist/deck.pptx`;
  const targetOutRel =
    options.outRelPath !== undefined && options.outRelPath.trim() !== ""
      ? options.outRelPath.trim()
      : defaultOutRel;
  const outAbs = await resolveConfinedWorkspacePath(root, targetOutRel);
  const pptxRelPath = toPosix(relative(root, outAbs));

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
