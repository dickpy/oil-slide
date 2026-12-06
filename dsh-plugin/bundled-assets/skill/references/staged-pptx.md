# PPTX: review outline → approve a design image → image deck → optional editability

Use this path by default for new PowerPoint requests. For an explicit HTML or social-image export, use the existing Oil Slide path instead. Never mix generated files from separate decks. Commands below use `W=(python3 /path/to/oil-slide/scripts/slide_workflow.py --deck /path/to/deck)` in Bash; elsewhere invoke the Python script with the same arguments directly. Paths should be explicit, quoted, and task-local.

## 1. Outline review: no generation yet

Create an outline JSON array in a new deck directory. Each entry needs `title` and `content`; optionally add `layout`, `notes`, and `assets` (strings; list which source assets must be preserved). Use the existing Oil Slide brand and facts requirements. Run:

```bash
"${W[@]}" outline --file /path/to/outline.json --ratio 16:9
```

Show the actual outline with each page's title/content, ask for corrections, and ask how many **actual** design images to produce (1–3). Suggest a representative content page, not always the cover. No images or PPTX before explicit acceptance of both outline and count. If the user revises the outline, call `outline` again and request approval of the new revision. The DSH outline editor saves titles, content, page order and a brand preset directly. Read status before approving so edits from the panel are included. A preset is reusable on this host and is copied into the project when selected. Brand colors, typography, footer and optional PPT theme guide rendering. The PPT materials library accepts company logos, product or scene reference images, and reference decks. Reference images and an embedded PPT thumbnail can guide the image model. The workflow reserves space for the company logo and overlays it locally using the selected corner, size and page scope. Supply logo-free artwork when importing images. Editable reconstruction uses the clean slide artwork and restores the original logo as a separate PowerPoint picture. Saved projects retain a snapshot of the material kit. For CLI use, `brand-list` returns preset IDs and `edit-outline --file edits.json` takes `{"revision":"<outlineRevision>","pages":[...],"brandId":"<preset id>"}` (null clears a preset). In DSH, use a single question with id `outlineQuestionId` if asking for outline approval. The panel displays the outline and count/page controls; after each state change, use the existing preview-open functionality when available, targeting this deck, or provide paths in hosts with no panel.

```bash
"${W[@]}" approve-outline --revision <current-outlineRevision> --count 3 --sample-page 2
```

## 2. Actual design samples: stop for a choice

Generate the approved count for **the same slide**, with the same approved content and canvas. Differ in palette (within brand guidelines), composition, art direction, or typography system. For inspiration see `art-directions.md` and `../vendor/codex-ppt/styles/`; do not force a single design template. Write each style specification to a short file recording palette, type hierarchy, illustration material, grid/margins and density. Bring necessary brand and source assets as reference inputs; never repaint an official logo or change factual labels.

Use the DSH sidebar’s **生图设置** to add each API base URL, optional key and model IDs from discovery or manual entry. Choose the default and any backups in order. Standalone installs can set `OPENAI_BASE_URL` and `CODEX_PPT_IMAGE_MODEL` with an optional `OPENAI_API_KEY`. Saved settings take precedence. Install Pillow and requests in the active Python. Additional local `--ref` inputs are sent as reference images. If all configured routes fail, stop generation and keep recorded pages.

```bash
"${W[@]}" render-draft --number 1 --style style-a.txt
```

Show the normalized `assets/explore/design-XX.png` images, not just text descriptions. If the user dislikes all options, replace those numbered samples while staying in the style stage, then show the updated images. For a targeted revision, update the style file to include the user's changes, then run `render-draft --number N --style FILE --from-sha256 CURRENT --feedback "exact request"`. This edits the displayed image and archives the previous pixels and style. Start a fresh group with `new-design-set --review-id CURRENT_REVIEW_ID` (omit --review-id for old decks), then use render-draft for each slot without --feedback. To restore a historical sample use `restore-draft --number N --from-sha256 CURRENT --version ARCHIVED_HASH`. Always show the new images and wait again. For hosts with structured questions, ask one single-choice question whose id is the exact current reviewId from state. Prefix each option with its actual candidate number (e.g. “设计稿 2 · 官方字场” or “Design 2 · Typography”). Keep numbers when reordering options. Accept custom answers for requested changes and restore actions. Verify text, brand and layout before asking for approval. Use the current candidate digest from state, never approve a stale candidate. User approval of one sample locks both its exact pixels and style spec:

```bash
"${W[@]}" approve-style --number 1 --sha256 <selected-candidate-current-sha256>
```

## 3. Image-only final first

