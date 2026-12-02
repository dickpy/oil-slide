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
from pptx.enum.shapes import MSO_SHAPE, MSO_SHAPE_TYPE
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

    def test_transformed_container_with_multiple_imgs_preserves_each_img_for_parity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (240, 180), (40, 120, 210)).save(assets_dir / "a.png")
            Image.new("RGB", (240, 180), (210, 90, 60)).save(assets_dir / "b.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:80px; font-size:56px; font-weight:700; color:#13202C; margin:0; }"
                            ".collage { position:absolute; left:120px; top:220px; width:620px; height:260px; background:#FFFFFF; border:2px solid #CBD5E1; transform:rotate(-3deg); }"
                            ".c-a { position:absolute; left:24px; top:40px; width:240px; height:180px; }"
                            ".c-b { position:absolute; left:320px; top:40px; width:240px; height:180px; }"
                        ),
                        "html": (
                            '<h1 class="h1">Rotated Container With Two Images</h1>'
                            '<div class="collage">'
                            '  <img class="c-a" src="../assets/a.png" alt="a" />'
                            '  <img class="c-b" src="../assets/b.png" alt="b" />'
                            "</div>"
                        ),
                    }
                ],
                theme={"title": "Transformed Multi-Img Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            pptx_path = td / "dist" / "deck.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            emitted = res["compiled_slides"][0]["emitted"]
            self.assertEqual(emitted["img"], 2, msg=emitted)
            self.assertEqual(emitted["transformed"], 1, msg=emitted)

            verify_out = td / "verify"
            p_ver = subprocess.run(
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
            self.assertEqual(p_ver.returncode, 0, msg=p_ver.stderr + p_ver.stdout)
            vrep = json.loads(p_ver.stdout)
            self.assertTrue(vrep["verification_ok"], msg=vrep)

    def test_small_rotated_squares_emit_native_diamond_vectors_without_rasterizing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            web_dir = td / "web"
            web_dir.mkdir(parents=True)

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:80px; font-size:56px; font-weight:700; color:#13202C; margin:0; }"
                            ".m1 { position:absolute; left:400px; top:360px; width:16px; height:16px; background:#16A34A; transform:rotate(45deg); }"
                            ".m2 { position:absolute; left:680px; top:360px; width:20px; height:20px; background:#0F766E; border:2px solid #FFFFFF; box-sizing:border-box; transform:rotate(-45deg); }"
                        ),
                        "html": (
                            '<h1 class="h1">Milestone Timeline</h1>'
                            '<div class="m1"></div>'
                            '<div class="m2"></div>'
                        ),
                    }
                ],
                theme={"title": "Vector Diamond Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            pptx_path = td / "dist" / "diamonds.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            emitted = res["compiled_slides"][0]["emitted"]
            # Must emit native vector boxes — zero rasterized transformed_visual PNGs!
            self.assertEqual(emitted["transformed"], 0, msg=emitted)
            self.assertEqual(emitted["box"], 2, msg=emitted)

            prs = Presentation(str(pptx_path))
            sl = prs.slides[0]
            pics = [sh for sh in sl.shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]
            self.assertEqual(len(pics), 0)
            diamonds = [
                sh
                for sh in sl.shapes
                if sh.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE and sh.auto_shape_type == MSO_SHAPE.DIAMOND
            ]
            self.assertEqual(len(diamonds), 2)
            self.assertEqual(str(diamonds[0].fill.fore_color.rgb).upper(), "16A34A")
            self.assertEqual(str(diamonds[1].fill.fore_color.rgb).upper(), "0F766E")
            self.assertEqual(str(diamonds[1].line.color.rgb).upper(), "FFFFFF")

    def test_rotated_nonsquare_bar_and_shadowed_square_do_not_emit_diamond(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            web_dir = td / "web"
            web_dir.mkdir(parents=True)

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:80px; font-size:56px; font-weight:700; color:#13202C; margin:0; }"
                            ".diag-bar { position:absolute; left:360px; top:360px; width:50px; height:4px; background:#0F766E; transform:rotate(45deg); }"
                            ".shadow-sq { position:absolute; left:540px; top:350px; width:20px; height:20px; background:#16A34A; box-shadow:0 3px 8px rgba(0,0,0,0.35); transform:rotate(45deg); }"
                        ),
                        "html": (
                            '<h1 class="h1">Rotated Non-Square Bar &amp; Shadowed Marker</h1>'
                            '<div class="diag-bar"></div>'
                            '<div class="shadow-sq"></div>'
                        ),
                    }
                ],
                theme={"title": "Non-Diamond Regression Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1_items = manifest["slides"][0]["items"]
            diamond_items = [it for it in s1_items if it.get("shape") == "diamond"]
            transformed_items = [it for it in s1_items if it.get("kind") == "transformed_visual"]
            self.assertEqual(len(diamond_items), 0, msg=s1_items)
            self.assertEqual(len(transformed_items), 2, msg=s1_items)

            pptx_path = td / "dist" / "non-diamond.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            emitted = res["compiled_slides"][0]["emitted"]
            self.assertEqual(emitted["transformed"], 2, msg=emitted)

            prs = Presentation(str(pptx_path))
            sl = prs.slides[0]
            diamonds = [
                sh
                for sh in sl.shapes
                if sh.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE and sh.auto_shape_type == MSO_SHAPE.DIAMOND
            ]
            self.assertEqual(len(diamonds), 0)

    def test_square_img_inside_rotated_container_triggers_capture(self) -> None:
        from io import BytesIO

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (200, 200), (29, 78, 216)).save(assets_dir / "sq.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:80px; font-size:56px; font-weight:700; color:#13202C; margin:0; }"
                            ".tilt-box { position:absolute; left:240px; top:240px; width:280px; height:280px; background:#FFFFFF; border:2px solid #CBD5E1; transform:rotate(-8deg); }"
                            ".sq-img { position:absolute; left:40px; top:40px; width:200px; height:200px; display:block; }"
                        ),
                        "html": (
                            '<h1 class="h1">Square Image Inside Rotated Ancestor</h1>'
                            '<div class="tilt-box">'
                            '  <img class="sq-img" src="../assets/sq.png" alt="square" />'
                            "</div>"
                        ),
                    }
                ],
                theme={"title": "Rotated Ancestor Square Img Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1 = manifest["slides"][0]
            img_items = [it for it in s1["items"] if it.get("kind") == "img"]
            self.assertEqual(len(img_items), 1, msg=s1["items"])
            self.assertTrue(img_items[0]["needsCapture"], msg=img_items[0])
            cid = img_items[0]["captureId"]
            self.assertTrue(cid, msg=img_items[0])
            self.assertTrue(
                any(req.get("kind") == "img" and req.get("captureId") == cid for req in s1["captureRequests"]),
                msg=s1["captureRequests"],
            )

            pptx_path = td / "dist" / "rotated-sq-img.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            emitted = res["compiled_slides"][0]["emitted"]
            self.assertEqual(emitted["img"], 1, msg=emitted)
            self.assertEqual(emitted["transformed"], 1, msg=emitted)

            prs = Presentation(str(pptx_path))
            pics = [sh for sh in prs.slides[0].shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]
            self.assertEqual(len(pics), 2)
            # Second picture is the captured rotated square <img>: rotated capture has transparent corners
            captured_img = Image.open(BytesIO(pics[1].image.blob)).convert("RGBA")
            self.assertEqual(captured_img.getpixel((0, 0))[3], 0, msg="Rotated <img> capture should have transparent corner")

    def test_rotated_container_stacking_context_and_group_opacity_atomicity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (180, 180), (30, 64, 175)).save(assets_dir / "sq1.png")
            Image.new("RGB", (180, 180), (220, 38, 38)).save(assets_dir / "sq2.png")
            Image.new("RGB", (180, 180), (234, 179, 8)).save(assets_dir / "sq3.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:60px; font-size:48px; font-weight:700; color:#13202C; margin:0; }"
                            ".pos-caption { position:absolute; left:100px; top:620px; width:240px; height:60px; background:#1D4ED8; }"
                            ".static-panel { margin-left:100px; margin-top:620px; width:280px; height:100px; background:#E2E8F0; }"
                            ".rot-sc { position:absolute; left:120px; top:200px; width:260px; height:260px; background:#FFFFFF; border:2px solid #CBD5E1; transform:rotate(-8deg); }"
                            ".child-hi { position:relative; z-index:999; width:180px; height:180px; margin:38px; visibility:visible; display:block; }"
                            ".sibling-over { position:absolute; left:220px; top:260px; width:180px; height:120px; background:#0F766E; z-index:1; visibility:visible; }"
                            ".vis-bleed-sib { position:absolute; left:140px; top:220px; width:220px; height:220px; background:#FF0000; visibility:visible; z-index:2; }"
                            ".pseudo-bleed-sib { position:absolute; left:140px; top:220px; width:220px; height:220px; z-index:3; }"
                            ".pseudo-bleed-sib::before { content:''; position:absolute; inset:0; background:#FF0000; visibility:visible; }"
                            ".op-wrap { position:absolute; left:560px; top:200px; width:460px; height:260px; opacity:0.5; }"
                            ".rot-op { position:relative; width:460px; height:260px; background:#FFFFFF; border:2px solid #CBD5E1; transform:rotate(6deg); }"
                            ".child-op-a { position:absolute; left:20px; top:40px; width:180px; height:180px; display:block; }"
                            ".child-op-b { position:absolute; left:240px; top:40px; width:180px; height:180px; display:block; }"
                        ),
                        "html": (
                            '<h1 class="h1">Stacking Context &amp; Group Opacity</h1>'
                            '<div class="pos-caption"></div>'
                            '<div class="static-panel"></div>'
                            '<div class="rot-sc"><img class="child-hi" src="../assets/sq1.png" alt="hi" /></div>'
                            '<div class="sibling-over"></div>'
                            '<div class="vis-bleed-sib"></div>'
                            '<div class="pseudo-bleed-sib"></div>'
                            '<div class="op-wrap"><div class="rot-op">'
                            '  <img class="child-op-a" src="../assets/sq2.png" alt="op-a" />'
                            '  <img class="child-op-b" src="../assets/sq3.png" alt="op-b" />'
                            '</div></div>'
                        ),
                    }
                ],
                theme={"title": "Stacking Context & Opacity Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1_items = manifest["slides"][0]["items"]

            # 0) Positioned z-index:auto (.pos-caption) appearing BEFORE static panel (.static-panel) in DOM MUST paint AFTER (on top of) it
            cap_idx = next(
                i
                for i, it in enumerate(s1_items)
                if it.get("kind") == "box" and "29, 78, 216" in str(it.get("backgroundColor") or "")
            )
            panel_idx = next(
                i
                for i, it in enumerate(s1_items)
                if it.get("kind") == "box" and "226, 232, 240" in str(it.get("backgroundColor") or "")
            )
            self.assertLess(panel_idx, cap_idx, msg=f"Normal-flow panel painted on top of earlier positioned z-index:auto caption: {s1_items}")

            # 1) Child <img> (z-index: 999 inside z-index:auto rotated container) MUST paint BEFORE sibling-over (z-index: 1)
            img_idx = next(i for i, it in enumerate(s1_items) if it.get("kind") == "img")
            sibling_idx = next(
                i
                for i, it in enumerate(s1_items)
                if it.get("kind") == "box" and "15, 118, 110" in str(it.get("backgroundColor") or "")
            )
            self.assertLess(img_idx, sibling_idx, msg=f"Child img painted after outside z=1 sibling: {s1_items}")
            self.assertEqual(s1_items[img_idx]["stackPath"], [0, 999])
            self.assertEqual(s1_items[sibling_idx]["stackPath"], [1])

            # 2) Ancestor opacity: 0.5 around rotated multi-img container stays atomic (hideChildren=False, no separate child <img>s emitted)
            img_items = [it for it in s1_items if it.get("kind") == "img"]
            self.assertEqual(len(img_items), 1, msg=img_items)
            tf_items = [it for it in s1_items if it.get("kind") == "transformed_visual"]
            self.assertEqual(len(tf_items), 2, msg=tf_items)
            self.assertTrue(tf_items[0]["hideChildren"])
            self.assertFalse(tf_items[1]["hideChildren"])

            # 3) Compile to PPTX: neither explicit visibility:visible child NOR explicit visibility:visible overlapping red sibling may bleed into container capture
            pptx_path = td / "dist" / "sc-opacity.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            prs = Presentation(str(pptx_path))
            pics = [sh for sh in prs.slides[0].shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]
            # 1st picture is the split container .rot-sc capture; its center must be white (#FFFFFF), NOT blue child OR red sibling (#FF0000)!
            from io import BytesIO
            cont_im = Image.open(BytesIO(pics[0].image.blob)).convert("RGBA")
            cx, cy = cont_im.width // 2, cont_im.height // 2
            r_px, g_px, b_px, a_px = cont_im.getpixel((cx, cy))
            self.assertGreater(a_px, 200)
            self.assertGreater(r_px, 220, msg=f"Child leaked into container capture: {(r_px, g_px, b_px, a_px)}")
            self.assertGreater(g_px, 220, msg=f"Red visibility:visible sibling leaked into container capture: {(r_px, g_px, b_px, a_px)}")
            self.assertGreater(b_px, 220, msg=f"Red visibility:visible sibling leaked into container capture: {(r_px, g_px, b_px, a_px)}")

            # 4) verify_deck image parity MUST pass for atomic opacity<1 multi-image transformed subtree (no false pptx-missing-image)
            verify_out = td / "verify-atomic"
            p_ver = subprocess.run(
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
            self.assertEqual(p_ver.returncode, 0, msg=p_ver.stderr + p_ver.stdout)
            vrep = json.loads(p_ver.stdout)
            self.assertTrue(vrep["verification_ok"], msg=vrep)

    def test_diamond_edge_cases_and_individual_rotate_ancestor_capture(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (180, 180), (16, 185, 129)).save(assets_dir / "ind.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:60px; font-size:48px; font-weight:700; color:#13202C; margin:0; }"
                            ".clip-d { position:absolute; left:100px; top:220px; width:20px; height:20px; background:#16A34A; clip-path:inset(0 50% 0 0); transform:rotate(45deg); }"
                            ".oklch-d { position:absolute; left:180px; top:220px; width:20px; height:20px; background:oklch(0.62 0.19 145); transform:rotate(45deg); }"
                            ".tiny-bar { position:absolute; left:260px; top:220px; width:4px; height:2px; background:#0F766E; transform:rotate(45deg); }"
                            ".inline-d { display:inline; background:#2563EB; padding:8px; transform:rotate(45deg); }"
                            ".clip-anc { position:absolute; left:320px; top:220px; width:14px; height:14px; overflow:hidden; }"
                            ".clip-anc-d { width:20px; height:20px; background:#D97706; transform:rotate(45deg); }"
                            ".ind-rot { position:absolute; left:420px; top:220px; width:220px; height:220px; rotate:45deg; }"
                            ".ind-img { width:180px; height:180px; display:block; }"
                        ),
                        "html": (
                            '<h1 class="h1">Diamond Edge Guards &amp; CSS Rotate Property</h1>'
                            '<div class="clip-d"></div>'
                            '<div class="oklch-d"></div>'
                            '<div class="tiny-bar"></div>'
                            '<span class="inline-d"></span>'
                            '<div class="clip-anc"><div class="clip-anc-d"></div></div>'
                            '<div class="ind-rot"><img class="ind-img" src="../assets/ind.png" alt="ind" /></div>'
                        ),
                    }
                ],
                theme={"title": "Diamond Guards & Individual Rotate Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1 = manifest["slides"][0]
            diamond_items = [it for it in s1["items"] if it.get("shape") == "diamond"]
            self.assertEqual(len(diamond_items), 0, msg=s1["items"])

            img_items = [it for it in s1["items"] if it.get("kind") == "img"]
            self.assertEqual(len(img_items), 1, msg=s1["items"])
            self.assertTrue(img_items[0]["needsCapture"], msg=img_items[0])
            self.assertTrue(
                any(req.get("kind") == "img" and req.get("captureId") == img_items[0]["captureId"] for req in s1["captureRequests"]),
                msg=s1["captureRequests"],
            )

    def test_diamond_padding_box_clip_vs_safe_fit_inside_bordered_overflow_ancestor(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            web_dir = td / "web"
            web_dir.mkdir(parents=True)

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:60px; font-size:48px; font-weight:700; color:#13202C; margin:0; }"
                            # 48x48 box with 10px border -> 28x28 padding box
                            ".bdr-clip { position:absolute; left:120px; top:220px; width:48px; height:48px; border:10px solid #94A3B8; box-sizing:border-box; overflow:hidden; }"
                            # 24x24 rotated 45deg -> ~33.9px bbox (fits inside 48px outer box, but clips into 10px border!)
                            ".d-clipped { position:absolute; left:2px; top:2px; width:24px; height:24px; background:#DC2626; transform:rotate(45deg); }"
                            # 48x48 box with 10px border -> 28x28 padding box; 16x16 rotated 45deg -> ~22.6px bbox strictly inside 28x28
                            ".bdr-safe { position:absolute; left:240px; top:220px; width:48px; height:48px; border:10px solid #94A3B8; box-sizing:border-box; overflow:hidden; }"
                            ".d-safe { position:absolute; left:6px; top:6px; width:16px; height:16px; background:#16A34A; transform:rotate(45deg); }"
                            # scale(2) ancestor with 10px border + overflow:hidden -> border occupies 20 stage px, diamond must NOT emit native diamond
                            ".scale-clip { position:absolute; left:420px; top:240px; width:48px; height:48px; border:10px solid #94A3B8; box-sizing:border-box; overflow:hidden; transform:scale(2); }"
                            ".d-scaled { position:absolute; left:2px; top:2px; width:16px; height:16px; background:#2563EB; transform:rotate(45deg); }"
                        ),
                        "html": (
                            '<h1 class="h1">Border Padding-Box Diamond Clipping</h1>'
                            '<div class="bdr-clip"><div class="d-clipped"></div></div>'
                            '<div class="bdr-safe"><div class="d-safe"></div></div>'
                            '<div class="scale-clip"><div class="d-scaled"></div></div>'
                        ),
                    }
                ],
                theme={"title": "Padding Box Diamond Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1_items = manifest["slides"][0]["items"]
            diamonds = [it for it in s1_items if it.get("shape") == "diamond"]
            transformed = [it for it in s1_items if it.get("kind") == "transformed_visual"]
            # Only .d-safe (green) emits native diamond; .d-clipped (red) and .d-scaled (under scale(2) ancestor) MUST fall back to transformed_visual
            self.assertEqual(len(diamonds), 1, msg=s1_items)
            self.assertIn("22, 163, 74", str(diamonds[0].get("backgroundColor") or ""))
            self.assertEqual(len(transformed), 2, msg=s1_items)

    def test_static_heading_and_negative_margin_static_panel_preserve_css21_paint_order(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            web_dir = td / "web"
            web_dir.mkdir(parents=True)

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".static-h1 { margin:80px 0 0 80px; font-size:56px; font-weight:700; color:#13202C; }"
                            ".neg-panel { margin:-60px 0 0 60px; width:600px; height:120px; background:#E2E8F0; }"
                        ),
                        "html": (
                            '<h1 class="static-h1">Static Heading Over Panel</h1>'
                            '<div class="neg-panel"></div>'
                        ),
                    }
                ],
                theme={"title": "CSS 2.1 Static Text Over Block Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            kinds = [it["kind"] for it in manifest["slides"][0]["items"]]
            self.assertEqual(kinds, ["box", "text"], msg=manifest["slides"][0]["items"])

    def test_transparent_border_rotated_container_splits_imgs_with_matching_verify_parity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (140, 140), (37, 99, 235)).save(assets_dir / "t1.png")
            Image.new("RGB", (140, 140), (22, 163, 74)).save(assets_dir / "t2.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:60px; font-size:48px; font-weight:700; color:#13202C; margin:0; }"
                            ".ghost-rot { position:absolute; left:140px; top:220px; width:380px; height:200px; opacity:0.5; transform:rotate(6deg); background:rgba(0,0,0,0); border:10px solid rgba(0,0,0,0); }"
                            ".ti1 { position:absolute; left:10px; top:20px; width:140px; height:140px; display:block; }"
                            ".ti2 { position:absolute; left:190px; top:20px; width:140px; height:140px; display:block; }"
                        ),
                        "html": (
                            '<h1 class="h1">Transparent Border Rotated Container Parity</h1>'
                            '<div class="ghost-rot">'
                            '  <img class="ti1" src="../assets/t1.png" alt="t1" />'
                            '  <img class="ti2" src="../assets/t2.png" alt="t2" />'
                            '</div>'
                        ),
                    }
                ],
                theme={"title": "Transparent Border Parity Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1_items = manifest["slides"][0]["items"]
            img_items = [it for it in s1_items if it.get("kind") == "img"]
            tf_items = [it for it in s1_items if it.get("kind") == "transformed_visual"]
            self.assertEqual(len(tf_items), 0, msg=s1_items)
            self.assertEqual(len(img_items), 2, msg=s1_items)

            pptx_path = td / "dist" / "ghost.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            self.assertEqual(res["compiled_slides"][0]["emitted"]["img"], 2)

            verify_out = td / "verify-ghost"
            p_ver = subprocess.run(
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
            self.assertEqual(p_ver.returncode, 0, msg=p_ver.stderr + p_ver.stdout)
            vrep = json.loads(p_ver.stdout)
            self.assertTrue(vrep["verification_ok"], msg=vrep)
            self.assertEqual(vrep["html"]["slides"][0]["metrics"]["allVisibleImgCount"], 2, msg=vrep["html"]["slides"][0]["metrics"])

    def test_overflowing_child_img_in_atomic_rotated_container_expands_union_capture_clip(self) -> None:
        from io import BytesIO

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (30, 30), (29, 78, 216)).save(assets_dir / "badge.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:60px; font-size:48px; font-weight:700; color:#13202C; margin:0; }"
                            ".ov-rot { position:absolute; left:100px; top:200px; width:100px; height:100px; background:#DC2626; opacity:0.5; transform:rotate(6deg); overflow:visible; }"
                            # Static overflow:hidden wrapper MUST NOT clip position:absolute child img whose containing block is .ov-rot!
                            ".static-ov { position:static; overflow:hidden; width:40px; height:40px; }"
                            ".ov-img { position:absolute; left:140px; top:20px; width:30px; height:30px; display:block; }"
                        ),
                        "html": (
                            '<h1 class="h1">Overflowing Child Image Atomic Capture</h1>'
                            '<div class="ov-rot">'
                            '  <div class="static-ov"><img class="ov-img" src="../assets/badge.png" alt="badge" /></div>'
                            '</div>'
                        ),
                    }
                ],
                theme={"title": "Atomic Overflow Union Capture Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1 = manifest["slides"][0]
            tf_items = [it for it in s1["items"] if it.get("kind") == "transformed_visual"]
            img_items = [it for it in s1["items"] if it.get("kind") == "img"]
            self.assertEqual(len(tf_items), 1, msg=s1["items"])
            self.assertEqual(len(img_items), 0, msg=s1["items"])
            self.assertTrue(tf_items[0].get("captureClip"), msg=tf_items[0])
            r = tf_items[0]["rect"]
            # Union rect must expand past container x=200 to cover overflowing child img (~270)
            self.assertGreaterEqual(r["x"] + r["w"], 265.0, msg=r)
            self.assertTrue(
                any(req.get("captureId") == tf_items[0]["captureId"] and req.get("captureClip") is True for req in s1["captureRequests"]),
                msg=s1["captureRequests"],
            )

            pptx_path = td / "dist" / "atomic-overflow.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            prs = Presentation(str(pptx_path))
            pics = [sh for sh in prs.slides[0].shapes if sh.shape_type == MSO_SHAPE_TYPE.PICTURE]
            self.assertEqual(len(pics), 1)
            # Captured PNG must contain BOTH the red container on the left AND the overflowing blue badge on the right!
            cap_im = Image.open(BytesIO(pics[0].image.blob)).convert("RGBA")
            w_px, h_px = cap_im.size
            # Right third (overflowing badge region) must have opaque/semi-opaque blue pixels (b > r + 40)
            has_blue_overflow = False
            for py in range(0, h_px, 2):
                for px in range(int(w_px * 0.72), w_px, 2):
                    rr, gg, bb, aa = cap_im.getpixel((px, py))
                    if aa > 60 and bb > rr + 40:
                        has_blue_overflow = True
                        break
                if has_blue_overflow:
                    break
            self.assertTrue(has_blue_overflow, msg=f"Overflowing child <img> was clipped out of atomic capture ({w_px}x{h_px})")

            verify_out = td / "verify-overflow"
            p_ver = subprocess.run(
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
            self.assertEqual(p_ver.returncode, 0, msg=p_ver.stderr + p_ver.stdout)
            vrep = json.loads(p_ver.stdout)
            self.assertTrue(vrep["verification_ok"], msg=vrep)
            self.assertEqual(vrep["html"]["slides"][0]["metrics"]["allVisibleImgCount"], 1, msg=vrep["html"]["slides"][0]["metrics"])

    def test_offscreen_transformed_container_with_two_onscreen_imgs_matches_verify_parity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            assets_dir = td / "assets"
            web_dir = td / "web"
            assets_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            Image.new("RGB", (120, 120), (37, 99, 235)).save(assets_dir / "o1.png")
            Image.new("RGB", (120, 120), (22, 163, 74)).save(assets_dir / "o2.png")

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": (
                            ".h1 { position:absolute; left:80px; top:60px; font-size:48px; font-weight:700; color:#13202C; margin:0; }"
                            ".off-rot { position:absolute; left:-400px; top:200px; width:100px; height:100px; background:#DC2626; opacity:0.5; transform:rotate(6deg); overflow:visible; }"
                            ".oi1 { position:absolute; left:600px; top:20px; width:120px; height:120px; display:block; }"
                            ".oi2 { position:absolute; left:780px; top:20px; width:120px; height:120px; display:block; }"
                        ),
                        "html": (
                            '<h1 class="h1">Offscreen Transformed Ancestor Parity</h1>'
                            '<div class="off-rot">'
                            '  <img class="oi1" src="../assets/o1.png" alt="o1" />'
                            '  <img class="oi2" src="../assets/o2.png" alt="o2" />'
                            '</div>'
                        ),
                    }
                ],
                theme={"title": "Offscreen Ancestor Parity Test", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            manifest = h2p.extract_manifest_from_html(html_path)
            s1_items = manifest["slides"][0]["items"]
            self.assertEqual(len([it for it in s1_items if it.get("kind") == "transformed_visual"]), 0, msg=s1_items)
            self.assertEqual(len([it for it in s1_items if it.get("kind") == "img"]), 2, msg=s1_items)

            pptx_path = td / "dist" / "offscreen.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_path, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            self.assertEqual(res["compiled_slides"][0]["emitted"]["img"], 2)

            verify_out = td / "verify-offscreen"
            p_ver = subprocess.run(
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
            self.assertEqual(p_ver.returncode, 0, msg=p_ver.stderr + p_ver.stdout)
            vrep = json.loads(p_ver.stdout)
            self.assertTrue(vrep["verification_ok"], msg=vrep)
            self.assertEqual(vrep["html"]["slides"][0]["metrics"]["allVisibleImgCount"], 2, msg=vrep["html"]["slides"][0]["metrics"])

    def test_doc_props_strips_xml_control_chars_counts_cjk_words_and_cleans_stale_app_xml(self) -> None:
        import zipfile

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            prs = Presentation()
            prs.slide_width = h2p.SLIDE_W_EMU
            prs.slide_height = h2p.SLIDE_H_EMU
            s1 = prs.slides.add_slide(prs.slide_layouts[6])
            tb = s1.shapes.add_textbox(Inches(1), Inches(1), Inches(10), Inches(1.5))
            tb.text_frame.text = "ABC中文测试ABC"

            # Invalid XML 1.0 chars (C0 controls, U+FFFE, U+FFFF, lone surrogate) must be stripped cleanly without raising ValueError
            h2p._sanitize_pptx_doc_props(prs, title="Q1\x01\ufffe\uffff\ud800 Review\x0b", fallback_stem="fallback")
            out_a = td / "ctrl.pptx"
            prs.save(str(out_a))
            with zipfile.ZipFile(out_a) as zf:
                core_xml = zf.read("docProps/core.xml").decode("utf-8")
                app_xml = zf.read("docProps/app.xml").decode("utf-8")
            self.assertIn("<dc:title>Q1 Review</dc:title>", core_xml)
            self.assertIn("<Words>6</Words>", app_xml)
            self.assertNotIn("<HeadingPairs", app_xml)
            self.assertNotIn("<TitlesOfParts", app_xml)

            # All-control-char title must fall back to slide 1 text (not empty/invalid)
            h2p._sanitize_pptx_doc_props(prs, title="\x01\x02\x07", fallback_stem="fallback-name")
            out_b = td / "ctrl-fallback.pptx"
            prs.save(str(out_b))
            with zipfile.ZipFile(out_b) as zf:
                core_b = zf.read("docProps/core.xml").decode("utf-8")
            self.assertIn("<dc:title>ABC中文测试ABC</dc:title>", core_b)

    def test_exported_pptx_sanitizes_core_and_app_doc_props(self) -> None:
        import zipfile
        from datetime import datetime, timezone

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            web_dir = td / "web"
            web_dir.mkdir(parents=True)

            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F5F7FA",
                        "css": ".h1 { position:absolute; left:80px; top:120px; font-size:64px; font-weight:700; color:#13202C; margin:0; }",
                        "html": '<h1 class="h1">Annual Strategy Overview</h1>',
                    },
                    {
                        "slide_number": 2,
                        "bg": "#F5F7FA",
                        "css": ".h2 { position:absolute; left:80px; top:120px; font-size:52px; font-weight:700; color:#13202C; margin:0; }",
                        "html": '<h2 class="h2">Operating Priorities</h2>',
                    },
                ],
                theme={"title": "Annual Strategy Deck", "bg": "#F5F7FA"},
            )
            html_path = web_dir / "index.html"
            html_path.write_text(html_text, encoding="utf-8")

            pptx_classic = td / "dist" / "classic.pptx"
            res = h2p.compile_html_to_pptx(html_path, pptx_classic, do_audit=True)
            self.assertTrue(res["ok"], msg=res)

            manifest = h2p.extract_manifest_from_html(html_path)
            self.assertEqual(manifest.get("title"), "Annual Strategy Deck")
            pptx_manifest = td / "dist" / "manifest.pptx"
            res_m = h2p.build_pptx_from_manifest(manifest, td, pptx_manifest, do_audit=True)
            self.assertTrue(res_m["ok"], msg=res_m)

            cur_year = str(datetime.now(timezone.utc).year)
            for pptx_file in (pptx_classic, pptx_manifest):
                with zipfile.ZipFile(pptx_file) as zf:
                    core_xml = zf.read("docProps/core.xml").decode("utf-8")
                    app_xml = zf.read("docProps/app.xml").decode("utf-8")

                # Zero stock python-pptx defaults
                self.assertNotIn("Steve Canny", core_xml)
                self.assertNotIn("generated using python-pptx", core_xml)
                self.assertNotIn("2013-", core_xml)
                self.assertNotIn("4:3", app_xml)

                # Clean accurate core.xml metadata
                self.assertIn("<dc:title>Annual Strategy Deck</dc:title>", core_xml)
                self.assertIn("<dc:creator>Oil Slide</dc:creator>", core_xml)
                self.assertIn("<cp:lastModifiedBy>Oil Slide</cp:lastModifiedBy>", core_xml)
                self.assertIn(f">{cur_year}-", core_xml)

                # Clean accurate app.xml metadata (16:9 widescreen + real slide count)
                self.assertIn("<PresentationFormat>On-screen Show (16:9)</PresentationFormat>", app_xml)
                self.assertIn("<Slides>2</Slides>", app_xml)
                self.assertIn("<Application>Oil Slide</Application>", app_xml)
                self.assertIn("<TotalTime>0</TotalTime>", app_xml)


