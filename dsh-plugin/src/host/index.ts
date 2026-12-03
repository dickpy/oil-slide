import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-typert-registry";
import Schema from "@deepseek-ai/schemastery";

import { resolvePluginAssets } from "./assets.ts";
import { OilSlideService, type OilSlideConfig } from "./service.ts";
import { registerOilSlideSkill } from "./skillProvider.ts";
import { registerOilSlideTools } from "./tools.ts";
import { registerOilSlideRoutes } from "./typert.host.ts";
import { PACKAGE_NAME } from "../shared/remote-contract.ts";

export const name = PACKAGE_NAME;

export const Config: Schema<OilSlideConfig> = Schema.object({
  defaultWorkspaceRoot: Schema.string().description(
    "Optional fallback workspace directory when no session cwd is provided.",
  ),
});

export type { OilSlideConfig as ConfigType };

export function apply(ctx: Context, config: OilSlideConfig = {}): void {
  const assets = resolvePluginAssets();
  const service = new OilSlideService(ctx, config, assets);

  // Own the same lifetime as the service, including mounts outside the Typert Loader.
  ctx.inject(["typert"], (typertCtx) => {
    typertCtx.effect(() => registerOilSlideRoutes(typertCtx.typert), "oil-slide: host remote routes");
  });

  ctx.inject(["skills"], (skillsCtx) => {
    registerOilSlideSkill(skillsCtx as never, assets);
  });

  ctx.inject(["tools"], (toolsCtx) => {
    registerOilSlideTools(toolsCtx as never, service);
  });
}
