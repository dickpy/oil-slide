import type { JobHooks, JobOutcome, JobRegistry } from "@deepseek-ai/dsh-jobs";
import { defineTool, type ToolDefinition, type ToolRunContext } from "@deepseek-ai/dsh-tools";

import type { OilSlideService } from "./service.ts";

declare module "@deepseek-ai/dsh-jobs" {
  interface JobKindMap {
    "oil-slide": "oil-slide";
  }
}

interface ToolsHostContext {
  tools: { register: (tool: ToolDefinition) => () => void };
  get?: (name: string) => unknown;
}

const JSON_VALUE = { type: "json" } as const;

function asJson(value: unknown) {
  return JSON.parse(JSON.stringify(value)) as never;
}

function resolveSessionWorkspace(
  ctx: ToolsHostContext,
  exec: ToolRunContext,
  explicit?: string,
): string | undefined {
  if (typeof explicit === "string" && explicit.trim() !== "") {
    return explicit.trim();
  }
  const session = (exec.agent as { session?: unknown } | undefined)?.session;
  const wd = ctx.get?.("workingDirectory") as
    | { get?: (s: unknown) => string; defaultDirectory?: string }
    | undefined;
  if (session !== undefined && typeof wd?.get === "function") {
    try {
      const cwd = wd.get(session);
      if (typeof cwd === "string" && cwd.trim() !== "") return cwd;
    } catch {
      // Fall through to service default resolution.
    }
  }
  if (typeof wd?.defaultDirectory === "string" && wd.defaultDirectory.trim() !== "") {
    return wd.defaultDirectory;
  }
  return undefined;
}

function presentCall(title: string, kind: "other" | "execute", rawInput: unknown) {
  return { card: "generic" as const, title, kind, rawInput };
}