The approved sample is copied byte-for-byte as the final for its original page. Do not redraw it. Use that sample as actual image reference 1 on every other page, with the locked style rules. Change the layout to match the content rather than cloning the sample. Preserve the facts, numbers and source figures. `page-prompt` returns the complete prompt and the on-disk reference path for inspection. For the API path, `render-page` sends the reference as an actual input and records the page. The image model can still drift page to page: review visual consistency and text before export and redo only mismatches. The renderer reports any automatic switch to a user-configured backup and sends it the same references. If all configured models fail, keep already recorded pages and resume missing pages after the issue is resolved.

```bash
"${W[@]}" page-prompt --number 1
"${W[@]}" add-page --number 1 --image /path/to/page-1.png   # optional import of an existing user-provided image
# or: "${W[@]}" render-page --number 1
"${W[@]}" export-images
```

Wait until all pages are present and reviewed before export. Deliver `dist/deck-images.pptx` immediately, and show the pages for review. This is a PowerPoint file with an exact image per slide and native notes if supplied; its text is **not editable**. Ask if the user wants the optional reconstruction only after this deck is available. To revise the current image or editable deck, run `revise-pages --revision R --number N --feedback "user request"` (R is deckRevision, default 1). The previous downloads remain under dist/revisions/rR/. Render the pending pages and export-images again before asking about editability. Subsequent rounds use the latest page image as a reference. The sample page can be changed locally while other slides keep the approved style. Only when the user explicitly wants its style applied to the whole deck, pass --restyle for that sample, render it first, then the remaining pages. A new editable conversion uses the run path returned by editable-prepare. Keep earlier runs separate. Show the right-side slide canvas after export; download is a separate action.

For a localized change, drag a rectangle on the image deck in the DSH Slides tab. The candidate is previewed before replacing the current page. The CLI equivalent is `propose-region --number N --revision R --box LEFT TOP RIGHT BOTTOM --feedback "…"`, with coordinates measured from the top left on a 0–1000 scale. Inspect the candidate and run `resolve-region --proposal ID --choice keep` or `--choice apply` only after the user decides. The edit uses the configured image channel. Applying keeps original pixels outside the rectangle and exports a new image revision.

## 4. Optional separate editable PPTX

On explicit request after reviewing the image deck, record the approval. Read the pinned [conversion skill](../vendor/image-to-editable-ppt/SKILL.md), including required runtime setup / OCR choice, reconstruction, and asset policy. Install the bundled version of the converter. Oil Slide prepares serial-local runs: the current agent reconstructs one page at a time, including multi-page decks. Each page goes through the same build, validation and record steps before the next page is claimed. After an interruption, inspect the current claim and resume it.

```bash
"${W[@]}" approve-images
pipx install --force --editable <skill>/vendor/image-to-editable-ppt/cli
editppt doctor
"${W[@]}" editable-prepare
```

Read the plan returned by `editable-prepare`. For example, `changed: [2, 5]` maps the run's `page_001` to original slide 2 and `page_002` to slide 5. Reconstruct just those pages. Run `editppt run next <returned-run> --json` to begin or resume. If `changed` is empty, go straight to `editable-finalize`. The first conversion covers all pages. Updates reuse the project's most recent paired image and editable exports, preserving the native objects on reused pages. PowerPoint edits saved into the project editable file are included, while edits in a separately downloaded copy are outside this workflow.

The prepared input is the image PPTX for the pages identified by the plan, so native notes and exact image pixels can be extracted without rendering the deck. Use the converter's page prompt, dispatch, native-object reconstruction, per-page visual checks, and record commands. Every visible text line that can be recognized should be a native text box; straightforward shapes and supported tables should be native. Repaired backgrounds and separate photos/complex illustrations may remain bitmap assets. Compare each PowerPoint rendering against its approved image for layout, alignment, typography, data and assets; repair significant differences before recording. Do not paste the original slide as a flattened background with invisible/editable text on top. Keep page reports and artifacts in the editable run, separate from the image deck. Use the actual run path returned by editable-prepare for every converter command. After the converter accepts the pages:

```bash
"${W[@]}" editable-finalize
```

For subsequent revisions, `inspect-native --number N` reports the source pages that changed and the real native objects on page N. When the user selects a single changed page, use `approve-images --number N` and complete the returned run. Other changed pages remain pending until the user requests them. For the initial full conversion or to update all outstanding changes, use `approve-images` without a page number.

Deliver `dist/deck-editable.pptx` and retain `dist/deck-images.pptx` for the original visual fidelity. Explain bitmap objects when applicable and distinguish a structural check from a visual comparison. DSH workflow buttons submit the requested step to the active conversation. If that composer already has text or attachments, the request is copied instead so you can send it without losing your draft. The slide canvas previews the image deck directly. Editable previews render the exported PPTX using LibreOffice + pdftoppm (or supported macOS Keynote). After installing a renderer, run `preview-editable` to backfill old decks. Download buttons open the DSH file viewer with its download control. A host without a panel can run the same steps conversationally.
