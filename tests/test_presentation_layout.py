"""Fixtures for optional staged-slide layout, native logos, and project materials."""
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.util import Inches

SCRIPTS = Path(__file__).resolve().parents[1] / "oil-slide" / "scripts"
sys.path.insert(0, str(SCRIPTS))
import slide_workflow as slides
from slide_brand import PRESENTATION_LOGO, logo_box


class PresentationLayoutTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.config = self.root / "cfg"
        env = patch.dict(os.environ, {"XDG_CONFIG_HOME": str(self.config)})
        env.start()
        self.addCleanup(env.stop)
        self.library = self.config / "oil-slide/images"
        self.library.mkdir(parents=True)
        self.outline = self.root / "outline.json"
        self.pages = [{"title": "Sample", "content": "A"}, {"title": "Body", "content": "B"}]
        self.write_json(self.outline, self.pages)
        self.edit = self.root / "edit.json"
        self.style = self.root / "style.txt"
        self.style.write_text("Navy editorial")
        self.art = self.root / "art.png"
        self.canvas = slides.CANVASES["16:9"]
        art = Image.new("RGB", self.canvas, "white")
        draw = ImageDraw.Draw(art)
        draw.rectangle((200, 10, 300, 50), fill="blue")
        draw.rectangle((200, 820, 300, 850), fill="green")
        art.save(self.art)
        self.logo = self.add_image((85, 39), "#ef2929")
        self.reference = self.add_image((52, 46), "#8a18cc")

    def add_image(self, dims, color):
        data = BytesIO()
        Image.new("RGBA", dims, color).save(data, format="PNG")
        content = data.getvalue()
        ident = hashlib.sha256(content).hexdigest()
        (self.library / f"{ident}.png").write_bytes(content)
        return ident

    def write_json(self, path, data):
        path.write_text(json.dumps(data), encoding="utf-8")

    def call(self, project, cmd, **kwargs):
        return slides.update(project, SimpleNamespace(cmd=cmd, **kwargs))

    def configured(self, project, header, logo):
        outline = self.call(project, "outline", file=self.outline, ratio="16:9")
        self.write_json(self.edit, {"revision": outline["outlineRevision"], "pages": self.pages,
                                    "presentation": dict(headerEnabled=header, logoEnabled=logo, logoId=self.logo,
                                                         materialIds=[self.reference])})
        configured = self.call(project, "edit-outline", file=self.edit)
        self.assertNotEqual(outline["outlineRevision"], configured["outlineRevision"])
        return configured

    def sample(self, project, state):
        self.call(project, "approve-outline", revision=state["outlineRevision"], sample_page=1, count=1)
        state = self.call(project, "add-draft", number=1, style=self.style, image=self.art)
        sample = state["candidates"][0]
        self.call(project, "approve-style", number=1, sha256=sample["sha256"])
        return project / sample["path"]

    def test_four_switch_combinations_and_native_logo(self):
        full_w, full_h = self.canvas
        top = slides.header_height(full_h)
        x, y, w, h = logo_box(PRESENTATION_LOGO, self.canvas, (85, 39))
        mark_path = self.library / f"{self.logo}.png"
        for header in (False, True):
            for logo in (False, True):
                with self.subTest(header=header, logo=logo):
                    project = self.root / f"project-{header}-{logo}"
                    state = self.configured(project, header, logo)
                    sample = self.sample(project, state)
                    job = self.call(project, "page-prompt", number=2)
                    self.assertEqual(job["materialReferences"], [f"assets/presentation-inputs/{self.reference}.png"])
                    self.assertEqual("reserve the header" in job["prompt"], header)
                    self.assertEqual("do not draw a logo" in job["prompt"].lower(), logo)
                    self.assertEqual("Keep the top-right quiet" in job["prompt"], logo and not header)
                    self.assertEqual((project / job["materialReferences"][0]).read_bytes(),
                                     (self.library / f"{self.reference}.png").read_bytes())
                    with Image.open(sample) as im, Image.open(job["reference"]) as clean:
                        self.assertEqual(im.size, self.canvas)
                        self.assertEqual(im.getpixel((x+w//2, y+h//2)), (239,41,41) if logo else (255,255,255))
                        self.assertEqual(clean.getpixel((x+w//2, y+h//2)), (255,255,255))
                        strip = clean.crop((0, 0, full_w, top))
                        self.assertEqual(strip.getbbox(), (0,0,full_w,top))
                        self.assertEqual(strip.getextrema() == ((255,255),)*3, header)
                        # A mark near the bottom survives the header treatment without cropping.
                        self.assertEqual(clean.getpixel((280, full_h-25)), (0,128,0))
                    self.call(project, "add-page", number=2, image=self.art)
                    self.call(project, "export-images")
                    deck = Presentation(project / slides.IMAGE_PPTX)
                    self.assertEqual(len(deck.slides), 2)
                    self.assertEqual(deck.slides[0].shapes[0].image.blob, sample.read_bytes())

                    native = self.root / "native.pptx"
                    presentation = Presentation()
                    presentation.slide_width, presentation.slide_height = Inches(16), Inches(9)
                    for n in range(2):
                        page = presentation.slides.add_slide(presentation.slide_layouts[6])
                        page.shapes.add_textbox(Inches(1), Inches(2), Inches(5), Inches(1)).text = f"Real text {n}"
                    presentation.save(native)
                    new = slides.native_logos(project, state, [1, 2], native, self.root / "logo.pptx")
                    self.assertEqual(new != native, logo)
                    for n, page in enumerate(Presentation(new).slides):
                        self.assertEqual([s.text for s in page.shapes if s.has_text_frame], [f"Real text {n}"])
                        pictures = [s for s in page.shapes if s.shape_type == MSO_SHAPE_TYPE.PICTURE]
                        self.assertEqual(len(pictures), int(logo))
                        if logo:
                            self.assertEqual(pictures[0].image.blob, mark_path.read_bytes())
                            self.assertEqual(pictures[0].name, "Company Logo")
                            self.assertGreater(pictures[0].left, Inches(13))
                            self.assertLess(pictures[0].top, Inches(.4))

    def test_region_preserves_fixed_header_and_is_byte_identical_after_acceptance(self):
        project = self.root / "region"
        state = self.configured(project, True, True)
        self.sample(project, state)
        self.call(project, "add-page", number=2, image=self.art)
        self.call(project, "export-images")
        before = project / "assets/reference/s2.png"
        with Image.open(before) as im:
            header = im.crop((0,0,im.width,slides.header_height(im.height))).tobytes()
        with patch.object(slides, "provider_render") as mocked:
            mocked.side_effect = lambda root,prompt,refs,state,out,a,page,overlay: Image.new("RGB", self.canvas, "red").save(out)
            with self.assertRaisesRegex(ValueError, "below the fixed header"):
                self.call(project, "propose-region", number=2, revision=1, feedback="Replace", box=[0,0,900,50])
            mocked.assert_not_called()
            result = self.call(project, "propose-region", number=2, revision=1, feedback="Replace", box=[0,0,900,250])
        proposal = result["regionProposal"]
        self.assertGreater(proposal["box"][1], 100)
        candidate = project / "assets/region-edits" / proposal["id"] / "candidate.png"
        with Image.open(candidate) as im:
            self.assertEqual(im.crop((0,0,im.width,slides.header_height(im.height))).tobytes(), header)
            self.assertEqual(im.getpixel((100, 190)), (255,0,0))
        result = self.call(project, "resolve-region", proposal=proposal["id"], choice="apply")
        self.assertNotIn("regionProposal", result)
        self.assertEqual(before.read_bytes(), candidate.read_bytes())
        self.assertEqual(Presentation(project / slides.IMAGE_PPTX).slides[1].shapes[0].image.blob, candidate.read_bytes())

    def test_opted_in_layout_ignores_legacy_and_uses_portable_images(self):
        project = self.root / "migrated"
        first = self.call(project, "outline", file=self.outline, ratio="16:9")
        self.write_json(self.edit, {"name": "Old kit", "logo": {"path": "art.png"},
                                    "logoPlacement": {"corner": "bottom-left"}})
        kit = self.call(project, "brand-create", file=self.edit, workspace=self.root)
        self.write_json(self.edit, {"revision": first["outlineRevision"], "pages": self.pages, "brandId": kit["id"]})
        old = self.call(project, "edit-outline", file=self.edit)
        legacy = project / f"assets/brand-presets/{kit['id']}/logo.png"
        legacy_bytes = legacy.read_bytes()
        layout = dict(headerEnabled=False, logoEnabled=False, logoId=None, materialIds=[self.reference])
        self.write_json(self.edit, {"revision": old["outlineRevision"], "pages": self.pages, "presentation": layout})
        state = self.call(project, "edit-outline", file=self.edit)
        self.assertEqual(state["brand"], old["brand"])
        self.assertEqual(legacy.read_bytes(), legacy_bytes)
        (self.library / f"{self.reference}.png").unlink()
        self.write_json(self.edit, {"revision": state["outlineRevision"], "pages": self.pages, "presentation": layout})
        state = self.call(project, "edit-outline", file=self.edit)
        sample = self.sample(project, state)
        job = self.call(project, "page-prompt", number=2)
        self.assertNotIn("Old kit", job["prompt"])
        self.assertEqual(len(job["materialReferences"]), 1)
        self.assertTrue((project / job["materialReferences"][0]).is_file())
        self.assertEqual(sample, Path(job["reference"]))

    def test_converter_uses_logo_free_artwork_and_finalizes_separate_logo(self):
        project = self.root / "converter"
        state = self.configured(project, True, True)
        sample = self.sample(project, state)
        self.call(project, "add-page", number=2, image=self.art)
        self.call(project, "export-images")
        self.call(project, "approve-images", number=None)

        def fake_converter(args):
            if args[0] == "prepare":
                source = Presentation(args[1])
                with Image.open(BytesIO(source.slides[0].shapes[0].image.blob)) as image:
                    self.assertEqual(image.crop((0,0,image.width,slides.header_height(image.height))).getextrema(),
                                     ((255,255),)*3)
                target = args[3]
                self.write_json(target / "deck_manifest.json", {"output": "native.pptx"})
            else:
                self.assertEqual(args[:2], ["run", "finalize"])
                output = Presentation()
                output.slide_width, output.slide_height = Inches(16), Inches(9)
                for n in range(2):
                    page = output.slides.add_slide(output.slide_layouts[6])
                    page.shapes.add_textbox(Inches(1), Inches(2), Inches(5), Inches(1)).text = f"Real text {n}"
                output.save(args[2] / "native.pptx")
        with patch.object(slides, "editppt", side_effect=fake_converter), patch.object(slides, "render_editable_preview"):
            prepared = self.call(project, "editable-prepare")
            self.assertEqual(prepared["pages"], 2)
            final = self.call(project, "editable-finalize")
        self.assertEqual(final["stage"], "editable_ready")
        native = Presentation(project / slides.EDITABLE_PPTX)
        for n, page in enumerate(native.slides):
            self.assertEqual(page.shapes[0].text, f"Real text {n}")
            self.assertEqual(page.shapes[1].name, "Company Logo")
            self.assertEqual(len(page.shapes), 2)
        self.assertEqual(Presentation(project / slides.IMAGE_PPTX).slides[0].shapes[0].image.blob, sample.read_bytes())

    def test_invalid_assets_do_not_change_outline_revision(self):
        project = self.root / "bad"
        initial = self.call(project, "outline", file=self.outline, ratio="16:9")
        for logo, enabled, expected in ((None, True, "Upload a logo"), ("../outside", True, "Invalid presentation"),
                                         ("a"*64, True, "Selected presentation image is missing")):
            with self.subTest(logo=logo):
                self.write_json(self.edit, {"revision": initial["outlineRevision"], "pages": self.pages,
                                            "presentation": dict(headerEnabled=False, logoEnabled=enabled, logoId=logo,
                                                                 materialIds=[])})
                with self.assertRaisesRegex(ValueError, expected):
                    self.call(project, "edit-outline", file=self.edit)
                self.assertEqual(self.call(project, "status")["outlineRevision"], initial["outlineRevision"])


if __name__ == "__main__":
    unittest.main()