export function registerOilSlideTools(
  ctx: ToolsHostContext,
  service: OilSlideService,
): Array<() => void> {
  const disposers: Array<() => void> = [];

  // 1. oil_slide_doctor
  disposers.push(
    ctx.tools.register(
      defineTool({
        name: "oil_slide_doctor",
        description:
          "Check local Oil Slide (oil-slide) environment readiness: Python 3.10+, Pillow, python-pptx, Playwright/Chromium, oil-slide scripts, and Oil Slide image login availability (optional when host provides an image tool).",
        parameters: {},
        isConcurrencySafe: () => true,
        output: {
          schema: JSON_VALUE,
          render: (_args, value) => {
            const report = value as {
              ok?: boolean;
              checks?: Array<{ label: string; status: string; detail: string; fixHint?: string }>;
            };
            const lines = (report.checks ?? []).map((c) => {
              const tag = c.status === "ok" ? "[OK]" : c.status === "warn" ? "[WARN]" : "[MISSING]";
              const fix = c.fixHint ? ` -> ${c.fixHint}` : "";
              return `${tag} ${c.label}: ${c.detail}${fix}`;
            });
            return [
              {
                type: "text",
                text: `Oil Slide Doctor (${report.ok ? "ready" : "missing dependencies"}):\n${lines.join("\n")}`,
              },
            ];
          },
        },
        presentCall: (args) => presentCall("Oil Slide 环境体检", "other", args),
        execute: (_args, exec) => service.runDoctor({}, exec.signal).then(asJson),
      }),
    ),
  );

  // 2. oil_slide_compile_pptx
  disposers.push(
    ctx.tools.register(
      defineTool({
        name: "oil_slide_compile_pptx",
        description:
          "Compile a deck's web/index.html into an editable native PowerPoint (.pptx) using oil-slide/scripts/html_to_pptx.py --audit. Supports optional background execution via DSH jobs.",
        parameters: {
          deckRelPath: {
            type: "string",
            description:
              "Deck directory path relative to the workspace root (e.g. '.' or 'decks/my-deck'). Defaults to '.'.",
          },
          outRelPath: {
            type: "string",
            description:
              "Optional output .pptx path relative to the workspace root. Defaults to '<deckRelPath>/dist/deck.pptx'.",
          },
          workspaceRoot: {
            type: "string",
            description: "Optional absolute workspace directory override.",
          },
          background: {
            type: "boolean",
            description:
              "When true and DSH jobs service is available, run compilation as a background job and return a jobId.",
          },
        },
        output: {
          schema: JSON_VALUE,
          render: (_args, value) => {
            const res = value as {
              kind?: string;
              jobId?: string;
              ok?: boolean;
              pptxRelPath?: string;
              durationMs?: number;
              error?: string;
            };
            if (res.kind === "background" && typeof res.jobId === "string") {
              return [
                {
                  type: "text",
                  text: `Started background PPTX compile job ${res.jobId}. Use job_output(wait=true) to await completion.`,
                },
              ];
            }
            if (res.ok) {
              return [
                {
                  type: "text",
                  text: `Compiled PPTX successfully: ${res.pptxRelPath ?? "dist/deck.pptx"} (${res.durationMs ?? 0}ms). You can deliver it to the user with present.`,
                },
              ];
            }
            return [
              {
                type: "text",
                text: `PPTX compile failed: ${res.error ?? "unknown error"}`,
              },
            ];
          },
        },
        presentCall: (args) => presentCall("编译原生 PPTX", "execute", args),
        async execute(args, exec) {
          const workspaceRoot = resolveSessionWorkspace(
            ctx,
            exec,
            typeof args.workspaceRoot === "string" ? args.workspaceRoot : undefined,
          );
          const deckRelPath =
            typeof args.deckRelPath === "string" && args.deckRelPath.trim() !== ""
              ? args.deckRelPath.trim()
              : ".";
          const outRelPath =
            typeof args.outRelPath === "string" && args.outRelPath.trim() !== ""
              ? args.outRelPath.trim()
              : undefined;

          if (args.background === true) {
            const jobs = ctx.get?.("jobs") as JobRegistry | undefined;
            if (jobs !== undefined && typeof jobs.start === "function") {
              const jobId = jobs.start({
                kind: "oil-slide",
                label: `Compile PPTX (${deckRelPath})`,
                run: (): JobHooks => {
                  const controller = new AbortController();
                  const done = (async (): Promise<JobOutcome> => {
                    try {
                      const compiled = await service.compileDeckPptx(
                        {
                          ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
                          deckRelPath,
                          ...(outRelPath !== undefined ? { outRelPath } : {}),
                        },
                        controller.signal,
                      );
                      if (compiled.ok) {
                        service.notifyPreview({ deckRelPath, tab: "canvas", workspaceRoot });
                        return {
                          status: "completed",
                          detail: compiled.pptxRelPath,
                          result: `Compiled ${compiled.pptxRelPath} in ${compiled.durationMs}ms`,
                        };
                      }
                      return {
                        status: "failed",
                        detail: deckRelPath,
                        result: compiled.error ?? compiled.stderr ?? "PPTX compile failed",
                      };
                    } catch (cause) {
                      if (controller.signal.aborted) {
                        return { status: "killed", detail: deckRelPath, result: "Cancelled" };
                      }
                      return {
                        status: "failed",
                        detail: deckRelPath,
                        result: cause instanceof Error ? cause.message : String(cause),
                      };
                    }
                  })();
                  return {
                    done,
                    cancel: (reason) => {
                      if (!controller.signal.aborted) {
                        controller.abort(new Error(reason ?? "cancelled"));
                      }
                    },
                  };
                },
              });
              return asJson({ kind: "background", jobId, deckRelPath });
            }
          }

          const compiled = await service.compileDeckPptx(
            {
              ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
              deckRelPath,
              ...(outRelPath !== undefined ? { outRelPath } : {}),
            },
            exec.signal,
          );
          if (compiled.ok) {
            service.notifyPreview({ deckRelPath, tab: "canvas", workspaceRoot });
          }
          return asJson(compiled);
        },
      }),
    ),
  );

  // 3. oil_slide_open_preview
  disposers.push(
    ctx.tools.register(
      defineTool({
        name: "oil_slide_open_preview",
        description:
          "Expand the right-sidebar Oil Slide preview panel in DeepSeek Harness and refresh the deck view (switching to 'reference' for Stage-1 design drafts or 'canvas' for the live 16:9 HTML deck). Call this immediately after generating or updating reference images, HTML slides, or PPTX.",
        parameters: {
          deckRelPath: {
            type: "string",
            description:
              "Deck directory path relative to the workspace root (e.g. 'decks/my-deck' or '.'). Optional.",
          },
          tab: {
            type: "string",
            enum: ["auto", "reference", "canvas"],
            description:
              "Preferred view tab: 'reference' for design draft images, 'canvas' for live HTML slides, or 'auto'. Defaults to 'auto'.",
          },
          workspaceRoot: {
            type: "string",
            description: "Optional absolute workspace directory override.",
          },
        },
        isConcurrencySafe: () => true,
        output: {
          schema: JSON_VALUE,
          render: (_args, value) => {
            const sig = value as { deckRelPath?: string | null; tab?: string };
            const target = sig.deckRelPath ? ` (${sig.deckRelPath})` : "";
            return [
              {
                type: "text",
                text: `Opened Oil Slide right-sidebar preview${target} on tab=${sig.tab ?? "auto"}.`,
              },
            ];
          },
        },
        presentCall: (args) => presentCall("展开 Oil Slide 预览栏", "other", args),
        async execute(args, exec) {
          const workspaceRoot = resolveSessionWorkspace(
            ctx,
            exec,
            typeof args.workspaceRoot === "string" ? args.workspaceRoot : undefined,
          );
          const deckRelPath =
            typeof args.deckRelPath === "string" && args.deckRelPath.trim() !== ""
              ? args.deckRelPath.trim()
              : null;
          const rawTab = typeof args.tab === "string" ? args.tab : "auto";
          const tab =
            rawTab === "reference" || rawTab === "canvas" ? rawTab : "auto";
          const signal = service.notifyPreview({ deckRelPath, tab, workspaceRoot });
          return asJson({ ok: true, ...signal });
        },
      }),
    ),
  );

  return disposers;
}
