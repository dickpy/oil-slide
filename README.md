# Oil Slide

[![MIT 许可证](https://img.shields.io/badge/license-MIT-60675f?style=flat-square)](LICENSE)

**在 AI Agent 里做 PPT，先确认大纲和设计稿，再下载纯图版或可编辑版。** 支持接入自己的 GPT Image 或 OpenAI 兼容生图渠道，可配置多个模型和备用顺序。生图费用由所选渠道结算，无需 Oil 积分。

[快速开始](#快速开始) · [生图渠道配置](#生图渠道配置) · [输出文件](#输出文件) · [上游与致谢](#上游与致谢)

## 从需求到 PPTX

| 阶段 | 你可以做什么 |
| --- | --- |
| 确认大纲 | 告诉 Agent 主题、受众和页数，确认逐页大纲。可附品牌资料、真实照片或旧 PPT。 |
| 选择设计稿 | 选一页作为样稿，决定生成 1–3 张。对照同一页的实际设计图，选定希望整套沿用的风格。 |
| 审阅图片成稿 | 选中的样稿直接成为对应页，其余页面以它作为实际图片参考生成。可单独重做未锁定的页面，再下载纯图 PPTX。 |
| 转成可编辑版 | 图片成稿确认后，按需生成独立的可编辑 PPTX。文字、基础图形和适合的表格会尽量重建为 PowerPoint 原生对象，照片和复杂插画可保留为独立图片。 |

## 快速开始

分阶段生图和纯图 PPTX 需要 Python 3.10+。在 Agent 使用的 Python 环境中安装依赖。

```bash
python3 -m pip install pillow requests python-pptx
```

### DeepSeek Harness 插件

适合在右侧面板里看大纲、选设计稿和下载 PPTX。安装后重启 Harness，打开右侧的 **Oil Slide**。如果使用其他 profile，将 `web` 换成对应名称。

```bash
dsh plugin --profile web add "github:dickpy/oil-slide#path:/dsh-plugin"
```

在面板里[配置生图渠道](#生图渠道配置)，然后在对话中发出 PPT 需求。面板里的按钮会把你确认的操作带到当前对话。安装要求和工具列表见 [DSH 插件文档](dsh-plugin/README.md)。

### 通用 Agent Skill

适用于 Codex、Claude Code 和其他支持 `SKILL.md` 的 Agent。安装后可以在对话里逐步确认大纲和设计稿。

```bash
npx skills add dickpy/oil-slide --skill oil-slide
```

可将这条需求发给 Agent 试用。

> 帮我做一份 8 页的制造业 AI 项目汇报，面向公司管理层，重点讲已经落地的场景、实际收益和下一步计划。先给我看大纲。确认后用同一页出 2 张设计稿，等我选好风格再生成整套。

## 生图渠道配置

在 **Oil Slide → 生图设置 → 添加渠道** 填写 API 根地址（例如 `https://gateway.example.com/v1`）和可选 API Key。点击「检测模型」，勾选要用的模型并保存。渠道未提供模型列表，或网关使用了自定义部署别名时，可以手动填写模型名。

在「调用顺序」选择默认模型，再加入和排序备用模型。遇到连接失败、限流或模型不可用时，系统按顺序尝试已配置的备用模型。切换时，同一份提示词和参考图会发给备用渠道。设计稿、成稿和可编辑版补图共用这套设置，均由你选的渠道计费。升级时，原来的单渠道设置会带入为默认模型。

| API 路径 | 用途 |
| --- | --- |
| `GET /models` | 读取模型列表。可选，实际生图能力以调用结果为准。 |
| `POST /images/generations` | 根据提示词生成图片。 |
| `POST /images/edits` | 上传参考图生成其余页面，或为可编辑版重绘素材。 |

纯 Skill 环境可设置 `OPENAI_BASE_URL`、`CODEX_PPT_IMAGE_MODEL` 和可选的 `OPENAI_API_KEY`。本机已保存的渠道设置优先。

<details>
<summary>查看生图设置示例</summary>

<img src="docs/assets/image-settings.png" width="460" alt="Oil Slide 生图设置。调用顺序列出默认和备用模型，API 渠道支持添加、编辑和移除。">

</details>

## 输出文件

| 文件 | 用途 |
| --- | --- |
| `dist/deck-images.pptx` | 每页使用审阅过的整页图片。适合保留每一页的视觉效果，可先下载使用。 |
| `dist/deck-editable.pptx` | 可选交付。适合继续改字、调版式和修改原生图形。 |

DSH 面板会在对应阶段显示下载入口。可编辑版按页重建并校验，两份 PPTX 分别保存。

首次生成可编辑版前，使用 `pipx` 安装随附的 `editppt`。命令中的路径相对于已安装的 `oil-slide` Skill 目录。使用 DSH 时，也可以从仓库的 `oil-slide/` 目录安装。

```bash
pipx install --force --editable ./vendor/image-to-editable-ppt/cli
editppt doctor
```

审批、改稿和续跑命令见[分阶段 PPTX 工作流](oil-slide/references/staged-pptx.md)。

## 其他使用方式

- 支持 16:9、3:4、9:16 和 1:1 画幅。可单独请求设计组图，或按需生成可编辑 HTML 演示。[Skill 使用说明](oil-slide/README.md)
- HTML 渲染和 HTML 转 PPTX 路径需要 Playwright 和 Chromium。按需做 PPTX 视觉核验时，可使用 LibreOffice，或在 macOS 使用 Keynote 与 `pdftoppm`。[HTML 还原与导出说明](oil-slide/references/restore-and-pptx.md)
- 运行 `npx -y github:dickpy/oil-slide connect .` 可把当前工作区连接到上游托管网页。网页使用上游账号和计费。[Oil Slide Studio](https://slide.oiloil.org/)

<details>
<summary>本地 MCP 配置</summary>

在 Agent 的 MCP 配置里加入以下内容。将路径替换为要授权访问的工作区。

```json
{
  "mcpServers": {
    "oil-slide-folder": {
      "command": "npx",
      "args": ["-y", "github:dickpy/oil-slide", "connect", "/path/to/my-workspace", "--mcp-stdio"]
    }
  }
}
```

</details>

<details>
<summary>查看上游设计示例</summary>

![上游 Oil Slide 横版设计示例](docs/assets/showcase.webp)

![上游 Oil Slide 竖版图文示例](docs/assets/showcase-xhs-3x4.webp)

</details>

## 开发与校验

| 路径 | 内容 |
| --- | --- |
| [`oil-slide/`](oil-slide/README.md) | 通用 Skill、提示词规则和本地脚本 |
| [`dsh-plugin/`](dsh-plugin/README.md) | DeepSeek Harness 插件、界面和宿主服务 |
| [`oil-slide/vendor/`](oil-slide/vendor/README.md) | 组装和可编辑重建所用的第三方代码 |
| [`tests/`](tests/) | Python 脚本和 PPTX 工作流测试 |

修改 Skill 或插件代码后，重新同步资产并构建插件。

```bash
python3 -m unittest discover -s tests -p "test_*.py"
pnpm --dir dsh-plugin run release:build
pnpm --dir dsh-plugin run check
```

## 上游与致谢

- 原始 Skill、DSH 插件、HTML 还原和导出基础来自 [oil-oil/oil-slide](https://github.com/oil-oil/oil-slide)。
- 风格参考和纯图 PPTX 组装代码来自 [ningzimu/codex-ppt-skill](https://github.com/ningzimu/codex-ppt-skill)。
- 可编辑对象重建、逐页校验和合并使用 [ningzimu/image-to-editable-ppt-skill](https://github.com/ningzimu/image-to-editable-ppt-skill) 的 `editppt`。

第三方提交版本和集成细节见[集成记录](oil-slide/vendor/README.md)。本项目使用 [MIT 许可证](LICENSE)。
