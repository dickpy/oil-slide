import base64
import hashlib
from io import BytesIO
from zipfile import ZipFile
from threading import Thread
from http.server import BaseHTTPRequestHandler, HTTPServer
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

    def attach_kit(self, outline, scope):
        env = dict(os.environ, XDG_CONFIG_HOME=str(self.root / "config"))
        mark = self.root / "mark.png"
        Image.new("RGBA", (90, 32), (240, 40, 90, 160)).save(mark)
        config = self.root / "kit.json"
        config.write_text(json.dumps({"name": "Studio", "logo": {"path": mark.name},
            "logoPlacement": {"corner": "bottom-left", "scope": scope, "size": "large"},
            "materials": [{"name": "Product", "asset": {"path": self.canvas.name}}]}))
        kit = self.call("brand-create", "--workspace", self.root, "--file", config, env=env)
        self.assertTrue(kit["logoPreview"].startswith("data:image/png;base64,"))
        config.write_text(json.dumps({"brandId": kit["id"], "revision": outline["outlineRevision"], "pages": outline["outline"]}))
        return self.call("edit-outline", "--file", config, env=env)

    def prime(self, count=2, pages=2, ratio="16:9", logo_scope=None):
        self.outline.write_text(json.dumps([
            {"title": "Fixture text", "content": f"Page {i + 1}", "notes": f"Note {i + 1}"}
            for i in range(pages)
        ]), encoding="utf-8")
        first = self.call("outline", "--file", self.outline, "--ratio", ratio)
        self.assertEqual(first["stage"], "outline_review")
        self.assertFalse((self.deck / "assets").exists())
        self.call("add-draft", "--number", 1, "--image", self.canvas, "--style", self.style, fail=True)
        self.call("approve-outline", "--revision", "stale", "--count", count, "--sample-page", 1, fail=True)
        if logo_scope:
            first = self.attach_kit(first, logo_scope)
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

    def test_edit_outline_brand_snapshot_and_stale_save(self):
        env = dict(os.environ, XDG_CONFIG_HOME=str(self.root / "config"))
        self.outline.write_text(json.dumps([{"title":"A","content":"B","notes":"Keep note","assets":"Logo"}]))
        initial = self.call("outline", "--file", self.outline, "--ratio", "3:4")
        template = self.root / "ref.pptx"
        Presentation().save(template)
        config = self.root / "brand.json"
        config.write_text(json.dumps({"name":"Studio","font":"Inter","colors":"#CC0033","footer":"Internal",
            "logo":{"path":"canvas.png"}, "template":{"path":"ref.pptx"}}))
        brand = self.call("brand-create", "--workspace", self.root, "--file", config, env=env)
        self.assertEqual(self.call("brand-list", env=env)[0]["id"], brand["id"])
        def amend(revision):
            config.write_text(json.dumps({"revision":revision,"brandId":brand["id"],
                "pages":[{"title":"New","content":"First","takeaway":"The main point"}, *initial["outline"]]}))
        amend(initial["outlineRevision"])
        updated = self.call("edit-outline", "--file", config, env=env)
        self.assertEqual(updated["outline"][1], initial["outline"][0])
        self.assertEqual(updated["ratio"], "3:4")
        self.assertEqual(updated["outline"][0]["takeaway"], "The main point")
        self.call("edit-outline","--file",config,fail=True, env=env)
        snapshot = self.deck / "assets/brand-presets" / brand["id"]
        self.assertTrue((snapshot / "logo.png").is_file())
        self.assertEqual((snapshot / "reference.pptx").read_bytes(),template.read_bytes())
        saved_deck = self.deck
        self.deck = self.root / "another"
        other = self.call("outline","--file",self.outline)
        amend(other["outlineRevision"])
        self.call("edit-outline","--file",config,env=env)
        self.assertTrue((self.deck / "assets/brand-presets" / brand["id"] / "logo.png").is_file())
        self.deck = saved_deck
        self.call("approve-outline","--revision",updated["outlineRevision"],"--count",1,"--sample-page",2)
        amend(updated["outlineRevision"])
        self.call("edit-outline","--file",config,fail=True,env=env)

    def test_material_kit_scope_and_portable_versions(self):
        anchor = self.prime(count=1, pages=2, ratio="3:4", logo_scope="body")
        state = self.call("status")
        kit = state["brand"]
        self.assertNotIn("logoPreview", kit)
        prompt = self.call("page-prompt", "--number", 2)
        self.assertIn("bottom-left", prompt["prompt"])
        self.assertTrue(prompt["materialReferences"][0].endswith("material-1.png"))
        self.assertNotIn("logo.png", prompt["materialReferences"])
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        pres = Presentation(self.deck / "dist/deck-images.pptx")
        with Image.open(BytesIO(pres.slides[0].shapes[0].image.blob)) as cover, Image.open(BytesIO(pres.slides[1].shapes[0].image.blob)) as body:
            self.assertEqual(cover.getpixel((40, 1390)), (255,255,255))
            self.assertNotEqual(body.getpixel((40, 1390)), cover.getpixel((40,1390)))
        self.assertEqual(pres.slides[0].shapes[0].image.blob, (self.deck / anchor["path"]).read_bytes())
        env = dict(os.environ, XDG_CONFIG_HOME=str(self.root / "config"))
        config = self.root / "update.json"
        config.write_text(json.dumps({"baseId":kit["id"], "name":"Revised",
            "logoPlacement":{"scope":"all","size":"small","corner":"top-right"}, "materials":[]}))
        new = self.call("brand-create","--workspace",self.root,"--file",config,env=env)
        self.assertEqual([i["id"] for i in self.call("brand-list", env=env)], [new["id"]])
        self.assertEqual(new["images"], ["logo.png"])
        self.assertEqual(self.call("status")["brand"], kit)

    def test_region_preview_apply_and_reject(self):
        self.prime(count=1, logo_scope="body")
        self.call("add-page","--number",2,"--image",self.canvas)
        self.call("export-images")
        output = self.deck / "dist/deck-images.pptx"
        old = output.read_bytes()
        buf = BytesIO()
        Image.new("RGB",(1536,864),"red").save(buf,"PNG")
        bodies = []
        class Endpoint(BaseHTTPRequestHandler):
            def do_POST(handler):
                bodies.append(handler.rfile.read(int(handler.headers["Content-Length"])))
                reply = json.dumps({"data":[{"b64_json":base64.b64encode(buf.getvalue()).decode()}]}).encode()
                handler.send_response(200)
                handler.end_headers()
                handler.wfile.write(reply)
            def log_message(handler,*args): pass
        with HTTPServer(("127.0.0.1",0),Endpoint) as server:
            thread = Thread(target=server.serve_forever,daemon=True)
            thread.start()
            env = dict(os.environ, XDG_CONFIG_HOME=str(self.root), OPENAI_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
                       OPENAI_API_KEY="fixture", CODEX_PPT_IMAGE_MODEL="test-image", NO_PROXY="127.0.0.1")
            args = ["propose-region","--revision",1,"--number",2,"--box",0,250,750,1000,"--feedback","Fix label"]
            try:
                for choice in ["keep","apply"]:
                    state = self.call(*args, env=env)
                    prop = state["regionProposal"]
                    self.assertEqual(old,output.read_bytes())
                    self.call(*args, env=env, fail=True)
                    page = self.deck / "assets/region-edits" / prop["id"] / "candidate.png"
                    with Image.open(page) as image, Image.open(self.deck / "assets/reference/s2.png") as original:
                        self.assertEqual(image.getpixel((1000,400)),(255,0,0))
                        self.assertTrue(all(abs(actual - expected) <= 1 for actual, expected in
                                            zip(image.getpixel((80,810)), (246,25,56))))
                        self.assertEqual(image.crop((0,0,1536,216)).tobytes(),original.crop((0,0,1536,216)).tobytes())
                    state = self.call("resolve-region","--proposal",prop["id"],"--choice",choice)
                    self.assertNotIn("regionProposal",state)
                    if choice=="keep":
                        self.assertEqual(old,output.read_bytes())
                    else:
                        self.assertEqual(state["deckRevision"],2)
                        self.assertEqual(Presentation(output).slides[1].shapes[0].image.blob,page.read_bytes())
            finally:
                server.shutdown()
                thread.join()
        self.assertEqual(len(bodies),2)
        self.assertTrue(all(b"Fix label" in body for body in bodies))

    def test_11_sample_slot_and_ratios(self):
        anchor = self.prime(count=1, pages=1, ratio="3:4")
        self.call("export-images")
        p = Presentation(self.deck / "dist/deck-images.pptx")
        self.assertAlmostEqual(p.slide_width / p.slide_height, .75, places=4)
        self.assertEqual(p.slides[0].shapes[0].image.blob, (self.deck / anchor["path"]).read_bytes())

    @unittest.skipUnless(shutil.which("editppt") and os.environ.get("OIL_TEST_EDITPPT") == "1", "optional local editppt integration")
    def test_real_editppt_serial_multi_page_round_trip(self):
        self.prime(count=1, pages=2, logo_scope="all")
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        self.call("approve-images")
        env = os.environ.copy()
        env.update(HOME=str(self.root), XDG_CONFIG_HOME=str(self.root))
        env.pop("PADDLE_OCR_TOKEN", None)
        prepared = self.call("editable-prepare", "--backend", "editppt-image-cli", env=env)
        run = Path(prepared["run"])
        self.assertEqual(json.loads((run / "deck_manifest.json").read_text())["image_backend"]["backend_id"], "openai-compatible-api")
        source = Presentation(run.parent / "conversion-input.pptx")
        with Image.open(BytesIO(source.slides[0].shapes[0].image.blob)) as image:
            self.assertEqual(image.getpixel((50, 820)), (255,255,255))
        def edit(*args):
            result = subprocess.run(["editppt", *map(str, args)], text=True, capture_output=True, env=env)
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        def rebuild(run, page_id, label):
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
                "text_boxes": [{"text": label, "box_px": [100, 100, 450, 50], "font_size": 24, "color": "#000000"}],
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
        for page_id in ("page_001", "page_002"):
            rebuild(run,page_id, f"Fixture {page_id}")
        self.assertEqual(self.call("editable-finalize", env=env)["stage"], "editable_ready")
        if shutil.which("soffice") and shutil.which("pdftoppm"):
            preview = self.call("status")["editablePreview"]
            for n in (1, 2):
                self.assertTrue((self.deck / "dist/preview" / preview / f"s{n}.png").is_file())
        self.assertTrue((self.deck / "dist/deck-images.pptx").exists())
        native = Presentation(self.deck / "dist/deck-editable.pptx")
        self.assertEqual([page.shapes[0].text for page in native.slides], ["Fixture page_001", "Fixture page_002"])
        for slide in native.slides:
            logo = slide.shapes[-1]
            self.assertEqual(logo.name, "Studio · Logo")
            self.assertEqual(logo.image.blob, (self.deck / "assets/brand-presets" / self.call("status")["brand"]["id"] / "logo.png").read_bytes())
            self.assertAlmostEqual(logo.left / native.slide_width, .03, places=3)
            self.assertAlmostEqual((logo.top+logo.height) / native.slide_height, .97, places=3)
        native.slides[0].shapes[-1].left = 12345
        native.slides[1].shapes[0].text = "Edited"
        saved = self.root / "changed.pptx"
        native.save(saved)
        self.assertEqual(Presentation(saved).slides[1].shapes[0].text, "Edited")
        from pptx.util import Inches
        # Use a distinct image to avoid embedding the original slide bitmap.
        photo = self.root / "photo.png"
        Image.new("RGB",(32,24),"green").save(photo)
        native.slides[0].shapes.add_picture(str(photo), Inches(1), Inches(1), width=Inches(1))
        native.save(self.deck / "dist/deck-editable.pptx")
        editor = self.call("open-native", "--number", 1)
        patch = self.root / "page-edits.json"
        patch.write_text(json.dumps({"version":editor["version"], "edits":[
            {"id":editor["objects"][0]["id"], "text":"Edited in the sidebar"}]}))
        self.call("save-native", "--number", 1, "--file", patch)
        old_file = (self.deck / "dist/deck-editable.pptx").read_bytes()
        self.call("revise-pages", "--revision", 1, "--number", 2, "--feedback", "Change subtitle")
        self.assertEqual((self.deck / "dist/revisions/r1/deck-editable.pptx").read_bytes(), old_file)
        Image.new("RGB",(1536,864),"#cccccc").save(self.canvas)
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        self.call("approve-images")
        update = self.call("editable-prepare", env=env)
        self.assertEqual(update["changed"],[2])
        self.assertEqual(update["reused"],1)
        self.assertFalse((Path(update["run"])/"pages/page_002").exists())
        rebuild(Path(update["run"]),"page_001","Updated slide 2")
        self.call("editable-finalize",env=env)
        current = self.deck / "dist/deck-editable.pptx"
        with ZipFile(BytesIO(old_file)) as prior, ZipFile(current) as new:
            for name in ("ppt/slides/slide1.xml","ppt/slides/_rels/slide1.xml.rels"):
                self.assertEqual(prior.read(name),new.read(name))
        native = Presentation(current)
        self.assertEqual(native.slides[0].shapes[0].text,"Edited in the sidebar")
        self.assertEqual(native.slides[0].shapes[-1].image.blob,photo.read_bytes())
        self.assertEqual(native.slides[1].shapes[0].text,"Updated slide 2")
        self.assertEqual(native.slides[0].shapes[1].left, 12345)
        self.assertEqual([s.name for s in native.slides[1].shapes].count("Studio · Logo"), 1)
        previous = current.read_bytes()
        self.call("revise-pages", "--revision", 2, "--number", 2, "--feedback", "Retain the existing visual")
        self.call("add-page", "--number", 2, "--image", self.canvas)
        self.call("export-images")
        self.call("approve-images")
        plan = self.call("editable-prepare", env=env)
        self.assertEqual((plan["changed"], plan["reused"]), ([], 2))
        self.assertFalse((Path(plan["run"]) / "deck_manifest.json").exists())
        self.call("editable-finalize", env=env)
        self.assertEqual(current.read_bytes(), previous)

        self.call("revise-pages", "--revision", 3, "--number", 1, "--number", 2, "--feedback", "Revise both")
        for n, color in [(1, "#112233"), (2, "#445566")]:
            Image.new("RGB", (1536,864), color).save(self.canvas)
            self.call("add-page", "--number", n, "--image", self.canvas)
        self.call("export-images")
        pending = self.call("inspect-native", "--number", 1)
        self.assertEqual(pending["changed"], [1,2])
        self.assertEqual(pending["objects"][0]["label"], "Edited in the sidebar")
        self.assertEqual(pending["objects"][-1]["kind"], "image")
        self.assertGreater(pending["objects"][0]["box"][2], 0)
        for n, remaining in [(2, [1]), (1, [])]:
            self.call("approve-images", "--number", n)
            update = self.call("editable-prepare", env=env)
            self.assertEqual(update["changed"], [n])
            rebuild(Path(update["run"]), "page_001", f"Selected {n}")
            self.call("editable-finalize", env=env)
            self.assertEqual(self.call("inspect-native", "--number", 2)["changed"], remaining)
            first = Presentation(current).slides[0].shapes[0].text
            self.assertEqual(first, "Edited in the sidebar" if n == 2 else "Selected 1")
            self.assertEqual(Presentation(current).slides[1].shapes[0].text, "Selected 2")
