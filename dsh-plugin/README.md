# dsh-oil-slide

Oil Slide plugin for DeepSeek Harness. Review an outline, pick from 1–3 design samples, then download the image PPTX. Generate an editable PPTX separately when you need native text and shapes. The sidebar also includes the existing HTML preview and export tools.

在 DSH 右侧面板审阅大纲、选择实际设计稿、下载纯图版和按需生成可编辑版。「生图设置」支持自定义 API、多渠道、模型检测与备用顺序。[项目首页](../README.md)

## Requirements

- **DeepSeek Harness**: `>=0.2.1-rc.2 <0.3.0-0` (Web UI / Desktop profile, e.g. `web`)
- **Node.js**: `>=22.19.0`
- **Staged image PPTX**: Python `3.10+`, Pillow, requests, and python-pptx
- **Optional editable reconstruction**: The bundled `editppt` CLI, installed from `oil-slide/vendor/image-to-editable-ppt/cli`. See [setup and verification](../oil-slide/references/staged-pptx.md#4-optional-separate-editable-pptx).
- **Optional HTML preview and compilation**: Playwright with Chromium. Run `oil_slide_doctor` in DSH for the environment check.

## Install

Replace `web` with your profile name if needed, then restart Harness to open the **Oil Slide** right-sidebar panel.

Install this fork with its prebuilt plugin and bundled skills:

```bash
dsh plugin --profile web add "github:dickpy/oil-slide#path:/dsh-plugin"
```

On an existing installation, update the plugin in the same profile and fully
restart the Harness host. Reloading the browser tab alone keeps its current
host process. A 404 from `/api/oilSlide/getImageChannels` indicates the settings
route is missing from that host.

## What It Provides

- **Single-source Skill registration**: Registers the bundled `oil-slide` skill (`SKILL.md`, `references/`, `scripts/`) via `ctx.skills.registerProvider`.
- **Studio-aligned right-sidebar workspace (`Oil Slide`)** with automatic Chinese / English UI via DSH locale:
  - **Drafts Gallery (`设计稿`)**: 16:9 design draft grid, exploration pool (`assets/explore/`), `2×2` overview, dark frosted lightbox with clickable page jump bar, citation copy, and one-click `Edit slide` prefill into the DSH composer.
  - **Live HTML Canvas (`幻灯片`)**: Scaled 1920×1080 (and portrait 3:4) deck preview with inlined local assets, lazy-mounted bottom thumbnail strip, split-curtain / full-page draft comparison, and fullscreen presentation mode.
  - **One-click Export**: Download offline single-file standalone `.html` (with interactive slide navigation intact) or compile & open native editable `.pptx`.
- **Host tools**:
  - `oil_slide_doctor`: Checks Python 3.10+, Pillow, `python-pptx`, Playwright/Chromium, `oil-slide` scripts, and custom image provider configuration.
  - `oil_slide_compile_pptx`: Compiles `web/index.html` into an editable `.pptx` via `scripts/html_to_pptx.py --audit` (with optional background job execution).
  - `oil_slide_open_preview`: Expands and refreshes the right-sidebar panel on the `reference` or `canvas` tab.

## Staged PPTX creation

Ask the DSH agent to create a PowerPoint with the Oil Slide skill. Once the agent creates the outline, the panel lets you choose the sample slide and 1–3 design images, then request the next step from the same conversation. The selected image becomes the exact final image for that slide. The original image PPTX is available first; optional conversion uses the pinned `editppt` skill with native object and page validation. Both PPTX files remain separately accessible through the DSH file viewer. Workflow buttons submit the requested step to the active DSH conversation. If its composer already contains text or attachments, the request is copied instead, without overwriting your draft. See the [workflow](../oil-slide/references/staged-pptx.md) for requirements.

## Image API settings

Open **Oil Slide → Image settings → Add provider** in the sidebar. Enter the API root (including its version prefix) and optional API key, then use **Detect models** to query `GET /models`. Choose models from the catalog or add exact model IDs manually. The catalog does not verify that a model supports image generation or edits.

Use **Model order** to select the default and order backup models across providers. On connection failures, unavailable models, rate limits, and certain other provider failures, the renderer tries the next configured model with the same prompt and references. Each provider bills its own requests. Samples, final slides, and reconstruction assets share the same settings. Saved keys stay on the DSH host. Install Pillow and requests in the Python environment used for rendering.

## Development

```bash
pnpm install
pnpm sync:assets
pnpm check
```

`pnpm release:build` runs `scripts/sync-assets.mjs` and the build, writing `bundled-assets/` (the `oil-slide` skill and brand assets) and `lib/`. Both are committed so the plugin installs straight from npm or GitHub with no build step; rerun it and commit after changing the skill or the plugin source.
