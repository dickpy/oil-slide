# dsh-oil-slide

DeepSeek Harness (`dsh`) plugin for **Oil Slide (`oil-slide`)**.

## Install

Use DeepSeek Harness 0.2.1-rc.2 or later in the 0.2 series. Replace `web` with your profile name if needed, then restart Harness to open the Oil Slide panel.

```bash
dsh plugin --profile web add "github:oil-oil/oil-slide#path:/dsh-plugin"
```

## What It Provides

- **Skill registration**: Registers `oil-slide` (`SKILL.md`, `references/`, `scripts/`) directly from a single source via `ctx.skills.registerProvider`.
- **Right-sidebar workspace (`Oil Slide`)**:
  - **Reference Gallery**: 16:9 slide draft grid with lightbox zoom, `2×2` overview, citation copy, and one-click `修改此页` prefill into the composer.
  - **Live HTML Canvas**: Scaled 1920×1080 slide deck preview with inlined local assets, bottom thumbnail strip, fullscreen presentation mode, and draft-vs-HTML comparison.
  - **PPTX Export**: One-click export or open for compiled `.pptx` files in the toolbar.
- **Host tools**:
  - `oil_slide_doctor`: Checks Python 3.10+, Pillow, `python-pptx`, Playwright/Chromium, `oil-slide` scripts, and Oil Slide image login status.
  - `oil_slide_compile_pptx`: Compiles `web/index.html` into an editable `.pptx` via `scripts/html_to_pptx.py --audit` (with optional background job execution).
  - `oil_slide_open_preview`: Opens and refreshes the right-sidebar panel on the `reference` or `canvas` tab.

## Image Sign-In & Credits

Optional if your host already provides an image generation tool. To use the bundled Oil Slide image CLI:

```bash
node <skill>/scripts/oiloil-image.mjs login
```

Credentials are stored in `oil-slide/config.json` under your platform config directory (`$XDG_CONFIG_HOME` / `~/.config` / `%APPDATA%`). `OIL_SLIDE_TOKEN` and `OIL_TOKEN` environment overrides are also supported. Image generation uses **Oil Slide credits**. [Check your balance or top up](https://slide.oiloil.org/credits?utm_source=github&utm_medium=readme).

## Development

```bash
pnpm install
pnpm sync:assets
pnpm check
```

`pnpm release:build` runs `scripts/sync-assets.mjs` and the build, writing `bundled-assets/` (the `oil-slide` skill and brand assets) and `lib/`. Both are committed so the plugin installs straight from GitHub with no build step; rerun it and commit after changing the skill or the plugin source.
