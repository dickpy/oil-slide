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
  "创建有设计感的演示文稿与图文卡片（16:9/3:4/9:16/1:1），覆盖品牌调研、视觉生图、可编辑 HTML 核验、旧 PPT 翻新与按需原生 PPTX 交付。";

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
- **生图执行路径**：PPT 样稿与成稿通过 slide_workflow.py render-draft / render-page 请求「生图设置」中的模型顺序，转换素材使用同一配置的 editppt image。发生自动切换时，向用户说明实际使用的备用模型。未配置或全部模型失败时，保留当前进度并提示检查渠道。
- 大纲阶段让用户在右侧编辑、从 PPT 素材库选择方案及样稿数量。需要对话确认时只发一道单选题，使用当前状态的 outlineQuestionId 作为 id，接受面板提交的最新版本、页码和数量。生成前重新读取状态。已配置的企业 Logo 由工作流按位置叠加，生成或导入底图时为它留白，保留用户上传的原图。
- 圈选修改在幻灯片预览中直接生成候选并由用户决定是否采用。更新可编辑版时按 editable-prepare 返回的 changed 页码映射重建，若没有变化则直接 editable-finalize。
- **风格选择题与右侧设计图共用一个回答**：每轮样稿齐全后读取 slide-workflow.json 的 reviewId。使用宿主的结构化提问工具发一道单选题，id 必须逐字使用 reviewId，选项以“设计稿 1 · …”“设计稿 2 · …”（英文 “Design 1 · …”）标明对应候选编号。接受自由填写的改稿、换组或恢复历史版本要求；完成后刷新面板，用新的 reviewId 重新提问。用户采用后只执行一次 approve-style，使用选中候选的当前 SHA。成稿和可编辑结果使用 canvas 预览，设计稿使用 reference。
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
