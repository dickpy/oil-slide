# PPTX: review outline → approve a design image → image deck → optional editability

Use this path by default for new PowerPoint requests. For an explicit HTML or social-image export, use the existing Oil Slide path instead. Never mix generated files from separate decks. Commands below use `W=(python3 /path/to/oil-slide/scripts/slide_workflow.py --deck /path/to/deck)` in Bash; elsewhere invoke the Python script with the same arguments directly. Paths should be explicit, quoted, and task-local.

## 1. Outline review: no generation yet

Create an outline JSON array in a new deck directory. Each entry needs `title` and `content`; optionally add `layout`, `notes`, and `assets` (strings; list which source assets must be preserved). Use the existing Oil Slide brand and facts requirements. Run:

```bash
"${W[@]}" outline --file /path/to/outline.json --ratio 16:9
```

Show the actual outline with each page's title/content, ask for corrections, and ask how many **actual** design images to produce (1–3). Suggest a representative content page, not always the cover. No images or PPTX before explicit acceptance of both outline and count. If the user revises the outline, call `outline` again and request approval of the new revision. The DSH panel displays the outline and count/page controls; after each state change, use the existing preview-open functionality when available, targeting this deck, or provide paths in hosts with no panel.

```bash
"${W[@]}" approve-outline --revision <current-outlineRevision> --count 3 --sample-page 2
```

## 2. Actual design samples: stop for a choice

Generate the approved count for **the same slide**, with the same approved content and canvas. Differ in palette (within brand guidelines), composition, art direction, or typography system. For inspiration see `art-directions.md` and `../vendor/codex-ppt/styles/`; do not force a single design template. Write each style specification to a short file recording palette, type hierarchy, illustration material, grid/margins and density. Bring necessary brand and source assets as reference inputs; never repaint an official logo or change factual labels.

For a GPT Image-capable host, generate the image in the host then import it:

```bash
"${W[@]}" add-draft --number 1 --style style-a.txt --image /path/to/draft-a.png
```

For the bundled Codex PPT provider CLI, install `python3 -m pip install -r <skill>/vendor/codex-ppt/requirements.txt` inside the selected environment. Use `OPENAI_API_KEY` and optionally `OPENAI_BASE_URL` and `CODEX_PPT_IMAGE_MODEL` with credentials configured outside the deck. By default the wrapper requests `gpt-image-2`; `--model` and `--size` support an explicitly configured compatible deployment. Only send task-local assets to a user-approved configured provider. Each additional local `--ref assets/brand/brand-ref.png` is passed as an image input, not just named in the prompt.

```bash
"${W[@]}" render-draft --number 1 --style style-a.txt
```

Show the normalized `assets/explore/design-XX.png` images, not just text descriptions. If the user dislikes all options, replace those numbered samples while staying in the style stage, then show the updated images. Verify text, brand and layout before asking for approval. Use the current candidate digest from state, never approve a stale candidate. User approval of one sample locks both its exact pixels and style spec:

```bash
"${W[@]}" approve-style --number 1 --sha256 <selected-candidate-current-sha256>
```

## 3. Image-only final first

The approved sample is copied byte-for-byte as the final for its original page. Do not redraw it. Use that sample as actual image reference 1 on every other page, with the locked style rules. Change the layout to match the content rather than cloning the sample. Preserve the facts, numbers and source figures. `page-prompt` returns the complete prompt and the on-disk reference path for a host image tool. For the API path, `render-page` sends the reference as an actual input and records the page. The image model can still drift page to page: review visual consistency and text before export and redo only mismatches. On a provider failure keep already recorded pages and resume missing pages. Do not silently switch provider, model, or to a non-reference generation.

```bash
"${W[@]}" page-prompt --number 1
"${W[@]}" add-page --number 1 --image /path/to/page-1.png   # host-generated path
# or: "${W[@]}" render-page --number 1
"${W[@]}" export-images
```

Wait until all pages are present and reviewed before export. Deliver `dist/deck-images.pptx` immediately, and show the pages for review. This is a PowerPoint file with an exact image per slide and native notes if supplied; its text is **not editable**. Ask if the user wants the optional reconstruction only after this deck is available. Before conversion, `revise-pages --number 3` reopens selected non-sample pages for regeneration and re-export, retaining the rest. To change the locked style sample or an already-converting deck, start a new revision in a separate deck directory.

## 4. Optional separate editable PPTX

On explicit request after reviewing the image deck, record the approval. Read the pinned [conversion skill](../vendor/image-to-editable-ppt/SKILL.md), including required runtime setup / OCR choice, reconstruction, and asset policy. Install the bundled version of the converter. Oil Slide prepares serial-local runs: the current agent reconstructs one page at a time, including multi-page decks. Each page goes through the same build, validation and record steps before the next page is claimed. After an interruption, inspect the current claim and resume it.

```bash
"${W[@]}" approve-images
pipx install --force --editable <skill>/vendor/image-to-editable-ppt/cli
editppt doctor
"${W[@]}" editable-prepare --backend builtin-imagegen  # omit backend if using the CLI provider
editppt run next /path/to/deck/editable-run --json
```

The prepared input is the image PPTX, so native notes and exact image pixels can be extracted without rendering the deck. Use the converter's page prompt, dispatch, native-object reconstruction, per-page visual checks, and record commands. Every visible text line that can be recognized should be a native text box; straightforward shapes and supported tables should be native. Repaired backgrounds and separate photos/complex illustrations may remain bitmap assets. Compare each PowerPoint rendering against its approved image for layout, alignment, typography, data and assets; repair significant differences before recording. Do not paste the original slide as a flattened background with invisible/editable text on top. Keep page reports and artifacts in the editable run, separate from the image deck. After the converter accepts the pages:

```bash
"${W[@]}" editable-finalize
```

Deliver `dist/deck-editable.pptx` and retain `dist/deck-images.pptx` for the original visual fidelity. Explain bitmap objects when applicable and distinguish a structural check from a visual comparison. DSH workflow buttons submit the requested step to the active conversation. If that composer already has text or attachments, the request is copied instead so you can send it without losing your draft. Output buttons open the DSH file viewer with its download control. A host without a panel can run the same steps conversationally.
