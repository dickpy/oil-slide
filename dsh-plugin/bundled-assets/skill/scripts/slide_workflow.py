#!/usr/bin/env python3
"""Persist the staged Oil Slide workflow; never call image providers implicitly."""
import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid
from types import SimpleNamespace
from slide_brand import (list_brands, save_brand, attach_brand, presentation_inputs,
                         applies, logo_box, library, PRESENTATION_LOGO)


STATE = "slide-workflow.json"
CANVASES = {"16:9": (1536, 864), "3:4": (1104, 1472), "9:16": (864, 1536), "1:1": (1024, 1024)}
VENDOR = Path(__file__).resolve().parents[1] / "vendor"
IMAGE_PPTX = "dist/deck-images.pptx"
EDITABLE_PPTX = "dist/deck-editable.pptx"


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inside(root, name):
    path = root / name
    need(path.resolve().is_relative_to(root), f"Path escapes deck: {name}")
    return path


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        pending = Path(temp.name)
    try:
        pending.write_bytes(data)
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)


def archive_file(root, source, relative):
    target = inside(root, relative)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        pending = Path(temp.name)
    try:
        shutil.copyfile(source, pending)
        pending.replace(target)
    finally:
        pending.unlink(missing_ok=True)


@contextlib.contextmanager
def lock(root):
    root.mkdir(parents=True, exist_ok=True)
    handle = inside(root, f".{STATE}.lock").open("a+b")
    try:
        if os.name == "nt":
            import msvcrt
            if handle.seek(0, 2) == 0:
                handle.write(b"0")
                handle.flush()
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        handle.close()


def header_height(height):
    return round(height * .11)


def header_enabled(state):
    return bool((state.get("presentation") or {}).get("headerEnabled"))