class TestDeckShellLangAutoDetection(unittest.TestCase):
    """Verify deck_shell.py --lang flag and automatic CJK/English language detection."""

    def test_lang_auto_detects_en_and_zh_cn_and_respects_explicit_override(self) -> None:
        en_html = ds.assemble_deck_html(
            slides=[{"slide_number": 1, "html": "<h1>Quarterly Strategy Review</h1><p>Revenue growth</p>"}],
            theme={"title": "Q4 Review"},
        )
        self.assertIn('<html lang="en">', en_html)

        zh_html = ds.assemble_deck_html(
            slides=[{"slide_number": 1, "html": "<h1>季度战略复盘</h1><p>核心增长指标</p>"}],
            theme={"title": "季度复盘"},
        )
        self.assertIn('<html lang="zh-CN">', zh_html)

        # Theme-level lang override
        ja_html = ds.assemble_deck_html(
            slides=[{"slide_number": 1, "html": "<h1>Quarterly Review</h1>"}],
            theme={"title": "Review", "lang": "ja"},
        )
        self.assertIn('<html lang="ja">', ja_html)

        # HTML-aware detection: entities decode cleanly, attribute '>' never leaks CJK, script/style skipped
        self.assertEqual(
            ds.resolve_deck_lang([{"slide_number": 1, "html": "<p>&#x5B57;</p>"}]),
            "zh-CN",
        )
        self.assertEqual(
            ds.resolve_deck_lang(
                [
                    {
                        "slide_number": 1,
                        "html": '<style>/* 中文 */</style><script>const x = "中文";</script><h1 title="a > 中文">English</h1>',
                    }
                ]
            ),
            "en",
        )

        # CLI --lang explicit override and auto-detect
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            slides_dir = td / "slides"
            slides_dir.mkdir()
            (slides_dir / "s01.html").write_text(
                '<!-- slide: {"slide_number": 1} -->\n<h1>English Architecture Monograph</h1>\n',
                encoding="utf-8",
            )
            out_auto = td / "auto.html"
            p_auto = subprocess.run(
                [sys.executable, str(SCRIPTS_DIR / "deck_shell.py"), "--slides-dir", str(slides_dir), "--out", str(out_auto), "--json"],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(p_auto.returncode, 0, msg=p_auto.stderr)
            self.assertEqual(json.loads(p_auto.stdout)["lang"], "en")
            self.assertIn('<html lang="en">', out_auto.read_text(encoding="utf-8"))

            out_fr = td / "fr.html"
            p_fr = subprocess.run(
                [sys.executable, str(SCRIPTS_DIR / "deck_shell.py"), "--slides-dir", str(slides_dir), "--lang", "fr", "--out", str(out_fr), "--json"],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(p_fr.returncode, 0, msg=p_fr.stderr)
            self.assertEqual(json.loads(p_fr.stdout)["lang"], "fr")
            self.assertIn('<html lang="fr">', out_fr.read_text(encoding="utf-8"))

    def test_deck_shell_includes_safe_postmessage_navigation_bridge(self) -> None:
        from playwright.sync_api import sync_playwright

        html_text = ds.assemble_deck_html(
            slides=[
                {
                    "slide_number": 1,
                    "html": '<h1>Slide One</h1><p data-anim="fade" data-anim-trigger="click">Step 1</p>',
                },
                {"slide_number": 2, "html": "<h1>Slide Two</h1>"},
                {"slide_number": 3, "html": "<h1>Slide Three</h1>"},
            ],
            theme={"title": "PostMessage Bridge Test", "motion": "refined"},
        )
        self.assertIn("window.addEventListener('message'", html_text)
        self.assertIn("oil-deck:go", html_text)
        self.assertIn("oil-deck:slide", html_text)
        self.assertIn("window.parent.postMessage", html_text)
        self.assertNotIn("eval(", html_text)

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            deck_path = td / "deck.html"
            deck_path.write_text(html_text, encoding="utf-8")
            host_path = td / "host.html"
            host_path.write_text(
                """<!DOCTYPE html>
<html><body>
  <iframe id="deck" src="deck.html" style="width:960px;height:540px;border:0;"></iframe>
  <script>
    window.__events = [];
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'oil-deck:slide') {
        window.__events.push(e.data);
        // Simulate a reactive parent that mirrors oil-deck:slide back as oil-deck:go (must NOT cause an echo loop!)
        if (window.__mirrorBack) {
          document.getElementById('deck').contentWindow.postMessage(
            { type: 'oil-deck:go', index: e.data.index, instant: true },
            '*'
          );
        }
      }
    });
  </script>
</body></html>
""",
                encoding="utf-8",
            )
            launch_kwargs: dict[str, object] = {"headless": True}
            chrome_bin = h2p.find_chrome_binary()
            if chrome_bin:
                launch_kwargs["executable_path"] = chrome_bin
            with sync_playwright() as p:
                browser = p.chromium.launch(**launch_kwargs)
                try:
                    page = browser.new_page(viewport={"width": 1280, "height": 720})
                    page.goto(host_path.as_uri(), wait_until="load")
                    # 1) Parent receives initial slide notification once
                    page.wait_for_function("() => window.__events.length === 1", timeout=3000)
                    self.assertEqual(
                        page.evaluate("() => window.__events[0]"),
                        {"type": "oil-deck:slide", "index": 0, "slide": 1, "total": 3},
                    )
                    frame = page.frame_locator("#deck")
                    iframe_win = page.frames[1]

                    # 2) Non-parent sender (self-posted inside iframe) MUST be ignored when embedded
                    iframe_win.evaluate("() => window.postMessage({ type: 'oil-deck:go', index: 2, instant: true }, '*')")
                    page.wait_for_timeout(120)
                    self.assertEqual(iframe_win.evaluate("() => window.deckApi.current()"), 1)
                    self.assertEqual(page.evaluate("() => window.__events.length"), 1)

                    # 2b) Same-slide oil-deck:go with instant:true MUST be a no-op (must NOT reveal pending click step!)
                    self.assertTrue(iframe_win.evaluate("() => window.deckApi.hasNextStep()"))
                    page.evaluate(
                        "() => document.getElementById('deck').contentWindow.postMessage({ type: 'oil-deck:go', index: 0, instant: true }, '*')"
                    )
                    page.wait_for_timeout(120)
                    self.assertTrue(
                        iframe_win.evaluate("() => window.deckApi.hasNextStep()"),
                        msg="Same-slide oil-deck:go unexpectedly cancelled/revealed pending click step",
                    )
                    self.assertEqual(page.evaluate("() => window.__events.length"), 1)

                    # 3) Enable reactive mirror-back and send consecutive oil-deck:go(1) + oil-deck:go(2):
                    # parent-initiated in-range oil-deck:go MUST NOT echo oil-deck:slide back (zero ping-pong oscillation!)
                    page.evaluate("() => { window.__mirrorBack = true; }")
                    page.evaluate(
                        """() => {
                            const w = document.getElementById('deck').contentWindow;
                            w.postMessage({ type: 'oil-deck:go', index: 1, instant: true }, '*');
                            w.postMessage({ type: 'oil-deck:go', index: 2, instant: true }, '*');
                        }"""
                    )
                    iframe_win.wait_for_function("() => window.deckApi.current() === 3", timeout=3000)
                    page.wait_for_timeout(150)
                    self.assertEqual(iframe_win.evaluate("() => window.deckApi.current()"), 3)
                    self.assertEqual(page.evaluate("() => window.__events.length"), 1)

                    # 3b) prev / next and out-of-range clamped go DO notify parent with actual slide index
                    page.evaluate("() => document.getElementById('deck').contentWindow.postMessage({ type: 'oil-deck:prev' }, '*')")
                    page.wait_for_function("() => window.__events.length === 2", timeout=3000)
                    self.assertEqual(page.evaluate("() => window.__events[1].slide"), 2)

                    page.evaluate("() => document.getElementById('deck').contentWindow.postMessage({ type: 'oil-deck:next' }, '*')")
                    page.wait_for_function("() => window.__events.length === 3", timeout=3000)
                    self.assertEqual(page.evaluate("() => window.__events[2].slide"), 3)

                    page.evaluate(
                        "() => document.getElementById('deck').contentWindow.postMessage({ type: 'oil-deck:go', slide: 1, instant: true }, '*')"
                    )
                    iframe_win.wait_for_function("() => window.deckApi.current() === 1", timeout=3000)
                    page.wait_for_timeout(120)
                    self.assertEqual(page.evaluate("() => window.__events.length"), 3)

                    # Out-of-range clamped target (index: 99 -> clamped to 2) notifies parent once so parent can reconcile
                    page.evaluate(
                        "() => document.getElementById('deck').contentWindow.postMessage({ type: 'oil-deck:go', index: 99, instant: true }, '*')"
                    )
                    page.wait_for_function("() => window.__events.length === 4", timeout=3000)
                    self.assertEqual(page.evaluate("() => window.__events[3]"), {"type": "oil-deck:slide", "index": 2, "slide": 3, "total": 3})

                    # 4) Malformed payloads from parent are safely ignored
                    page.evaluate(
                        """() => {
                            const w = document.getElementById('deck').contentWindow;
                            w.postMessage('bad', '*');
                            w.postMessage({ type: 'oil-deck:go', index: NaN }, '*');
                        }"""
                    )
                    page.wait_for_timeout(120)
                    self.assertEqual(iframe_win.evaluate("() => window.deckApi.current()"), 3)
                    self.assertEqual(page.evaluate("() => window.__events.length"), 4)
                    self.assertIsNotNone(frame)
                finally:
                    browser.close()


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
