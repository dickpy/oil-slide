import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import {
  BUNDLED_SKILL_RANK,
  type SkillCandidate,
  type SkillDefinition,
  type SkillProvider,
} from "@deepseek-ai/dsh-skill";

import type { ResolvedPluginAssets } from "./assets.ts";

export const OIL_SLIDE_PROVIDER_NAME = "oil-slide";

interface ParsedFrontmatter {
  name: string;
  description: string;
  body: string;
  metadata: Record<string, unknown>;
}

const DEFAULT_DESCRIPTION =
  "创建有设计感的 16:9 演示文稿，覆盖并行品牌调研、1K 视觉定调生图、像素坐标量测、壳组装交互 HTML 核验与按需原生可编辑 PowerPoint（.pptx）交付。";

export function parseSkillMarkdown(raw: string): ParsedFrontmatter {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (match === null) {
    return {
      name: "oil-slide",
      description: DEFAULT_DESCRIPTION,
      body: raw.trim(),
      metadata: {},
    };
  }

  const header = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const metadata: Record<string, unknown> = {};
  let name = "oil-slide";
  let description = DEFAULT_DESCRIPTION;

  for (const line of header.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv === null) continue;
    const key = kv[1]?.trim() ?? "";
    let value = (kv[2] ?? "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key === "name" && value !== "") name = value;
    else if (key === "description" && value !== "") description = value;
    else if (key !== "" && value !== "") metadata[key] = value;
  }

  return { name, description, body, metadata };
}

const DSH_PLUGIN_APPENDIX = `

## DeepSeek Harness 插件工具与宿主适配（dsh-oil-slide）

- **反问工具映射**：需要前期澄清少量关键前提时，使用宿主原生 \`ask_user_question\` 工具结构化提问，无需长段文字追问。
- **生图执行路径**：DSH 插件本身不内置专有生图工具；按 \`oil_slide_doctor\` 检测到的本机环境，通过终端执行 \`node <skillDir>/scripts/oiloil-image.mjs image ...\`（未登录时运行 \`node <skillDir>/scripts/oiloil-image.mjs login\`，或调用宿主自带/已安装的生图工具）产出阶段一 \`assets/reference/s1..sN.png\`；若未登录且无宿主生图工具，自动退回「仅提示词」交付。
- **自动展开右侧预览栏（重要）**：每当生成或更新参考设计稿（如 \`s1.png\` / \`deck-2x2.png\`）、组装或更新 \`web/index.html\`、或导出 \`.pptx\` 后，**必须立即调用 \`oil_slide_open_preview\`**（传入 \`deckRelPath\` 和 \`tab: "reference"\` 或 \`"canvas"\`），自动展开并刷新右侧 Oil Slide 预览面板给用户查看。
- 执行脚本前若不确定本机依赖，可调用 \`oil_slide_doctor\` 检查 Python 3.10+、Pillow、python-pptx、Playwright/Chromium 与生图凭据状态。
- 需要将 \`web/index.html\` 编译为原生可编辑 \`.pptx\` 时，可直接调用 \`oil_slide_compile_pptx\`（支持 \`background: true\` 托管至后台任务，完成后会自动刷新右侧预览）。
`;

export function createOilSlideSkillProvider(assets: ResolvedPluginAssets): SkillProvider {
  const resourceBase = {
    kind: "directory" as const,
    path: assets.skillDir,
  };

  return {
    name: OIL_SLIDE_PROVIDER_NAME,
    async list(): Promise<readonly SkillCandidate[]> {
      const raw = await readFile(assets.skillFile, "utf8");
      const parsed = parseSkillMarkdown(raw);
      const candidate: SkillCandidate = {
        name: parsed.name,
        description: parsed.description,
        path: assets.skillFile,
        invocation: {
          modelInvocable: true,
          userInvocable: true,
        },
        provider: OIL_SLIDE_PROVIDER_NAME,
        source: "bundled",
        resourceBase,
        rank: BUNDLED_SKILL_RANK,
        locator: pathToFileURL(assets.skillFile),
        metadata: parsed.metadata,
      };
      return [candidate];
    },
    async get(candidate: SkillCandidate): Promise<SkillDefinition> {
      const raw = await readFile(assets.skillFile, "utf8");
      const parsed = parseSkillMarkdown(raw);
      return {
        name: candidate.name,
        description: candidate.description,
        path: assets.skillFile,
        invocation: candidate.invocation,
        provider: candidate.provider,
        source: candidate.source,
        resourceBase,
        content: `${parsed.body}${DSH_PLUGIN_APPENDIX}`,
        metadata: parsed.metadata,
      };
    },
  };
}

export interface SkillsRegistryContext {
  skills: {
    registerProvider: (factory: () => SkillProvider) => () => void;
  };
}

export function registerOilSlideSkill(
  ctx: SkillsRegistryContext,
  assets: ResolvedPluginAssets,
): () => void {
  const provider = createOilSlideSkillProvider(assets);
  return ctx.skills.registerProvider(() => provider);
}