def canvas_image(src, out, ratio, *, header=False):
    from io import BytesIO
    from PIL import Image, ImageOps
    with Image.open(src) as raw:
        need(raw.format in {"PNG", "JPEG", "WEBP"}, "Expected a PNG, JPEG or WebP image")
        need(raw.width * raw.height <= 32_000_000, "Image exceeds 32 megapixels")
        # Normalize before showing a candidate. Later reuse this exact PNG with no
        # scaling/redrawing. If a provider returns a different aspect ratio, keep
        # all the slide text; pad rather than cropping or distorting.
        full_width, full_height = CANVASES[ratio]
        top = header_height(full_height) if header else 0
        image = ImageOps.exif_transpose(raw).convert("RGBA")
        image = ImageOps.contain(image, (full_width, full_height - top), method=Image.Resampling.LANCZOS)
        color = image.getpixel((0, 0))
        bg = Image.new("RGB", (full_width, full_height), color[:3] if color[3] == 255 else "white")
        bg.paste(image, ((full_width - image.width) // 2, top + (full_height - top - image.height) // 2), image)
        buf = BytesIO()
        bg.save(buf, format="PNG")
        atomic_write(out, buf.getvalue())


def setup_presentation(root, value):
    need(isinstance(value, dict), "Invalid presentation settings")
    header, enabled = value.get("headerEnabled"), value.get("logoEnabled")
    need(type(header) is bool and type(enabled) is bool, "Invalid presentation switches")
    logo, materials = value.get("logoId"), value.get("materialIds")
    need(isinstance(materials, list) and len(materials) <= 8, "Choose up to eight reference images")
    valid_key = lambda key: isinstance(key, str) and bool(re.fullmatch("[0-9a-f]{64}", key))
    need(all(valid_key(key) for key in materials) and (logo is None or valid_key(logo)),
         "Invalid presentation image identifier")
    need(not enabled or logo is not None, "Upload a logo before enabling it")
    materials = list(dict.fromkeys(materials))
    sources = library().parent.resolve() / "images"
    # A committed project is portable even if the global image is later removed.
    for key in dict.fromkeys([*materials, *([logo] if logo else [])]):
        target = inside(root, f"assets/presentation-inputs/{key}.png")
        if not target.is_file():
            src = sources / f"{key}.png"
            need(src.resolve().is_relative_to(sources) and src.is_file(), "Selected presentation image is missing")
            need(src.stat().st_size <= 20 << 20, "Selected presentation image is too large")
            data = src.read_bytes()
            need(len(data) <= 20 << 20 and hashlib.sha256(data).hexdigest() == key,
                 "Selected presentation image is invalid")
            atomic_write(target, data)
        need(digest(target) == key, "Project presentation image was modified")
    return dict(headerEnabled=header, logoEnabled=enabled, logoId=logo, materialIds=materials)


def slide_logo(root, state, number):
    settings = state.get("presentation")
    if settings is not None:
        if not settings["logoEnabled"]:
            return None
        key = settings["logoId"]
        logo = inside(root, f"assets/presentation-inputs/{key}.png")
        need(digest(logo) == key, "Project logo was modified")
        return logo, PRESENTATION_LOGO, "Company Logo"
    brand = state.get("brand")
    if applies(brand, number):
        return inside(root, f"assets/brand-presets/{brand['id']}/logo.png"), brand["logoPlacement"], f"{brand['name']} · Logo"
    return None


def clean_file(root, state, image, number):
    if slide_logo(root, state, number) is None:
        return image
    clean = inside(root, f"assets/logo-backgrounds/{digest(image)}.png")
    need(clean.is_file(), f"Missing logo-free artwork for page {number}")
    return clean


def place_logo(root, mark_config, clean, out):
    from io import BytesIO
    from PIL import Image
    logo_path, placement, _ = mark_config
    with Image.open(clean) as page, Image.open(logo_path) as logo:
        x, y, w, h = logo_box(placement, page.size, logo.size)
        mark = logo.convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
        merged = page.convert("RGB")
        merged.paste(mark, (x, y), mark)
        buf = BytesIO()
        merged.save(buf, format="PNG")
    data = buf.getvalue()
    background = inside(root, f"assets/logo-backgrounds/{hashlib.sha256(data).hexdigest()}.png")
    atomic_write(background, clean.read_bytes())
    atomic_write(out, data)


def import_artwork(root, state, number, image, out):
    logo = slide_logo(root, state, number)
    if logo is None:
        canvas_image(image, out, state["ratio"], header=header_enabled(state))
        return
    with tempfile.TemporaryDirectory() as tmp:
        clean = Path(tmp) / "normalized.png"
        canvas_image(image, clean, state["ratio"], header=header_enabled(state))
        place_logo(root, logo, clean, out)


def native_logos(root, state, numbers, source, out):
    """Stamp only newly reconstructed slides, before merging them into the user's file."""
    from PIL import Image
    from pptx import Presentation
    logos = [slide_logo(root, state, n) for n in numbers]
    if not any(logos):
        return source
    pres = Presentation(source)
    need(len(pres.slides) == len(numbers), "Editable conversion returned the wrong slide count")
    canvas = CANVASES[state["ratio"]]
    for slide, config in zip(pres.slides, logos):
        if config is not None:
            logo, placement, label = config
            with Image.open(logo) as image:
                box = logo_box(placement, canvas, image.size)
            dims = [round(n * axis / px) for n, axis, px in zip(
                box, (pres.slide_width, pres.slide_height) * 2, canvas * 2)]
            slide.shapes.add_picture(str(logo), *dims).name = label
    pres.save(out)
    return out


def assemble(root, state, pages, destination=IMAGE_PPTX):
    path = VENDOR / "codex-ppt" / "assemble_ppt.py"
    spec = importlib.util.spec_from_file_location("oil_codex_ppt_assemble", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    out = inside(root, destination)
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp) / "result.pptx"
        notes = {i + 1: page["notes"] for i, page in enumerate(state["outline"]) if page.get("notes")}
        with contextlib.redirect_stdout(sys.stderr):
            success = mod.create_presentation([str(p) for p in pages], str(stage), state["ratio"],
                                              speaker_notes=notes, preserve_pixels=True)
        need(success, "Image PPTX assembly failed")
        from pptx import Presentation
        from pptx.enum.shapes import MSO_SHAPE_TYPE
        result = Presentation(stage)
        need(len(result.slides) == len(pages), "PPTX page count differs from outline")
        for index, slide in enumerate(result.slides):
            need(len(slide.shapes) == 1 and slide.shapes[0].shape_type == MSO_SHAPE_TYPE.PICTURE
                 and slide.shapes[0].image.blob == pages[index].read_bytes(),
                 f"Page {index + 1} does not contain the exact approved PNG")
        stage.replace(out)


def checked_pages(root, state):
    ordered = []
    for number in range(1, len(state["outline"]) + 1):
        entry = state["pages"].get(str(number))
        need(entry is not None, f"Page {number} is missing")
        p = inside(root, entry["path"])
        need(p.is_file() and digest(p) == entry["sha256"], f"Page {number} changed on disk")
        ordered.append(p)
    return ordered


def check_editable(path, pages, clean_pages=None):
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE as Shape
    pres = Presentation(path)
    need(len(pres.slides) == len(pages), "Editable deck page count differs from image deck")
    from PIL import Image
    with Image.open(pages[0]) as src:
        need(abs(pres.slide_width / pres.slide_height - src.width / src.height) < .002,
             "Editable deck aspect ratio differs from image deck")
    for number, (slide, source) in enumerate(zip(pres.slides, pages), 1):
        def walk(shapes):
            for item in shapes:
                yield item
                if item.shape_type == Shape.GROUP:
                    yield from walk(item.shapes)
        all_shapes = list(walk(slide.shapes))
        need(any((s.has_text_frame and s.text.strip())
                 or (s.has_table and any(cell.text.strip() for cell in s.table.iter_cells()))
                 for s in all_shapes), f"Page {number} has no native editable text")
        forbidden = {digest(source)}
        if clean_pages and clean_pages[number - 1] != source:
            forbidden.add(digest(clean_pages[number - 1]))
        def original_picture(s):
            return s.shape_type == Shape.PICTURE and hashlib.sha256(s.image.blob).hexdigest() in forbidden
        need(not any(original_picture(s) for s in all_shapes),
             f"Page {number} embeds the original slide image")
    return pres


def editppt(args, *, output=False):
    # The user installs the pinned, vendored runtime in their chosen Python env.
    executable = shutil.which("editppt")
    need(executable, f"Install the bundled converter: pipx install --force --editable {VENDOR / 'image-to-editable-ppt' / 'cli'}")
    return subprocess.run([executable, *map(str, args)], check=True, text=True,
                          stdout=subprocess.PIPE if output else sys.stderr).stdout


def run_path(root, state):
    if state.get("activeEditableRun"):
        return inside(root, state["activeEditableRun"])
    revision = state.get("deckRevision", 1)
    return inside(root, "editable-run" if revision == 1 else f"dist/work/r{revision}/editable-run")


def native_plan(root, state, pages):
    from slide_incremental import previous_deck
    snapshot = state.get("nativeSnapshot")
    if snapshot:
        base = inside(root, snapshot["base"])
        hashes = snapshot["hashes"]
        need(base.is_file() and len(hashes) == len(pages), "Previous editable file or slide mapping is missing")
        return dict(base=snapshot["base"], baseHash=digest(base), hashes=hashes, total=len(pages),
                    changed=[n for n, h in enumerate(hashes, 1) if state["pages"][str(n)]["sha256"] != h])
    if state["stage"] == "editable_ready":
        file = inside(root, EDITABLE_PPTX)
        return dict(base=EDITABLE_PPTX, baseHash=digest(file), changed=[], total=len(pages),
                    hashes=[state["pages"][str(n)]["sha256"] for n in range(1, len(pages) + 1)])
    return previous_deck(root, state.get("deckRevision", 1), pages)


def archive_design(root, candidate):
    folder = f"assets/design-history/{candidate['number']}/{candidate['sha256']}"
    image = inside(root, folder + ".png")
    source = inside(root, candidate["path"])
    need(digest(source) == candidate["sha256"], "Design changed since review")
    if not image.exists():
        atomic_write(image, source.read_bytes())
    atomic_write(inside(root, folder + ".txt"), candidate["style"].encode())
    return image


def render_editable_preview(root, state, pptx):
    from verify_deck import render_pptx_to_pngs
    folder = inside(root, f"dist/preview/{digest(pptx)}")
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        result = render_pptx_to_pngs(pptx, Path(tmp))
        need(result["ok"] and len(result["images"]) == len(state["outline"]),
             result.get("error") or "Editable preview has missing pages")
        for i, image in enumerate(result["images"], 1):
            Path(image).replace(inside(root, folder / f"s{i}.png"))
    state["editablePreview"] = folder.name


def read_outline(file):
    outline = json.loads(file.read_text(encoding="utf-8"))
    return validate_outline(outline)


def validate_outline(outline):
    need(isinstance(outline, list) and 1 <= len(outline) <= 60, "Outline needs 1–60 pages")
    for index, page in enumerate(outline, 1):
        need(isinstance(page, dict) and set(page) <= {"title", "content", "takeaway", "layout", "notes", "assets"},
             f"Invalid outline page {index}")
        need(all(isinstance(page.get(k), str) and page[k].strip() for k in ("title", "content")),
             f"Page {index}: title and content are required")
        need(all(isinstance(v, str) and len(v) <= 4000 for v in page.values()),
             f"Page {index}: layout, notes and assets must be text")
    return outline


def production_prompt(root, state, number):
    need(1 <= number <= len(state["outline"]), "Page is outside the outline")
    changes = state.get("revisionsPending", {})
    revision = changes.get(str(number))
    need(number != state["samplePage"] or revision, "The approved sample is already the final image for this page")
    draft = state["approved"]
    anchor_info = state.get("styleAnchor", draft)
    anchor = inside(root, anchor_info["path"])
    need(digest(anchor) == anchor_info["sha256"], "Approved style image changed on disk")
    page = state["outline"][number - 1]
    base = (Path(__file__).resolve().parents[1] / "references/design-baseline.txt").read_text(encoding="utf-8")
    prompt = f"""Create a finished single {state['ratio']} PowerPoint slide, including the exact text.
Reference image 1 is the approved design. Preserve its palette, typography hierarchy,
texture, illustration treatment, margins and visual identity. Do not copy its page
content or force its composition on this slide. Use a distinct layout fitting the content.
Use the full canvas edge to edge, with comfortable safe margins and no browser UI.
Page {number}/{len(state['outline'])}
Title: {page['title']}
Takeaway: {page.get('takeaway','')}
Required content: {page['content']}
Layout intent: {page.get('layout','Choose a distinct content-appropriate layout')}
Strict assets: {page.get('assets','None specified; never invent a logo or data.')}
Approved visual direction: {draft['style']}
{base}"""
    if revision:
        prompt += ("\nThe last reference is the previous version of THIS page. Preserve its content and "
                   "unaffected details. Apply these user changes, which supersede earlier directions: "
                   + revision["feedback"])
    return dict(prompt=prompt, reference=str(clean_file(root, state, anchor, state["samplePage"])), canvas=CANVASES[state["ratio"]])


def provider_render(root, prompt, refs, state, out, a, page, *, overlay=True):
    brand_prompt, brand_refs = presentation_inputs(state, page)
    prompt += brand_prompt
    # Keep the style anchor first and the previously rendered page last.
    split = 1 if refs else 0
    refs = [*refs[:split], *brand_refs, *refs[split:]]
    engine = VENDOR / "image-to-editable-ppt/cli/editppt/runtime/image_gen.py"
    with tempfile.TemporaryDirectory() as tmp:
        ask = Path(tmp) / "prompt.txt"
        response = Path(tmp) / "image.png"
        ask.write_text(prompt, encoding="utf-8")
        size = a.size or "x".join(str(x) for x in CANVASES[state["ratio"]])
        command = [sys.executable, str(engine), "edit" if refs else "generate",
                   "--size", size, "--quality", a.quality,
                   "--prompt-file", str(ask), "--out", str(response)]
        if a.model:
            command += ["--model", a.model]
        for ref in refs:
            source = inside(root, ref)
            need(source.is_file(), f"Missing reference image: {ref}")
            command += ["--image", str(source)]
        subprocess.run(command, check=True, stdout=sys.stderr, cwd=root)
        if overlay:
            import_artwork(root, state, page, response, out)
        else:
            canvas_image(response, out, state["ratio"])


def update(root, a):
    file = inside(root, STATE)
    if a.cmd == "brand-list":
        return list_brands()
    if a.cmd == "brand-create":
        return save_brand(json.loads(a.file.read_text(encoding="utf-8")), a.workspace.resolve())
    if a.cmd in {"outline", "edit-outline"}:
        old = json.loads(file.read_text(encoding="utf-8")) if file.is_file() else None
        need(not old or old["stage"] == "outline_review", "The outline has already been approved")
        brand = (old or {}).get("brand")
        presentation = (old or {}).get("presentation")
        if a.cmd == "edit-outline":
            data = json.loads(a.file.read_text(encoding="utf-8"))
            need(old and old["outlineRevision"] == data["revision"], "The outline changed. Refresh and reapply your changes.")
            pages = validate_outline(data["pages"])
            ratio = old["ratio"]
            if "presentation" in data:
                presentation = setup_presentation(root, data["presentation"])
            elif "brandId" in data:
                brand = attach_brand(root, data["brandId"]) if data["brandId"] else None
        else:
            pages = read_outline(a.file)
            ratio = a.ratio
        state = dict(version=1, stage="outline_review", outline=pages, ratio=ratio,
                     outlineQuestionId=(old or {}).get("outlineQuestionId") or "oil_outline_" + uuid.uuid4().hex[:16],
                     candidates=[], approved=None, pages={})
        identity = [pages, ratio]
        if brand:
            state["brand"] = brand
            identity.append(brand["id"])
        if presentation is not None:
            state["presentation"] = presentation
            identity.append(presentation)
        state["outlineRevision"] = hashlib.sha256(json.dumps(
            identity, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
    else:
        need(file.is_file(), "Create and review an outline first")
        state = json.loads(file.read_text(encoding="utf-8"))
        stage = state["stage"]

    if a.cmd == "status":
        return state
    if a.cmd == "approve-outline":
        need(stage == "outline_review" and a.revision == state["outlineRevision"],
             "Approve the current outline revision first")
        need(1 <= a.sample_page <= len(state["outline"]), "Sample page is outside the outline")
        state.update(stage="drafts", count=a.count, samplePage=a.sample_page)
    elif a.cmd == "new-design-set":
        need(stage == "style_review", "Finish the current review round first")
        need(not a.review_id or a.review_id == state.get("reviewId"), "Design round changed")
        state["pendingDesigns"] = list(range(1, state["count"] + 1))
        state["stage"] = "drafts"
    elif a.cmd in {"add-draft", "render-draft", "restore-draft"}:
        need(stage in {"drafts", "style_review"}, "Confirm outline and draft quantity before adding designs")
        need(1 <= a.number <= state["count"], "Candidate number is outside the approved quantity")
        current = next((c for c in state["candidates"] if c["number"] == a.number), None)
        expected = getattr(a, "from_sha256", None)
        if expected:
            need(current and current["sha256"] == expected, "This design has changed. Refresh before revising.")
        history = list(current.get("history", [])) if current else []
        if current:
            old_image = archive_design(root, current)
            if current["sha256"] not in history:
                history.append(current["sha256"])
        if a.cmd == "restore-draft":
            need(a.version in history, "Unknown design version")
            source = inside(root, f"assets/design-history/{a.number}/{a.version}.png")
            need(digest(source) == a.version, "Archived design changed")
            style = source.with_suffix(".txt").read_text(encoding="utf-8")
        else:
            style = a.style.read_text(encoding="utf-8").strip()
        need(0 < len(style) <= 12000, "Provide the candidate's visual specification")
        path = f"assets/explore/design-{a.number:02}.png"
        if a.cmd == "render-draft":
            page = state["outline"][state["samplePage"] - 1]
            prompt = (f"Create a finished single {state['ratio']} slide style sample using this exact text."
                      f" Use a full canvas with safe margins. Title: {page['title']}. "
                      f"Takeaway: {page.get('takeaway','')}. Content: {page['content']}. Layout: {page.get('layout', '')}. "
                      f"Required assets: {page.get('assets', '')}. Visual specification: {style}")
            refs = a.ref
            if a.feedback:
                need(current, "Choose the design to revise first")
                refs = [clean_file(root, state, old_image, state["samplePage"]).relative_to(root), *refs]
                prompt += "\nEdit reference 1. Keep what was not requested to change. Feedback: " + a.feedback
            provider_render(root, prompt, refs, state, inside(root, path), a, state["samplePage"])
        elif a.cmd == "restore-draft":
            atomic_write(inside(root, path), source.read_bytes())
        else:
            import_artwork(root, state, state["samplePage"], a.image, inside(root, path))
        entries = [x for x in state["candidates"] if x["number"] != a.number]
        hash_now = digest(inside(root, path))
        entries.append(dict(number=a.number, path=path, sha256=hash_now, style=style,
                            history=[h for h in history if h != hash_now]))
        state["reviewId"] = "oil_style_" + uuid.uuid4().hex[:16]
        state["candidates"] = sorted(entries, key=lambda x: x["number"])
        pending_designs = state.get("pendingDesigns", [])
        if a.number in pending_designs:
            pending_designs.remove(a.number)
        state["stage"] = "style_review" if len(entries) == state["count"] and not pending_designs else "drafts"
    elif a.cmd == "approve-style":
        need(stage == "style_review", "Show the approved number of same-page candidates before choosing one")
        draft = next((x for x in state["candidates"] if x["number"] == a.number), None)
        need(draft is not None and draft["sha256"] == a.sha256, "Select the current version of a displayed design")
        source = inside(root, draft["path"])
        data = source.read_bytes()
        need(hashlib.sha256(data).hexdigest() == a.sha256, "Selected design changed on disk")
        sample = state["samplePage"]
        ref = f"assets/reference/s{sample}.png"
        atomic_write(inside(root, ref), data)
        state.update(stage="production", approved=draft, pages={str(sample): {"path":ref,"sha256":a.sha256}})
    elif a.cmd == "page-prompt":
        need(stage == "production", "Confirm a visual draft before producing pages")
        job = production_prompt(root, state, a.number)
        guidelines, references = presentation_inputs(state, a.number)
        return dict(job, prompt=job["prompt"] + guidelines, materialReferences=references)
    elif a.cmd in {"add-page", "render-page"}:
        need(stage == "production", "Confirm a visual draft before recording final images")
        pending_pages = state.get("revisionsPending", {})
        sample = str(state["samplePage"])
        if pending_pages.get(sample, {}).get("restyle"):
            need(str(a.number) == sample, "Revise the style sample before rendering other pages")
        job = production_prompt(root, state, a.number)
        rel = f"assets/reference/s{a.number}.png"
        p = inside(root, rel)
        if a.cmd == "render-page":
            refs = [Path(job["reference"]).relative_to(root), *a.ref]
            pending = state.get("revisionsPending", {}).get(str(a.number))
            if pending:
                refs.append(clean_file(root, state, inside(root, pending["previous"]), a.number).relative_to(root))
            provider_render(root, job["prompt"], refs, state, p, a, a.number)
        elif getattr(a, "approved_region", False):
            # Already normalized and composited in propose-region; use the exact reviewed image.
            atomic_write(p, a.image.read_bytes())
        else:
            import_artwork(root, state, a.number, a.image, p)
        state["pages"][str(a.number)] = dict(path=rel, sha256=digest(p))
        change = pending_pages.pop(str(a.number), None)
        if change and change.get("restyle"):
            name = f"assets/style-anchors/{digest(p)}.png"
            atomic_write(inside(root, name), p.read_bytes())
            state["styleAnchor"] = dict(path=name, sha256=digest(p))
            state["approved"] = dict(state["approved"], style=state["approved"]["style"] + "\n" + change["feedback"])
    elif a.cmd == "export-images":
        need(stage in {"production", "image_ready", "converting", "editable_ready"}, "Finish image production first")
        pages = checked_pages(root, state)
        assemble(root, state, pages)
        if stage == "production":
            state["stage"] = "image_ready"
    elif a.cmd in {"open-native", "save-native", "render-native"}:
        from slide_native import editor_page, write_edits
        need(stage == "editable_ready", "Finish editable conversion before editing the current PPTX")
        need(1 <= a.number <= len(state["outline"]), "Page is outside the deck")
        out = inside(root, EDITABLE_PPTX)
        data = out.read_bytes()
        version = hashlib.sha256(data).hexdigest()
        if a.cmd == "open-native":
            return editor_page(data, a.number)
        if a.cmd == "render-native":
            need(version == a.version, "The editable file changed")
            from verify_deck import render_pptx_to_pngs
            folder = inside(root, f"dist/preview/{version}")
            folder.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=folder) as tmp:
                snapshot = Path(tmp) / "deck.pptx"
                snapshot.write_bytes(data)
                result = render_pptx_to_pngs(snapshot, Path(tmp), number=a.number)
                need(result["ok"] and len(result["images"]) == 1, "PPTX saved. A PowerPoint preview renderer is unavailable.")
                Path(result["images"][0]).replace(inside(root, folder / f"s{a.number}.png"))
            return dict(version=version)
        changes = json.loads(a.file.read_text(encoding="utf-8"))
        need(version == changes["version"], "PPTX changed since opening this page. Reload before saving.")
        with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
            staged = Path(tmp) / "edit.pptx"
            write_edits(data, staged, a.number, changes["edits"])
            new_version = digest(staged)
            if version != new_version:
                # Cached previews from other versions are immutable; share unchanged pages.
                folder = inside(root, f"dist/preview/{new_version}")
                folder.mkdir(parents=True, exist_ok=True)
                for n in range(1, len(state["outline"])+1):
                    old = inside(root, f"dist/preview/{version}/s{n}.png")
                    target = inside(root, folder / f"s{n}.png")
                    if n != a.number and old.is_file() and not target.exists():
                        try:
                            os.link(old, target)
                        except OSError:
                            archive_file(root, old, target)
                need(digest(out) == version, "PPTX changed during save. Reload before saving.")
                staged.replace(out)
            state["editablePreview"] = new_version
            atomic_write(file, (json.dumps(state, ensure_ascii=False, indent=2) + "\n").encode())
        return dict(version=new_version)
    elif a.cmd == "inspect-native":
        from slide_incremental import native_objects
        need(1 <= a.number <= len(state["outline"]), "Page is outside the deck")
        pages = [inside(root, row["path"]) for _, row in sorted(state["pages"].items(), key=lambda pair: int(pair[0]))]
        if len(pages) != len(state["outline"]):
            return dict(changed=[], objects=[])
        plan = native_plan(root, state, pages)
        if not plan:
            return dict(changed=list(range(1, len(pages)+1)), objects=[])
        preview = f"dist/preview/{plan['baseHash']}/s{a.number}.png"
        result = dict(changed=plan["changed"], objects=native_objects(inside(root, plan["base"]), a.number),
                      file=plan["base"])
        if inside(root, preview).is_file():
            result["preview"] = preview
        return result
    elif a.cmd == "approve-images":
        need(not state.get("regionProposal"), "Review the region proposal first")
        need(stage in {"image_ready", "editable_ready"}, "Review the image PPTX before conversion")
        pages = checked_pages(root, state)
        page = getattr(a, "number", None)
        if stage == "editable_ready" or page is not None:
            plan = native_plan(root, state, pages)
            need(plan and plan["changed"], "No changed slides are awaiting conversion")
            need(page is None or page in plan["changed"], "This page does not need an update")
            token = uuid.uuid4().hex
            state["activeEditableRun"] = f"dist/work/sync-{token}/editable-run"
            if plan["base"] == EDITABLE_PPTX:
                copy = f"dist/work/sync-{token}/previous.pptx"
                archive_file(root, inside(root, EDITABLE_PPTX), copy)
                state["nativeSnapshot"] = dict(base=copy, hashes=plan["hashes"])
            state["updatePage"] = page
        need(inside(root, IMAGE_PPTX).is_file(), "Re-export the missing image PPTX before conversion")
        state["stage"] = "converting"
    elif a.cmd == "propose-region":
        need(stage in {"image_ready", "editable_ready"} and state.get("deckRevision", 1) == a.revision,
             "Finish or refresh the current revision before editing a region")
        need(not state.get("regionProposal"), "Review the existing proposal first")
        need(1 <= a.number <= len(state["outline"]) and a.feedback.strip(), "Choose a page and describe the change")
        x, y, right, bottom = a.box
        need(0 <= x < right <= 1000 and 0 <= y < bottom <= 1000, "Invalid region coordinates")
        from PIL import Image, ImageDraw
        source = clean_file(root, state, checked_pages(root, state)[a.number - 1], a.number)
        if header_enabled(state):
            h = CANVASES[state["ratio"]][1]
            # Intersect with the content area so a local edit cannot paint into the fixed band.
            y = max(y, (header_height(h)*1000 + h - 1)//h)
            need(y < bottom, "Select a region below the fixed header")
        proposal = uuid.uuid4().hex
        folder = inside(root, f"assets/region-edits/{proposal}")
        folder.mkdir(parents=True)
        with tempfile.TemporaryDirectory(dir=folder) as tmp, Image.open(source) as original:
            w, h = original.size
            box = (x*w//1000, y*h//1000, (right*w+999)//1000, (bottom*h+999)//1000)
            guide = original.convert("RGB")
            ImageDraw.Draw(guide).rectangle((box[0], box[1], box[2]-1, box[3]-1), outline="#e92940", width=max(2, w//450))
            guide_path = Path(tmp) / "guide.png"
            guide.save(guide_path)
            generated = Path(tmp) / "generated.png"
            provider_render(root, "Edit the first full slide, keeping all elements aligned. The last image marks "
                            "the edit area in red. Return the full slide without the red border. User feedback: " +
                            a.feedback, [source.relative_to(root), guide_path.relative_to(root)], state, generated, a, a.number, overlay=False)
            with Image.open(generated) as result:
                merged = original.convert("RGB")
                merged.paste(result.crop(box), box[:2])
                candidate = folder / "candidate.png"
                logo = slide_logo(root, state, a.number)
                if logo is not None:
                    clean = Path(tmp) / "merged.png"
                    merged.save(clean)
                    place_logo(root, logo, clean, candidate)
                else:
                    merged.save(candidate)
        state["regionProposal"] = dict(id=proposal, number=a.number, revision=a.revision, box=[x, y, right, bottom],
                                       feedback=a.feedback, sha256=digest(folder / "candidate.png"))
    elif a.cmd == "resolve-region":
        item = state.get("regionProposal")
        need(item and item["id"] == a.proposal, "The proposal has already been resolved or replaced")
        if a.choice == "keep":
            need(not item.get("applying"), "Finish applying this proposal")
        else:
            candidate = inside(root, f"assets/region-edits/{item['id']}/candidate.png")
            need(digest(candidate) == item["sha256"], "Proposal changed on disk")
            rev, page = item["revision"], item["number"]
            if not item.get("applying"):
                need(state.get("deckRevision", 1) == rev and stage in {"image_ready", "editable_ready"}, "Stale proposal")
                item["applying"] = True
                atomic_write(file, json.dumps(state, ensure_ascii=False).encode())
            if state.get("deckRevision", 1) == rev:
                state = update(root, SimpleNamespace(cmd="revise-pages", revision=rev, number=[page], restyle=False,
                                                     feedback=item["feedback"], applying=True))
            need(state.get("deckRevision") == rev + 1, "Proposal revision no longer active")
            if state["stage"] == "production":
                if str(page) not in state["pages"]:
                    state = update(root, SimpleNamespace(cmd="add-page", number=page, image=candidate,
                                                         approved_region=True))
                state = update(root, SimpleNamespace(cmd="export-images"))
        del state["regionProposal"]
    elif a.cmd == "revise-pages":
        need(not state.get("regionProposal") or getattr(a, "applying", False), "Review the region proposal first")
        need(stage in {"image_ready", "editable_ready", "converting"}, "Finish the current page revision first")
        feedback = (a.feedback or "").strip()
        sample = state["samplePage"]
        numbers = set(a.number)
        need(all(1 <= n <= len(state["outline"]) for n in numbers), "Page is outside the deck")
        need(feedback or (sample not in numbers and stage == "image_ready"),
             "Provide feedback for this revision")
        need(not a.restyle or (feedback and numbers == {sample}), "Restyle from the sample page")
        rev = state.get("deckRevision", 1)
        if a.revision is not None:
            need(rev == a.revision, "This deck revision has already changed")
        pages = checked_pages(root, state)
        archive = f"dist/revisions/r{rev}"
        for output in [IMAGE_PPTX] + ([EDITABLE_PPTX] if stage == "editable_ready" else []):
            source = inside(root, output)
            archive_file(root, source, f"{archive}/{source.name}")
        if stage == "editable_ready":
            hashes = (state.get("nativeSnapshot") or {}).get("hashes") or [state["pages"][str(n)]["sha256"] for n in range(1,len(pages)+1)]
            state["nativeSnapshot"] = dict(base=f"{archive}/deck-editable.pptx", hashes=hashes)
        state.pop("activeEditableRun", None)
        state.pop("updatePage", None)
        if a.restyle:
            numbers = set(range(1, len(pages) + 1))
        pending = {}
        for number in sorted(numbers):
            old = f"{archive}/s{number}.png"
            atomic_write(inside(root, old), pages[number - 1].read_bytes())
            pending[str(number)] = dict(previous=old, feedback=feedback, restyle=a.restyle and number == sample)
            del state["pages"][str(number)]
        state["revisionsPending"] = pending
        state["deckRevision"] = rev + 1
        state.pop("editablePreview", None)
        state["stage"] = "production"
    elif a.cmd == "editable-prepare":
        need(stage == "converting", "Confirm the image deck and request editable PPTX first")
        pages = checked_pages(root, state)
        target = run_path(root, state)
        plan_file = inside(root, target.parent / (target.name + "-oil-update.json"))
        target.mkdir(parents=True, exist_ok=True)
        if plan_file.exists():
            plan = json.loads(plan_file.read_text(encoding="utf-8"))
        else:
            plan = None if (target / "deck_manifest.json").exists() else native_plan(root, state, pages)
            if state.get("updatePage") is not None:
                need(plan and state["updatePage"] in plan["changed"], "Page changed during preparation")
                plan["changed"] = [state["updatePage"]]
            atomic_write(plan_file, json.dumps(plan).encode())
        changed = plan["changed"] if plan else list(range(1, len(pages)+1))
        if not changed:
            return dict(run=str(target), pages=0, changed=[], reused=len(pages), next=["editable-finalize"])
        if not (target / "deck_manifest.json").is_file():
            source = inside(root, IMAGE_PPTX)
            if plan or any(slide_logo(root, state, n) for n in changed):
                source = target.parent / "conversion-input.pptx"
                assemble(root, dict(state, outline=[state["outline"][n-1] for n in changed]),
                         [clean_file(root, state, pages[n-1], n) for n in changed], source)
            command = ["prepare", source, "--job-dir", target, "--serial-local"]
            command += ["--image-backend", "openai-compatible-api"]
            editppt(command)
        else:
            manifest = json.loads((target / "deck_manifest.json").read_text(encoding="utf-8"))
            if (manifest.get("image_backend") or {}).get("backend_id") != "openai-compatible-api":
                editppt(["run", "backend", target, "--mode", "openai-compatible-api"])
        return dict(run=str(target), pages=len(changed), changed=changed, reused=len(pages)-len(changed),
                    next=["editppt", "run", "next", str(target), "--json"])
    elif a.cmd == "editable-finalize":
        need(stage == "converting", "Approve image conversion before finalizing an editable PPTX")
        pages = checked_pages(root, state)
        target = run_path(root, state)
        out = inside(root, EDITABLE_PPTX)
        with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
            plan_file = inside(root, target.parent / (target.name + "-oil-update.json"))
            plan = json.loads(plan_file.read_text(encoding="utf-8")) if plan_file.is_file() else None
            result = None
            if not plan or plan["changed"]:
                editppt(["run", "finalize", target])
                manifest = json.loads((target / "deck_manifest.json").read_text(encoding="utf-8"))
                result = inside(target.resolve(), manifest["output"])
                need(result.is_file(), "Converter did not produce an editable PPTX")
                rebuilt = plan["changed"] if plan else list(range(1, len(pages)+1))
                result = native_logos(root, state, rebuilt, result, Path(tmp) / "with-logos.pptx")
            staged = Path(tmp) / "result.pptx"
            if plan:
                base = inside(root, plan["base"])
                need(digest(base) == plan["baseHash"], "Previous editable PPTX changed during conversion")
                from slide_incremental import patch_native_slides
                patch_native_slides(base, result, plan["changed"], staged)
            else:
                shutil.copyfile(result, staged)
            check_editable(staged, pages, [clean_file(root, state, p, n) for n, p in enumerate(pages, 1)])
            staged.replace(out)
        hashes = [state["pages"][str(n)]["sha256"] for n in range(1, len(pages)+1)]
        if plan and plan.get("hashes"):
            changed = set(plan["changed"])
            hashes = [h if n in changed else plan["hashes"][n-1] for n, h in enumerate(hashes, 1)]
        state["nativeSnapshot"] = dict(base=EDITABLE_PPTX, hashes=hashes)
        state.pop("editablePreview", None)
        state.pop("activeEditableRun", None)
        state.pop("updatePage", None)
        state["stage"] = "editable_ready"
        try:
            render_editable_preview(root, state, out)
        except (OSError, ValueError, ImportError, subprocess.SubprocessError) as exc:
            print(f"Editable PPTX saved. Preview unavailable: {exc}", file=sys.stderr)
    elif a.cmd == "preview-editable":
        need(stage == "editable_ready", "Finish editable conversion first")
        render_editable_preview(root, state, inside(root, EDITABLE_PPTX))
    atomic_write(file, (json.dumps(state, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    return state


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--deck", required=True, type=Path)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("edit-outline").add_argument("--file", required=True, type=Path)
    brand = sub.add_parser("brand-create")
    brand.add_argument("--file", required=True, type=Path)
    brand.add_argument("--workspace", required=True, type=Path)
    for name in ("inspect-native", "open-native", "render-native", "save-native"):
        command = sub.add_parser(name)
        command.add_argument("--number", type=int, required=True)
        if name == "save-native":
            command.add_argument("--file", type=Path, required=True)
        if name == "render-native":
            command.add_argument("--version", required=True)
    sub.add_parser("approve-images").add_argument("--number", type=int)
    for cmd in ["brand-list", "status", "export-images", "editable-finalize", "preview-editable"]:
        sub.add_parser(cmd)
    revise = sub.add_parser("revise-pages")
    revise.add_argument("--feedback")
    revise.add_argument("--restyle", action="store_true")
    revise.add_argument("--revision", type=int)
    revise.add_argument("--number", required=True, type=int, action="append")
    outline = sub.add_parser("outline")
    outline.add_argument("--file", required=True, type=Path)
    outline.add_argument("--ratio", choices=CANVASES, default="16:9")
    confirm = sub.add_parser("approve-outline")
    confirm.add_argument("--revision", required=True)
    confirm.add_argument("--count", required=True, type=int, choices=(1, 2, 3))
    confirm.add_argument("--sample-page", required=True, type=int)
    def render_args(command):
        command.add_argument("--model", help="Model alias for an explicitly configured environment channel")
        command.add_argument("--size", help="Override API size, e.g. auto on providers with fixed sizes")
        command.add_argument("--quality", choices=["low", "medium", "high", "auto"], default="high")
        command.add_argument("--ref", action="append", default=[], help="Task-local asset, relative to deck")

    region = sub.add_parser("propose-region")
    region.add_argument("--number", required=True, type=int)
    region.add_argument("--revision", required=True, type=int)
    region.add_argument("--box", nargs=4, required=True, type=int)
    region.add_argument("--feedback", required=True)
    render_args(region)
    resolve = sub.add_parser("resolve-region")
    resolve.add_argument("--proposal", required=True)
    resolve.add_argument("--choice", required=True, choices=["keep", "apply"])
    for cmd in ("add-draft", "render-draft"):
        draft = sub.add_parser(cmd)
        draft.add_argument("--number", required=True, type=int)
        draft.add_argument("--from-sha256")
        draft.add_argument("--style", required=True, type=Path)
        if cmd == "add-draft":
            draft.add_argument("--image", required=True, type=Path)
        else:
            draft.add_argument("--feedback")
            render_args(draft)
    sub.add_parser("new-design-set").add_argument("--review-id")
    restore = sub.add_parser("restore-draft")
    restore.add_argument("--number", type=int, required=True)
    restore.add_argument("--version", required=True)
    restore.add_argument("--from-sha256", required=True)
    choose = sub.add_parser("approve-style")
    choose.add_argument("--number", required=True, type=int)
    choose.add_argument("--sha256", required=True)
    for cmd in ("page-prompt", "add-page", "render-page"):
        p2 = sub.add_parser(cmd)
        p2.add_argument("--number", required=True, type=int)
        if cmd == "add-page":
            p2.add_argument("--image", required=True, type=Path)
        elif cmd == "render-page":
            render_args(p2)
    sub.add_parser("editable-prepare").add_argument("--backend", choices=["openai-compatible-api", "editppt-image-cli"])
    return p


def main():
    args = parser().parse_args()
    root = args.deck.resolve()
    try:
        if args.cmd in {"status", "page-prompt", "brand-list", "brand-create", "inspect-native", "open-native", "render-native"}:
            result = update(root, args)
        else:
            with lock(root):
                result = update(root, args)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError, ImportError, subprocess.CalledProcessError) as e:
        print(f"Oil Slide: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
