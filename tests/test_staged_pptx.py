import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "oil-slide/scripts/slide_workflow.py"


class StagedPptxTest(unittest.TestCase):
    def setUp(self):
        self.root_context = tempfile.TemporaryDirectory()
        self.addCleanup(self.root_context.cleanup)
        self.root = Path(self.root_context.name)
        self.deck = self.root / "deck"
        self.outline = self.root / "outline.json"
        self.style = self.root / "style.txt"
        self.style.write_text("Navy editorial style", encoding="utf-8")
        self.canvas = self.root / "canvas.png"
        im = Image.new("RGB", (1536, 864), "white")
        draw = ImageDraw.Draw(im)
        draw.text((100, 100), "Fixture text", fill="black", font_size=46)
        im.save(self.canvas)

    def call(self, *args, fail=False, env=None):
        run = subprocess.run([sys.executable, CLI, "--deck", self.deck, *map(str, args)],
                             text=True, capture_output=True, env=env)
        if fail:
            self.assertNotEqual(run.returncode, 0, run.stdout)
            return run.stderr
        self.assertEqual(run.returncode, 0, run.stderr + run.stdout)
        return json.loads(run.stdout)

    def prime(self, count=2, pages=2, ratio="16:9"):
        self.outline.write_text(json.dumps([
            {"title": "Fixture text", "content": f"Page {i + 1}", "notes": f"Note {i + 1}"}
            for i in range(pages)
        ]), encoding="utf-8")
        first = self.call("outline", "--file", self.outline, "--ratio", ratio)
        self.assertEqual(first["stage"], "outline_review")
        self.assertFalse((self.deck / "assets").exists())
        self.call("add-draft", "--number", 1, "--image", self.canvas, "--style", self.style, fail=True)
        self.call("approve-outline", "--revision", "stale", "--count", count, "--sample-page", 1, fail=True)
        self.call("approve-outline", "--revision", first["outlineRevision"], "--count", count, "--sample-page", 1)
        first = self.call("add-draft", "--number", 1, "--image", self.canvas, "--style", self.style)
        if count > 1:
            self.call("approve-style", "--number", 1, "--sha256", first["candidates"][0]["sha256"], fail=True)
        for i in range(2, count + 1):
            first = self.call("add-draft", "--number", i, "--image", self.canvas, "--style", self.style)
        anchor = first["candidates"][-1]
        self.call("approve-style", "--number", count, "--sha256", "stale", fail=True)
        self.call("approve-style", "--number", count, "--sha256", anchor["sha256"])
        return anchor

    def test_gates_lossless_export_and_revision(self):
        anchor = self.prime()
        self.call("add-page", "--number", 1, "--image", self.canvas, fail=True)
        self.call("approve-images", fail=True)
        self.call("editable-prepare", fail=True)
        self.call("export-images", fail=True)
        page_prompt = self.call("page-prompt", "--number", 2)
        self.assertIn("Navy editorial style", page_prompt["prompt"])
        self.assertEqual(hashlib.sha256(Path(page_prompt["reference"]).read_bytes()).hexdigest(), anchor["sha256"])
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.assertEqual(self.call("export-images")["stage"], "image_ready")
        p = Presentation(self.deck / "dist/deck-images.pptx")
        self.assertEqual(len(p.slides), 2)
        self.assertEqual(p.slides[0].shapes[0].shape_type, MSO_SHAPE_TYPE.PICTURE)
        self.assertEqual(p.slides[0].shapes[0].image.blob, (self.deck / anchor["path"]).read_bytes())
        self.assertIn("Note 1", p.slides[0].notes_slide.notes_text_frame.text)
        self.call("revise-pages", "--number", 1, fail=True)
        self.assertEqual(self.call("revise-pages", "--number", 2)["stage"], "production")
        self.call("export-images", fail=True)
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        self.assertEqual(self.call("approve-images")["stage"], "converting")
        self.call("revise-pages", "--number", 2, fail=True)

    def test_design_revision_restore_and_round_identity(self):
        self.outline.write_text(json.dumps([{"title": "Fixture", "content": "Hello"}]))
        outline = self.call("outline", "--file", self.outline)
        self.call("approve-outline", "--revision", outline["outlineRevision"], "--sample-page", 1, "--count", 2)
        def draft(n, *args):
            return self.call("add-draft", "--number", n, "--image", self.canvas, "--style", self.style, *args)
        one = draft(1)["candidates"][0]
        state = draft(2)
        other = state["candidates"][1]
        ids = [state["reviewId"]]
        for color in ["red", "blue"]:
            Image.new("RGB", (1024, 576), color).save(self.canvas)
            state = draft(1, "--from-sha256", state["candidates"][0]["sha256"])
            ids.append(state["reviewId"])
            self.assertEqual(other, state["candidates"][1])
        self.assertEqual(len(set(ids)), 3)
        self.assertEqual(len(state["candidates"][0]["history"]), 2)
        latest = state["candidates"][0]["sha256"]
        self.call("restore-draft", "--number", 1, "--version", one["sha256"], "--from-sha256", "stale", fail=True)
        restored = self.call("restore-draft", "--number", 1, "--version", one["sha256"], "--from-sha256", latest)
        self.assertEqual(restored["candidates"][0]["sha256"], one["sha256"])
        self.assertIn(latest, restored["candidates"][0]["history"])
        self.call("new-design-set", "--review-id", ids[-1], fail=True)
        self.call("new-design-set", "--review-id", restored["reviewId"])
        self.assertEqual(draft(1)["stage"], "drafts")
        self.call("approve-style", "--number", 2, "--sha256", other["sha256"], fail=True)
        self.assertEqual(draft(2)["stage"], "style_review")

    def test_local_sample_and_global_revisions_preserve_prior_exports(self):
        original = self.prime(pages=3)
        for n in (2, 3):
            self.call("add-page", "--number", n, "--image", self.canvas)
        self.call("export-images")
        pptx = self.deck / "dist/deck-images.pptx"
        first = pptx.read_bytes()
        self.call("revise-pages", "--number", 1, "--feedback", "Title only", "--revision", 1)
        Image.new("RGB", (1024, 576), "red").save(self.canvas)
        state = self.call("add-page", "--number", 1, "--image", self.canvas)
        self.assertNotEqual(state["pages"]["1"]["sha256"], original["sha256"])
        self.assertEqual(self.call("page-prompt", "--number", 2)["reference"], str(self.deck / original["path"]))
        self.call("export-images")
        self.assertEqual((self.deck / "dist/revisions/r1/deck-images.pptx").read_bytes(), first)
        self.assertEqual(state["pages"]["2"], self.call("status")["pages"]["2"])
        self.call("revise-pages", "--number", 1, "--feedback", "Wrong revision", "--revision", 1, fail=True)
        self.call("approve-images")
        self.call("revise-pages", "--number", 1, "--feedback", "Use blue", "--restyle", "--revision", 2)
        self.call("add-page", "--number", 2, "--image", self.canvas, fail=True)
        Image.new("RGB", (1024, 576), "blue").save(self.canvas)
        self.call("add-page", "--number", 1, "--image", self.canvas)
        for n in (2, 3):
            job = self.call("page-prompt", "--number", n)
            self.assertIn("Use blue", job["prompt"])
            self.assertIn("style-anchors", job["reference"])
            self.call("add-page", "--number", n, "--image", self.canvas)
        self.assertEqual(self.call("export-images")["deckRevision"], 3)

    def test_11_sample_slot_and_ratios(self):
        anchor = self.prime(count=1, pages=1, ratio="3:4")
        self.call("export-images")
        p = Presentation(self.deck / "dist/deck-images.pptx")
        self.assertAlmostEqual(p.slide_width / p.slide_height, .75, places=4)
        self.assertEqual(p.slides[0].shapes[0].image.blob, (self.deck / anchor["path"]).read_bytes())

    @unittest.skipUnless(shutil.which("editppt") and os.environ.get("OIL_TEST_EDITPPT") == "1", "optional local editppt integration")
    def test_real_editppt_serial_multi_page_round_trip(self):
        self.prime(count=1, pages=2)
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        self.call("approve-images")
        env = os.environ.copy()
        env.update(HOME=str(self.root), XDG_CONFIG_HOME=str(self.root))
        env.pop("PADDLE_OCR_TOKEN", None)
        prepared = self.call("editable-prepare", "--backend", "editppt-image-cli", env=env)
        run = Path(prepared["run"])
        self.assertEqual(json.loads((run / "deck_manifest.json").read_text())["image_backend"]["backend_id"], "openai-compatible-api")
        def edit(*args):
            result = subprocess.run(["editppt", *map(str, args)], text=True, capture_output=True, env=env)
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        for page_id in ("page_001", "page_002"):
            page = run / "pages" / page_id
            next_result = subprocess.check_output(["editppt", "run", "next", run, "--json"], env=env, text=True)
            self.assertEqual(json.loads(next_result)["stage"], "rebuild_page_locally")
            self.assertEqual(json.loads(next_result)["suggested_pages"], [page_id])
            prompt = page / "worker-prompt.md"
            subprocess.run([sys.executable, ROOT / "oil-slide/vendor/image-to-editable-ppt/scripts/build-page-worker-prompt.py",
                            run, "--page", page_id, "--out", prompt], check=True, env=env, capture_output=True)
            edit("run", "dispatch", run, "--page", page_id, "--agent-id", "fixture", "--prompt-file", prompt, "--local")
            request = json.loads((page / "page_request.json").read_text())
            manifest = {
                "schema_version": 1, "source": {"width_px": request["source_size_px"]["width"], "height_px": request["source_size_px"]["height"]}, "slide": request["slide"],
                "content_box": request["content_box"],
                "text_boxes": [{"text": f"Fixture {page_id}", "box_px": [100, 100, 450, 50], "font_size": 24, "color": "#000000"}],
                "shapes": [], "images": [], "visual_inventory": [],
                "background_strategy": {"type": "native", "color": "#ffffff"},
                "quality_checks": {key: True for key in ("font_size_calibrated", "visual_inventory_matched",
                                    "background_strategy_checked", "shape_corner_geometry_checked")},
            }
            (page / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            (page / "imagegen-jobs.json").write_text('{"schema_version":1,"jobs":[]}', encoding="utf-8")
            edit("page", "build", page)
            # No separated bitmap assets in this fixture. Preview is generated by the CLI.
            Image.new("RGB", (32, 32), "white").save(page / "split_assets_contact.png")
            edit("page", "validate", page, "--report", "validation.json")
            (page / "page_result.json").write_text(json.dumps({
                "page_manifest": "manifest.json", "imagegen_jobs": "imagegen-jobs.json",
                "page_pptx": "page.pptx", "preview": "preview.png", "contact_sheet": "split_assets_contact.png",
                "validation": "validation.json", "page_result": "page_result.json",
            }), encoding="utf-8")
            edit("run", "record", run, "--page", page_id, "--agent-id", "fixture")
        self.assertEqual(self.call("editable-finalize", env=env)["stage"], "editable_ready")
        if shutil.which("soffice") and shutil.which("pdftoppm"):
            preview = self.call("status")["editablePreview"]
            for n in (1, 2):
                self.assertTrue((self.deck / "dist/preview" / preview / f"s{n}.png").is_file())
        self.assertTrue((self.deck / "dist/deck-images.pptx").exists())
        native = Presentation(self.deck / "dist/deck-editable.pptx")
        self.assertEqual([page.shapes[0].text for page in native.slides], ["Fixture page_001", "Fixture page_002"])
        native.slides[1].shapes[0].text = "Edited"
        saved = self.root / "changed.pptx"
        native.save(saved)
        self.assertEqual(Presentation(saved).slides[1].shapes[0].text, "Edited")
        old_file = (self.deck / "dist/deck-editable.pptx").read_bytes()
        self.call("revise-pages", "--revision", 1, "--number", 2, "--feedback", "Change subtitle")
        self.assertEqual((self.deck / "dist/revisions/r1/deck-editable.pptx").read_bytes(), old_file)
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        self.call("approve-images")
        self.assertNotEqual(prepared["run"], self.call("editable-prepare", env=env)["run"])
