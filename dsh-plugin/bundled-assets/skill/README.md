# Oil Slide (`oil-slide`)

面向支持 `SKILL.md` 的 Agent。先确认逐页大纲和 1–3 张实际设计稿，再交付纯图 PPTX。也可以从已确认的图片逐页重建可编辑版，或单独使用 HTML 演示流程。

## 安装

使用 Skill CLI 安装：

```bash
npx skills add dickpy/oil-slide --skill oil-slide
```

也可以将本目录（`oil-slide/`）直接复制到宿主对应的 Skill 目录。纯图 PPTX 需要以下 Python 依赖。

```bash
python3 -m pip install python-pptx pillow requests
```

可编辑 PPTX 需先[安装随附的 editppt](references/staged-pptx.md#4-optional-separate-editable-pptx)。HTML 渲染和编译还需要 `playwright` 和 Chromium。

## 执行模式

- **默认 PPTX 流程**：确认大纲和 1–3 张样稿数量 → 选择实际设计图 → 用已选图生成纯图 PPTX → 可选地转换为可编辑 PPTX。详见[分阶段 PPTX](references/staged-pptx.md)。
- **传统组图 / HTML**：交付设计组图与总览，再按需还原 HTML。
- **一步到位全交付**：连续跑完调研、生图、HTML 还原、原生 `.pptx` 编译与并排核验。
- **仅网页演示**：通过 HTML 核验（`--skip-pptx`）即结束，不编译 `.pptx`。

此外也支持**仅提示词**（无生图环境或只需提示词包）与**单页改稿**（只重绘并复验指定页）。

## 设计基线

每页生图提示词末尾都会固定追加 [`references/design-baseline.txt`](references/design-baseline.txt) 中的一段话，它来自 55 张 1K 图的对照实验，用于稳定版面水准、禁掉常见模板杂物并保留安静的背景细节；完整写法与实验结论见 [`references/prompt-compiler.md`](references/prompt-compiler.md)。

## 随附脚本清单

核心脚本的调用方式见 [`SKILL.md`](SKILL.md)。

| 脚本 | 用途 |
| --- | --- |
| [`scripts/slide_workflow.py`](scripts/slide_workflow.py) | 记录大纲与设计稿确认，生成纯图成稿并调用可编辑重建流程 |
| [`scripts/brand_ref.py`](scripts/brand_ref.py) | 生成透明 Logo（深浅双版）与 `1280×720` 品牌参考卡 |
| [`scripts/oiloil-image.mjs`](scripts/oiloil-image.mjs) | 调用自定义渠道的生图 CLI（Node 22+，复用本地 Python 生图依赖） |
| [`scripts/oiloil-connect.mjs`](scripts/oiloil-connect.mjs) | 本机文件夹连接器与本地 MCP stdio 服务（Node 22+ 零依赖，支持 `connect <folder> [--allow-write]` 与 `--mcp-stdio`） |
| [`scripts/crop_asset.py`](scripts/crop_asset.py) | 本地坐标裁切，支持遮罩、去底与边缘渐隐 |
| [`scripts/prepare_plate.py`](scripts/prepare_plate.py) | 压缩 >2 MiB 参考图（`prepare-ref`）、提取无构图色卡（`style-swatch`）与拼总览图（`stitch`） |
| [`scripts/measure_slide_layout.py`](scripts/measure_slide_layout.py) | 吸色、底图纹理判定与 `1920×1080` 坐标骨架量测 |
| [`scripts/deck_shell.py`](scripts/deck_shell.py) | 确定性组装无缝 `1920×1080` HTML 舞台 |
| [`scripts/html_to_pptx.py`](scripts/html_to_pptx.py) | 通用 HTML→原生 `.pptx` 编译器（锁定 `<p:bg>`、原生表格/虚线、自动转码 WEBP） |
| [`scripts/render_gradient.py`](scripts/render_gradient.py) | 无色带平滑渐变底图生成（可选） |
| [`scripts/verify_deck.py`](scripts/verify_deck.py) | `--skip-pptx` 快速 HTML 核验与 HTML/PPTX 双端并排对比 |

## 环境要求与生图配置

- **Python 与渲染**：Python 3.10+、`Pillow`、`python-pptx`、`Playwright` + Chromium；PPTX 视觉核验优先 LibreOffice（`soffice`），macOS 可回退 Keynote + `pdftoppm`。
- **字体回退**：`deck_shell.py` 优先匹配本机已安装的阿里巴巴普惠体 3.0、阿里妈妈数黑体、朱雀仿宋、思源宋体与 Plus Jakarta Sans / Space Grotesk / IBM Plex Mono，未安装时自动回退系统字体，无需额外联网下载。
- **生图渠道**：在 DSH 的「生图设置」添加 API 渠道，通过检测或手动录入选择模型，再设置默认与备用顺序。独立安装可通过 `OPENAI_BASE_URL`、`CODEX_PPT_IMAGE_MODEL` 和可选的 `OPENAI_API_KEY` 配置。

## 适用边界与许可

- 支持 16:9 演示、3:4 图文、9:16 竖屏和 1:1 方形画布。
- 本 Skill 基于 [MIT License](LICENSE) 开源。
