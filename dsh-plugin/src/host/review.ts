import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ResolvedPluginAssets } from "./assets.ts";
import { resolveConfinedWorkspacePath } from "./decks.ts";
import { resolveBestPython } from "./doctor.ts";
import type { ReviewOperation, ReviewRequest, ReviewResult } from "../shared/review.ts";
const exec = promisify(execFile);

async function runReview(assets: ResolvedPluginAssets, workspace: string, deck: string, op: ReviewOperation): Promise<ReviewResult> {
  const py = await resolveBestPython(assets);
  if (!py) throw new Error("Python 3.10+ is required");
  const tmp = await mkdtemp(join(tmpdir(), "oil-slide-review-"));
  try {
    const args = [join(assets.scriptsDir, "slide_workflow.py"), "--deck", deck];
    const file = join(tmp, "input.json");
    switch (op.kind) {
      case "project-images":
      case "upload-project-image":
        await writeFile(file, JSON.stringify(op), { mode: 0o600 });
        args.splice(0, args.length, join(assets.scriptsDir, "slide_images.py"), "--file", file);
        break;
      case "save-native":
        await writeFile(file, JSON.stringify(op), { mode: 0o600 });
        args.push("save-native", "--number", String(op.number), "--file", file); break;
      case "render-native": args.push("render-native", "--number", String(op.number), "--version", op.version); break;
      case "open-native":
      case "inspect-native": args.push(op.kind, "--number", String(op.number)); break;
      case "brands": args.push("brand-list"); break;
      case "save-brand":
        await writeFile(file, JSON.stringify(op), { mode: 0o600 });
        args.push("brand-create", "--workspace", workspace, "--file", file); break;
      case "outline":
        await writeFile(file, JSON.stringify(op), { mode: 0o600 });
        args.push("edit-outline", "--file", file); break;
      case "region": args.push("propose-region", "--number", String(op.number), "--revision", String(op.revision),
        "--box", ...op.box.map(String), "--feedback=" + op.feedback); break;
      case "resolve": args.push("resolve-region", "--proposal", op.id, "--choice", op.choice); break;
      default: throw new Error("Invalid deck operation");
    }
    const { stdout } = await exec(py.bin, args, { cwd: deck, env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 8 << 20, windowsHide: true });
    const state = JSON.parse(stdout);
    if (op.kind === "project-images" || op.kind === "upload-project-image") return state;
    if (op.kind === "open-native") return { editor: state };
    if (op.kind === "save-native" || op.kind === "render-native") return { version: state.version };
    if (op.kind === "inspect-native") return { native: state };
    if (op.kind === "brands") return { brands: state };
    if (op.kind === "save-brand") return { brand: state };
    return { revision: state.outlineRevision };
  } catch (cause) {
    const stderr = (cause as { stderr?: string }).stderr;
    if (stderr) throw new Error(stderr.trim().split("\n").at(-1)?.slice(0, 800));
    throw cause;
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

export class DeckReviewService {
  private readonly jobs = new Map<string, ReviewResult>();
  async handle(assets: ResolvedPluginAssets, workspace: string, req: ReviewRequest, refresh: () => void): Promise<ReviewResult> {
    const deck = await resolveConfinedWorkspacePath(workspace, req.deckRelPath);
    const op = req.operation;
    if (op.kind === "region-status") return this.jobs.get(deck) ?? { busy: false };
    if (op.kind === "region") {
      if (this.jobs.get(deck)?.busy) throw new Error("A region edit is already running");
      this.jobs.set(deck, { busy: true });
      void runReview(assets, workspace, deck, op).then(() => {
        this.jobs.delete(deck);
        refresh();
      }, err => this.jobs.set(deck, { busy: false, error: String(err.message) }));
      return { busy: true };
    }
    const result = await runReview(assets, workspace, deck, op);
    if (op.kind === "resolve") { this.jobs.delete(deck); refresh(); }
    return result;
  }
}
