#!/usr/bin/env python3
"""Regression tests for PPTX image/border/size fidelity, verify_deck parity/warnings/headline-scale, and crop_asset matte-bg."""
from __future__ import annotations

import json
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.util import Inches, Pt

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "oil-slide" / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import crop_asset as ca
import deck_shell as ds
import html_to_pptx as h2p
import verify_deck as vd


def _make_textured_photo(size: tuple[int, int], seed: int = 7) -> Image.Image:
    rng = random.Random(seed)
    w, h = size
    im = Image.new("RGB", (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            n = rng.randint(-28, 28)
            r = max(0, min(255, int(40 + (x * 160) // max(1, w) + n)))
            g = max(0, min(255, int(60 + (y * 140) // max(1, h) + n)))
            b = max(0, min(255, int(110 + ((x + y) * 80) // max(1, w + h) + n)))
            px[x, y] = (r, g, b)
    return im


class TestHtmlToPptxFidelityUpgrades(unittest.TestCase):
    """Verify eager image loading, CSS border preservation on <img>, and opaque image compression."""

    def test_lazy_img_eager_load_css_border_and_opaque_jpeg_compression(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)

            # 1) Large opaque textured PNG (> 500 KB) -> should compress cleanly to JPEG inside PPTX
            photo_png = assets_dir / "hero-photo.png"
            _make_textured_photo((900, 600), seed=11).save(photo_png, format="PNG")
            self.assertGreater(photo_png.stat().st_size, 500_000)

            # 2) Large opaque textured WebP -> should encode as JPEG inside PPTX (not bloated PNG)
            photo_webp = assets_dir / "side-photo.webp"
            _make_textured_photo((800, 600), seed=23).save(photo_webp, format="WEBP", quality=88)

            # 3) Transparent RGBA WebP -> must remain lossless PNG preserving alpha
            alpha_webp = assets_dir / "cutout.webp"
            cut = Image.new("RGBA", (320, 320), (0, 0, 0, 0))
            ImageDraw.Draw(cut).ellipse((30, 30, 290, 290), fill=(30, 120, 220, 200))
            cut.save(alpha_webp, format="WEBP", lossless=True)

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:80px; font-size:64px; font-weight:700; color:#13202C; margin:0; }"
                            ".sub { position:absolute; left:80px; top:170px; font-size:28px; color:#334155; margin:0; }"
                            ".framed-img { position:absolute; left:80px; top:260px; width:900px; height:600px; border:2px solid #94A3B8; box-sizing:border-box; }"
                            ".cut-img { position:absolute; left:1120px; top:260px; width:320px; height:320px; }"
                        ),
                        "html": (
                            '<h1 class="h1">Framed Illustration &amp; Compression</h1>'
                            '<p class="sub">Direct local image preserves border and compresses opaque payload</p>'
                            '<img class="framed-img" src="../assets/hero-photo.png" alt="framed" />'
                            '<img class="cut-img" src="../assets/cutout.webp" alt="cutout" />'
                        ),
                    },
                    {
                        "slide_number": 2,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h2 { position:absolute; left:80px; top:80px; font-size:56px; font-weight:700; color:#13202C; margin:0; }"
                            ".p2 { position:absolute; left:80px; top:164px; font-size:26px; color:#334155; margin:0; }"
                            ".lazy-img { position:absolute; left:80px; top:250px; width:800px; height:600px; border-left:4px solid #0F766E; border-bottom:2px dashed #64748B; box-sizing:border-box; }"
                        ),
                        "html": (
                            '<h2 class="h2">Lazy Image Must Never Drop</h2>'
                            '<p class="p2">Slide 2 lazy-loaded WebP must be eagerly decoded and exported</p>'
                            '<img class="lazy-img" loading="lazy" src="../assets/side-photo.webp" alt="lazy" />'
                        ),
                    },
                ],
                theme={"title": "Fidelity Upgrade Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            pptx_path = td / "dist" / "deck.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            self.assertEqual(res["compiled_slides"][0]["dropped_images"], [])
            self.assertEqual(res["compiled_slides"][1]["dropped_images"], [])

            prs = Presentation(str(pptx_path))
            self.assertEqual(len(prs.slides), 2)

            # Slide 1: 2 pictures (framed opaque JPEG + transparent PNG)
            s1_pics = [sh for sh in prs.slides[0].shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]
            self.assertEqual(len(s1_pics), 2)
            # First picture (hero-photo.png) must be compressed to JPEG and carry native border line (#94A3B8)
            framed_pic = s1_pics[0]
            self.assertEqual(framed_pic.image.content_type, "image/jpeg")
            self.assertEqual(str(framed_pic.line.color.rgb).upper(), "94A3B8")
            self.assertAlmostEqual(framed_pic.line.width.pt, 1.0, delta=0.15)
            # Second picture (cutout.webp) must stay PNG with transparency preserved
            cut_pic = s1_pics[1]
            self.assertEqual(cut_pic.image.content_type, "image/png")

            # Slide 2: lazy-loaded WebP exported cleanly as JPEG, plus native partial border shapes
            s2_pics = [sh for sh in prs.slides[1].shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]
            self.assertEqual(len(s2_pics), 1)
            self.assertEqual(s2_pics[0].image.content_type, "image/jpeg")
            # Opaque compression keeps total 2-slide PPTX (containing BOTH high-noise photos)
            # dramatically smaller than even the first raw PNG alone (~450 KB vs >900 KB for 1 PNG / >1.7 MB for 2 PNGs)
            self.assertLess(pptx_path.stat().st_size, int(photo_png.stat().st_size * 0.60))

            # End-to-end verify_deck CLI passes on the clean compiled deck
            verify_out = td / "verify-ok"
            p_ok = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "verify_deck.py"),
                    "--html",
                    str(html_path),
                    "--pptx",
                    str(pptx_path),
                    "--out-dir",
                    str(verify_out),
                    "--no-render",
                    "--json",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(p_ok.returncode, 0, msg=p_ok.stderr + p_ok.stdout)
            ok_rep = json.loads(p_ok.stdout)
            self.assertTrue(ok_rep["verification_ok"], msg=ok_rep)

            # Now strip the picture from Slide 2 in a copy of the PPTX and verify verify_deck blocks it!
            broken_pptx = td / "dist" / "broken.pptx"
            prs_broken = Presentation(str(pptx_path))
            s2 = prs_broken.slides[1]
            for sh in list(s2.shapes):
                if sh.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    sh._element.getparent().remove(sh._element)
            prs_broken.save(str(broken_pptx))

            verify_bad = td / "verify-bad"
            p_bad = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "verify_deck.py"),
                    "--html",
                    str(html_path),
                    "--pptx",
                    str(broken_pptx),
                    "--out-dir",
                    str(verify_bad),
                    "--no-render",
                    "--json",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(p_bad.returncode, 0, msg=p_bad.stdout)
            bad_rep = json.loads(p_bad.stdout)
            self.assertFalse(bad_rep["verification_ok"])
            self.assertTrue(
                any("Slide 2: pptx-missing-image" in iss for iss in (bad_rep.get("pptx_audit", {}).get("issues") or [])),
                msg=bad_rep.get("pptx_audit"),
            )

    def test_audit_compiled_pptx_allows_single_textbox_and_blocks_zero_textboxes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            # 1-textbox minimal cover/chapter/quote slide -> PASS
            one_tb_pptx = td / "single-title.pptx"
            prs1 = Presentation()
            prs1.slide_width = h2p.SLIDE_W_EMU
            prs1.slide_height = h2p.SLIDE_H_EMU
            s1 = prs1.slides.add_slide(prs1.slide_layouts[6])
            tb = s1.shapes.add_textbox(Inches(1), Inches(2), Inches(10), Inches(1.5))
            tb.text_frame.text = "Chapter One"
            prs1.save(str(one_tb_pptx))

            audit_ok = h2p.audit_compiled_pptx(one_tb_pptx, expected_slides=1)
            self.assertTrue(audit_ok["ok"], msg=audit_ok)
            self.assertEqual(audit_ok["issues"], [])

            # 0-textbox blank/pure-rasterized slide -> FAIL
            zero_tb_pptx = td / "zero-text.pptx"
            prs0 = Presentation()
            prs0.slide_width = h2p.SLIDE_W_EMU
            prs0.slide_height = h2p.SLIDE_H_EMU
            prs0.slides.add_slide(prs0.slide_layouts[6])
            prs0.save(str(zero_tb_pptx))

            audit_bad = h2p.audit_compiled_pptx(zero_tb_pptx, expected_slides=1)
            self.assertFalse(audit_bad["ok"], msg=audit_bad)
            self.assertTrue(
                any("expected >= 1" in iss for iss in audit_bad["issues"]),
                msg=audit_bad["issues"],
            )


class TestVerifyDeckParityWarningsAndHeadlineScale(unittest.TestCase):
    """Verify HTML-vs-PPTX image parity gate, PPTX font/size warnings, and multi-line headline-scale fix."""

    def test_image_parity_catches_dropped_pptx_picture_and_allows_bg_promotion(self) -> None:
        html_rep = {
            "width": 1920,
            "height": 1080,
            "slides": [
                {"slide": 1, "metrics": {"allVisibleImgCount": 3, "fullBleedImgCount": 1}},
                {"slide": 2, "metrics": {"allVisibleImgCount": 3, "fullBleedImgCount": 0}},
            ],
        }
        # Slide 1: 1 full-bleed promoted to p:bg + 2 <p:pic> => PASS
        # Slide 2: 3 HTML imgs, only 2 <p:pic> => FAIL
        pptx_audit = {
            "slides": [
                {"slide": 1, "has_picture_bg": True, "pictures_count": 2},
                {"slide": 2, "has_picture_bg": False, "pictures_count": 2},
            ]
        }
        issues = vd.check_html_pptx_image_parity(html_rep, pptx_audit)
        self.assertEqual(len(issues), 1, msg=issues)
        self.assertIn("Slide 2: pptx-missing-image", issues[0])
        self.assertIn("only 2", issues[0])

    def test_audit_pptx_emits_font_widening_nonstandard_font_and_size_warnings(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            pptx_path = td / "warn-test.pptx"
            prs = Presentation()
            prs.slide_width = Inches(13.3333)
            prs.slide_height = Inches(7.5)
            slide = prs.slides.add_slide(prs.slide_layouts[6])

            tb1 = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1))
            r1 = tb1.text_frame.paragraphs[0].add_run()
            r1.text = "Heavy Title"
            r1.font.name = "Arial Black"
            r1.font.size = Pt(40)

            tb2 = slide.shapes.add_textbox(Inches(1), Inches(2.5), Inches(8), Inches(1))
            r2 = tb2.text_frame.paragraphs[0].add_run()
            r2.text = "Custom Web Font"
            r2.font.name = "Plus Jakarta Sans"
            r2.font.size = Pt(20)
            prs.save(str(pptx_path))

            with mock.patch.object(vd, "PPTX_SIZE_WARNING_BYTES", 1024):
                audit = vd.audit_pptx(pptx_path)
            self.assertTrue(audit["ok"], msg=audit)
            warns = audit.get("warnings") or []
            self.assertTrue(any("pptx-heavy-font-widening" in w for w in warns), msg=warns)
            self.assertTrue(any("pptx-nonstandard-font" in w and "Plus Jakarta Sans" in w for w in warns), msg=warns)
            self.assertTrue(any("pptx-file-size" in w for w in warns), msg=warns)

    def test_headline_scale_allows_cleanly_split_shifted_two_line_headline_and_still_blocks_shrinkage(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            bg = (245, 247, 250)
            ink = (19, 32, 44)

            # Reference: 2 tight lines (36px each + 4px slight descender bridge at 960x540 -> 152px merged @ 1920x1080)
            ref_p = td / "ref.png"
            ref_im = Image.new("RGB", (960, 540), bg)
            d_ref = ImageDraw.Draw(ref_im)
            d_ref.rectangle((40, 80, 440, 116), fill=ink)
            d_ref.rectangle((40, 117, 440, 120), fill=ink)  # tight bridge merging into 1 band
            d_ref.rectangle((40, 121, 410, 157), fill=ink)
            ref_im.save(ref_p)

            # HTML faithful: 2 cleanly separated lines of same height (36px each, 6px gap, shifted 16px higher)
            html_ok_p = td / "html-ok.png"
            ok_im = Image.new("RGB", (960, 540), bg)
            d_ok = ImageDraw.Draw(ok_im)
            d_ok.rectangle((40, 64, 440, 100), fill=ink)
            d_ok.rectangle((40, 106, 410, 142), fill=ink)
            ok_im.save(html_ok_p)

            rep_ok = vd.evaluate_slide_fidelity(1, ref_p, html_ok_p)
            self.assertTrue(rep_ok["ok"], msg=rep_ok)

            # HTML genuinely shrunk (two tiny 18px lines -> total 42px vs 77px ref => ~54%) -> MUST still fail!
            html_shrunk_p = td / "html-shrunk.png"
            sh_im = Image.new("RGB", (960, 540), bg)
            d_sh = ImageDraw.Draw(sh_im)
            d_sh.rectangle((40, 80, 440, 98), fill=ink)
            d_sh.rectangle((40, 104, 410, 122), fill=ink)
            sh_im.save(html_shrunk_p)

            rep_shrunk = vd.evaluate_slide_fidelity(1, ref_p, html_shrunk_p)
            self.assertFalse(rep_shrunk["ok"], msg=rep_shrunk)
            self.assertTrue(any("headline-scale" in m for m in rep_shrunk["fidelity_issues"]), msg=rep_shrunk)


class TestCropAssetMatteBg(unittest.TestCase):
    """Verify --matte-bg composites faded crops onto exact solid canvas hex with zero alpha channel."""

    def test_matte_bg_with_fade_edge_produces_opaque_rgb_jpg_and_png(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            src = td / "src.png"
            im = Image.new("RGB", (400, 300), (220, 90, 40))
            im.save(src)

            out_jpg = td / "feathered.jpg"
            res = ca.crop_asset(
                src,
                "0,0,400,300",
                out_jpg,
                coord_space="native",
                remove_bg="none",
                fade_edge="bottom:30,left:20",
                matte_bg="#181819",
            )
            self.assertTrue(res["ok"])
            self.assertFalse(res["has_alpha"])
            self.assertEqual(res["mode"], "RGB")
            self.assertEqual(res["matte_bg"], "#181819")
            with Image.open(out_jpg) as chk:
                self.assertEqual(chk.format, "JPEG")
                self.assertEqual(chk.mode, "RGB")
                # Outer left/bottom corner dissolves cleanly into #181819 = (24, 24, 25)
                corner = chk.getpixel((0, chk.height - 1))
                for c, exp in zip(corner, (24, 24, 25)):
                    self.assertLessEqual(abs(c - exp), 3, msg=f"corner={corner}")
                # Interior right-top retains original vivid subject color
                interior = chk.getpixel((chk.width - 20, 20))
                self.assertGreater(interior[0], 200)

            # Requesting JPEG with alpha and NO matte_bg must raise a clear error
            with self.assertRaises(ValueError):
                ca.crop_asset(
                    src,
                    "0,0,400,300",
                    td / "bad.jpg",
                    coord_space="native",
                    remove_bg="none",
                    fade_edge="bottom:30",
                )


if __name__ == "__main__":
    unittest.main()
