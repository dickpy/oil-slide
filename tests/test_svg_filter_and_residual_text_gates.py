#!/usr/bin/env python3
"""Regression tests for expensive SVG filter gate and residual-crop-text detector."""
from __future__ import annotations

import base64
import math
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "oil-slide" / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import crop_asset as ca
import deck_shell as ds
import verify_deck as vd


def _load_cjk_ttf_if_available(size: int) -> ImageFont.FreeTypeFont | None:
    """Return a real CJK TrueType font only if it renders distinct, non-blank CJK glyphs."""
    candidates = (
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "C:/Windows/Fonts/msyh.ttc",
    )
    for fp in candidates:
        if not Path(fp).is_file():
            continue
        try:
            font = ImageFont.truetype(fp, size=size)
            # Confirm distinct non-blank CJK glyph bitmaps (rules out missing-glyph tofu/blank)
            im_a = Image.new("L", (size * 2, size * 2), 0)
            im_b = Image.new("L", (size * 2, size * 2), 0)
            ImageDraw.Draw(im_a).text((4, 4), "核", fill=255, font=font)
            ImageDraw.Draw(im_b).text((4, 4), "架", fill=255, font=font)
            ba, bb = im_a.tobytes(), im_b.tobytes()
            if ba.count(255) >= 15 and bb.count(255) >= 15 and ba != bb:
                return font
        except Exception:
            continue
    return None


def _make_object_cutout(
    w: int = 440,
    h: int = 360,
    obj_box: tuple[int, int, int, int] = (95, 50, 345, 255),
) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(im).rounded_rectangle(obj_box, radius=24, fill=(45, 110, 185, 255))
    return im


def _draw_glyph_row(
    img: Image.Image,
    x: int,
    y: int,
    *,
    glyph_h: int = 24,
    count: int = 5,
    color: tuple[int, int, int, int] | tuple[int, int, int] = (22, 26, 34, 255),
    stroke: int = 3,
    slice_top: int = 0,
    style: str = "cjk",
) -> None:
    """Draw deterministic OS-font-independent multi-stroke glyph bitmaps (CJK or Latin patterns)."""
    d = ImageDraw.Draw(img)
    gw = max(11, int(glyph_h * (0.85 if style == "cjk" else 0.72)))
    step = gw + max(4, glyph_h // 4)
    y0 = y - slice_top
    y1 = y0 + glyph_h
    mid_y = (y0 + y1) // 2
    for i in range(count):
        gx = x + i * step
        gx1 = gx + gw
        mid_x = (gx + gx1) // 2
        kind = i % 5
        if style == "cjk":
            if kind == 0:  # '日'
                d.rectangle((gx, y0, gx1, y1), outline=color, width=stroke)
                d.line((gx, mid_y, gx1, mid_y), fill=color, width=stroke)
            elif kind == 1:  # '王'
                d.rectangle((mid_x - stroke // 2, y0, mid_x + stroke // 2, y1), fill=color)
                for ry in (y0, mid_y - stroke // 2, y1 - stroke):
                    d.rectangle((gx, ry, gx1, ry + stroke), fill=color)
            elif kind == 2:  # '田'
                d.rectangle((gx, y0, gx1, y1), outline=color, width=stroke)
                d.line((mid_x, y0, mid_x, y1), fill=color, width=stroke)
                d.line((gx, mid_y, gx1, mid_y), fill=color, width=stroke)
            elif kind == 3:  # '目'
                d.rectangle((gx, y0, gx1, y1), outline=color, width=stroke)
                d.line((gx, y0 + glyph_h // 3, gx1, y0 + glyph_h // 3), fill=color, width=stroke)
                d.line((gx, y0 + (2 * glyph_h) // 3, gx1, y0 + (2 * glyph_h) // 3), fill=color, width=stroke)
            else:  # '品'-like stacked openings
                d.rectangle((gx, y0, gx1, y1), outline=color, width=stroke)
                d.line((gx, mid_y, gx1, mid_y), fill=color, width=stroke)
                d.line((mid_x, mid_y, mid_x, y1), fill=color, width=stroke)
        else:
            if kind == 0:  # 'E'
                d.rectangle((gx, y0, gx + stroke, y1), fill=color)
                for ry in (y0, mid_y - stroke // 2, y1 - stroke):
                    d.rectangle((gx, ry, gx1, ry + stroke), fill=color)
            elif kind == 1:  # 'H'
                d.rectangle((gx, y0, gx + stroke, y1), fill=color)
                d.rectangle((gx1 - stroke, y0, gx1, y1), fill=color)
                d.rectangle((gx, mid_y - stroke // 2, gx1, mid_y + stroke // 2), fill=color)
            elif kind == 2:  # 'A'
                d.rectangle((gx, y0, gx + stroke, y1), fill=color)
                d.rectangle((gx1 - stroke, y0, gx1, y1), fill=color)
                d.rectangle((gx, y0, gx1, y0 + stroke), fill=color)
                d.rectangle((gx, mid_y - stroke // 2, gx1, mid_y + stroke // 2), fill=color)
            elif kind == 3:  # 'O'
                d.rectangle((gx, y0, gx1, y1), outline=color, width=stroke)
            else:  # 'M'
                d.rectangle((gx, y0, gx + stroke, y1), fill=color)
                d.rectangle((gx1 - stroke, y0, gx1, y1), fill=color)
                d.rectangle((mid_x - stroke // 2, y0, mid_x + stroke // 2, y1), fill=color)
                d.rectangle((gx, y0, gx1, y0 + stroke), fill=color)


def _draw_star5(draw: ImageDraw.ImageDraw, cx: float, cy: float, r_out: float, r_in: float, fill: tuple[int, int, int, int]) -> None:
    pts = []
    for i in range(10):
        ang = -math.pi / 2.0 + i * math.pi / 5.0
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    draw.polygon(pts, fill=fill)


def _draw_sparkle4(draw: ImageDraw.ImageDraw, cx: float, cy: float, r_out: float, r_in: float, fill: tuple[int, int, int, int]) -> None:
    pts = []
    for i in range(8):
        ang = i * math.pi / 4.0
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    draw.polygon(pts, fill=fill)


class TestDetectResidualCropText(unittest.TestCase):
    """Pure-Pillow zero-OCR detector for detached horizontal glyph bands on transparent crops."""

    def test_detects_deterministic_full_and_sliced_cjk_and_latin_bands(self) -> None:
        # 1) Full CJK-like multi-stroke title near bottom edge
        im_cjk_bot = _make_object_cutout(440, 360, (95, 40, 345, 255))
        _draw_glyph_row(im_cjk_bot, 110, 296, glyph_h=24, count=5, style="cjk")
        r1 = ca.detect_residual_crop_text(im_cjk_bot)
        self.assertTrue(r1["has_residual_text"], msg=r1)
        self.assertEqual(r1["edges"], ["bottom"])

        # 2) Sliced CJK-like title at bottom edge (only top ~13px remains)
        im_cjk_sliced = _make_object_cutout(440, 310, (95, 35, 345, 255))
        _draw_glyph_row(im_cjk_sliced, 110, 297, glyph_h=26, count=5, style="cjk")
        r2 = ca.detect_residual_crop_text(im_cjk_sliced)
        self.assertTrue(r2["has_residual_text"], msg=r2)
        self.assertEqual(r2["edges"], ["bottom"])

        # 3) Sliced CJK-like title at top edge (only bottom ~13px remains)
        im_cjk_top = _make_object_cutout(440, 340, (95, 65, 345, 310))
        _draw_glyph_row(im_cjk_top, 110, 0, glyph_h=26, count=5, slice_top=13, color=(240, 244, 250, 255), style="cjk")
        r3 = ca.detect_residual_crop_text(im_cjk_top)
        self.assertTrue(r3["has_residual_text"], msg=r3)
        self.assertEqual(r3["edges"], ["top"])

        # 4) Full Latin-like title near bottom edge
        im_lat_bot = _make_object_cutout(460, 360, (100, 40, 360, 255))
        _draw_glyph_row(im_lat_bot, 115, 298, glyph_h=20, count=6, style="latin")
        r4 = ca.detect_residual_crop_text(im_lat_bot)
        self.assertTrue(r4["has_residual_text"], msg=r4)
        self.assertEqual(r4["edges"], ["bottom"])

        # 5) Sliced Latin-like title at top edge (only bottom ~11px remains)
        im_lat_top = _make_object_cutout(460, 340, (100, 62, 360, 310))
        _draw_glyph_row(im_lat_top, 115, 0, glyph_h=22, count=6, slice_top=11, color=(255, 255, 255, 255), style="latin")
        r5 = ca.detect_residual_crop_text(im_lat_top)
        self.assertTrue(r5["has_residual_text"], msg=r5)
        self.assertEqual(r5["edges"], ["top"])

        # 6) Both top and bottom residual glyph bands
        im_both = _make_object_cutout(460, 400, (100, 75, 360, 315))
        _draw_glyph_row(im_both, 120, 12, glyph_h=20, count=6, style="latin")
        _draw_glyph_row(im_both, 120, 355, glyph_h=24, count=5, style="cjk")
        r6 = ca.detect_residual_crop_text(im_both)
        self.assertTrue(r6["has_residual_text"], msg=r6)
        self.assertEqual(r6["edges"], ["top", "bottom"])

    def test_detects_real_cjk_ttf_when_system_cjk_font_is_available(self) -> None:
        font = _load_cjk_ttf_if_available(26)
        if font is None:
            self.skipTest("No CJK TrueType font available on this host")
        im_full = _make_object_cutout(440, 360, (95, 40, 345, 255))
        ImageDraw.Draw(im_full).text((110, 296), "核心技术架构", fill=(22, 26, 34, 255), font=font)
        r_full = ca.detect_residual_crop_text(im_full)
        self.assertTrue(r_full["has_residual_text"], msg=r_full)
        self.assertEqual(r_full["edges"], ["bottom"])

        im_sliced = _make_object_cutout(440, 310, (95, 35, 345, 255))
        ImageDraw.Draw(im_sliced).text((110, 297), "核心技术架构", fill=(22, 26, 34, 255), font=font)
        r_sliced = ca.detect_residual_crop_text(im_sliced)
        self.assertTrue(r_sliced["has_residual_text"], msg=r_sliced)
        self.assertEqual(r_sliced["edges"], ["bottom"])

    def test_ignores_clean_cutouts_decorative_blobs_sparkles_dots_and_opaque_photos(self) -> None:
        # 1) Clean transparent object
        self.assertFalse(ca.detect_residual_crop_text(_make_object_cutout())["has_residual_text"])

        # 2) Object with soft drop shadow below
        im_shadow = _make_object_cutout(440, 360, (100, 40, 340, 245))
        sh = Image.new("RGBA", (440, 360), (0, 0, 0, 0))
        ImageDraw.Draw(sh).ellipse((110, 290, 330, 326), fill=(0, 0, 0, 95))
        im_shadow = Image.alpha_composite(im_shadow, sh.filter(ImageFilter.GaussianBlur(8)))
        self.assertFalse(ca.detect_residual_crop_text(im_shadow)["has_residual_text"])

        # 3) Thick horizontal dashed rule below
        im_dash = _make_object_cutout(440, 360, (100, 40, 340, 245))
        d_dash = ImageDraw.Draw(im_dash)
        for gx in range(80, 350, 50):
            d_dash.rectangle((gx, 300, gx + 32, 310), fill=(40, 40, 40, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_dash)["has_residual_text"])

        # 4) Single continuous underline bar
        im_bar = _make_object_cutout(440, 360, (100, 40, 340, 245))
        ImageDraw.Draw(im_bar).rectangle((100, 300, 340, 316), fill=(40, 40, 40, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_bar)["has_residual_text"])

        # 5) Two isolated sparkles above object
        im_spark2 = _make_object_cutout(440, 360, (100, 65, 340, 305))
        d_sp2 = ImageDraw.Draw(im_spark2)
        d_sp2.ellipse((145, 14, 160, 29), fill=(255, 210, 60, 255))
        d_sp2.ellipse((285, 12, 300, 27), fill=(255, 210, 60, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_spark2)["has_residual_text"])

        # 6a) 3 small 12x12 circular dots below an illustration (pagination dots / bullets)
        im_dots3 = _make_object_cutout(440, 360, (95, 40, 345, 255))
        d_dots3 = ImageDraw.Draw(im_dots3)
        for gx in (180, 206, 232):
            d_dots3.ellipse((gx, 300, gx + 12, 312), fill=(60, 70, 85, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_dots3)["has_residual_text"])

        # 6b) 3 small 21px stars/sparkles spaced 38px apart above an illustration (4-point & 5-point)
        im_sp4 = _make_object_cutout(440, 360, (95, 65, 345, 310))
        d_sp4 = ImageDraw.Draw(im_sp4)
        for cx in (140, 199, 258):
            _draw_sparkle4(d_sp4, cx, 22, 10.5, 3.5, (255, 205, 60, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_sp4)["has_residual_text"])

        im_sp5 = _make_object_cutout(440, 360, (95, 65, 345, 310))
        d_sp5 = ImageDraw.Draw(im_sp5)
        for cx in (140, 199, 258):
            _draw_star5(d_sp5, cx, 22, 10.5, 4.5, (255, 205, 60, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_sp5)["has_residual_text"])

        # 6c) 4 solid 14x14 legend squares below an illustration
        im_sq4 = _make_object_cutout(440, 360, (95, 40, 345, 255))
        d_sq4 = ImageDraw.Draw(im_sq4)
        for gx in (140, 168, 196, 224):
            d_sq4.rectangle((gx, 300, gx + 14, 314), fill=(58, 131, 239, 255))
        self.assertFalse(ca.detect_residual_crop_text(im_sq4)["has_residual_text"])

        # 7) Opaque RGB photo with text (not a transparent cutout)
        im_rgb = Image.new("RGB", (440, 360), (245, 245, 245))
        ImageDraw.Draw(im_rgb).rectangle((100, 40, 340, 250), fill=(40, 90, 160))
        _draw_glyph_row(im_rgb, 110, 295, glyph_h=24, count=5, color=(20, 24, 32), style="cjk")
        self.assertFalse(ca.detect_residual_crop_text(im_rgb)["has_residual_text"])

    def test_crop_asset_reports_residual_text_warning_when_bbox_includes_title(self) -> None:
        canvas = Image.new("RGB", (600, 520), (248, 248, 250))
        ImageDraw.Draw(canvas).rounded_rectangle((150, 90, 450, 310), radius=24, fill=(40, 110, 185))
        _draw_glyph_row(canvas, 160, 345, glyph_h=24, count=5, color=(22, 26, 34), style="cjk")

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            src = td / "slide.png"
            canvas.save(src)

            # Loose bbox accidentally captures the title line below the illustration
            out_bad = td / "bad.png"
            meta_bad = ca.crop_asset(src, "110,60,380,325", out_bad, coord_space="native", remove_bg="blend")
            self.assertTrue(meta_bad["ok"])
            self.assertTrue(meta_bad["has_alpha"])
            self.assertEqual(meta_bad.get("residual_text_edges"), ["bottom"], msg=meta_bad)
            self.assertIn("bottom", meta_bad.get("residual_text_warning", ""))

            # Tight bbox excluding the title stays clean with no warning fields
            out_ok = td / "ok.png"
            meta_ok = ca.crop_asset(src, "110,60,380,265", out_ok, coord_space="native", remove_bg="blend")
            self.assertTrue(meta_ok["ok"])
            self.assertNotIn("residual_text_edges", meta_ok)
            self.assertNotIn("residual_text_warning", meta_ok)


class TestVerifyDeckExpensiveSvgAndResidualCropGates(unittest.TestCase):
    """Verify Playwright DOM gate for expensive SVG filters and residual-crop-text gate."""

    def test_expensive_svg_filter_gate_blocks_inline_css_base64_fragment_img_and_passes_clean(self) -> None:
        b64_disp = base64.b64encode(
            b'<svg xmlns="http://www.w3.org/2000/svg"><filter id="d"><feDisplacementMap in="SourceGraphic" scale="12"/></filter></svg>'
        ).decode("ascii")
        url_turb = (
            "data:image/svg+xml,"
            "%3Csvg%20viewBox='0%200%20200%20200'%20xmlns='http://www.w3.org/2000/svg'%3E"
            "%3Cfilter%20id='n'%3E%3CfeTurbulence%20type='fractalNoise'%20baseFrequency='0.8'/%3E%3C/filter%3E"
            "%3Crect%20width='100%25'%20height='100%25'%20filter='url(%23n)'/%3E%3C/svg%3E"
        )
        bare_img_svg = (
            'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">'
            '<rect width="80" height="80" filter="url(%23n)"/>'
            '<defs><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.7"/></filter></defs></svg>'
        )
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            html_path = td / "web" / "index.html"
            html_path.parent.mkdir(parents=True, exist_ok=True)
            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F7F8FA",
                        "css": ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }",
                        "html": (
                            '<h1 class="t">Inline SVG Filter</h1>'
                            '<svg width="0" height="0"><defs><filter id="grain">'
                            '<feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3"/>'
                            "</filter></defs></svg>"
                        ),
                    },
                    {
                        "slide_number": 2,
                        "bg": "#F7F8FA",
                        "css": (
                            ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }"
                            f'.grain-overlay {{ position:absolute; inset:0; opacity:0.08; pointer-events:none; background-image:url("{url_turb}"); }}'
                        ),
                        "html": '<h1 class="t">CSS Data URI Turbulence</h1><div class="grain-overlay"></div>',
                    },
                    {
                        "slide_number": 3,
                        "bg": "#F7F8FA",
                        "css": (
                            ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }"
                            f'.box::after {{ content:""; position:absolute; left:120px; top:260px; width:240px; height:120px; filter:url("data:image/svg+xml;base64,{b64_disp}#d"); }}'
                        ),
                        "html": '<h1 class="t">Base64 Fragment Displacement Only</h1><div class="box"></div>',
                    },
                    {
                        "slide_number": 4,
                        "bg": "#F7F8FA",
                        "css": ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }",
                        "html": (
                            '<h1 class="t">Inline ConvolveMatrix</h1>'
                            '<svg width="0" height="0"><defs><filter id="conv">'
                            '<feConvolveMatrix order="3" kernelMatrix="0 -1 0 -1 5 -1 0 -1 0"/>'
                            "</filter></defs></svg>"
                        ),
                    },
                    {
                        "slide_number": 5,
                        "bg": "#F7F8FA",
                        "css": ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }",
                        "html": (
                            '<h1 class="t">Bare Img Data URI With Parentheses</h1>'
                            f"<img src='{bare_img_svg}' width='80' height='80' style='position:absolute;left:120px;top:240px;'>"
                        ),
                    },
                    {
                        "slide_number": 6,
                        "bg": "#F7F8FA",
                        "css": (
                            ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }"
                            ".grad { position:absolute; left:120px; top:240px; width:400px; height:200px; "
                            "background:linear-gradient(135deg, #E8F0FE, #FFFFFF); border-radius:16px; }"
                        ),
                        "html": (
                            '<h1 class="t">Clean Slide</h1>'
                            '<div class="grad"></div>'
                            '<svg width="120" height="120" style="position:absolute;left:600px;top:240px;">'
                            '<circle cx="60" cy="60" r="48" fill="#3A83EF"/></svg>'
                        ),
                    },
                ],
                theme={"title": "Expensive SVG Filter Gate Test", "bg": "#F7F8FA"},
            )
            html_path.write_text(html_text, encoding="utf-8")

            report = vd.capture_html_slides(html_path, slide_count=6, out_dir=td / "shots")
            self.assertFalse(report["ok"])

            # Assert directly against structured Playwright metrics (not remediation hint strings)
            s1_f = report["slides"][0]["metrics"]["expensiveSvgFilters"]
            self.assertTrue(
                any(f["source"] == "inline-svg" and f["primitive"] == "feTurbulence" for f in s1_f),
                msg=s1_f,
            )
            s2_f = report["slides"][1]["metrics"]["expensiveSvgFilters"]
            self.assertTrue(
                any(f["source"] == "css-background-image" and f["primitive"] == "feTurbulence" for f in s2_f),
                msg=s2_f,
            )
            s3_f = report["slides"][2]["metrics"]["expensiveSvgFilters"]
            self.assertTrue(
                any(f["source"] == "css-filter" and f["primitive"] == "feDisplacementMap" for f in s3_f),
                msg=s3_f,
            )
            s4_f = report["slides"][3]["metrics"]["expensiveSvgFilters"]
            self.assertTrue(
                any(f["source"] == "inline-svg" and f["primitive"] == "feConvolveMatrix" for f in s4_f),
                msg=s4_f,
            )
            s5_f = report["slides"][4]["metrics"]["expensiveSvgFilters"]
            self.assertTrue(
                any(f["source"] == "img-data-svg" and f["primitive"] == "feTurbulence" for f in s5_f),
                msg=s5_f,
            )
            self.assertEqual(report["slides"][5]["metrics"]["expensiveSvgFilters"], [])

            for s_num in (1, 2, 3, 4, 5):
                self.assertTrue(
                    any(f"Slide {s_num}: expensive-svg-filter" in msg for msg in report["issues"]),
                    msg=report["issues"],
                )
            self.assertFalse(
                any(msg.startswith("Slide 6:") for msg in report["issues"]),
                msg=report["issues"],
            )

    def test_expensive_svg_filter_gate_blocks_global_body_after_overlay(self) -> None:
        url_turb = (
            "data:image/svg+xml,"
            "%3Csvg%20viewBox='0%200%20120%20120'%20xmlns='http://www.w3.org/2000/svg'%3E"
            "%3Cfilter%20id='g'%3E%3CfeTurbulence%20type='fractalNoise'%20baseFrequency='0.9'/%3E%3C/filter%3E"
            "%3Crect%20width='100%25'%20height='100%25'%20filter='url(%23g)'/%3E%3C/svg%3E"
        )
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            html_path = td / "web" / "index.html"
            html_path.parent.mkdir(parents=True, exist_ok=True)
            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F7F8FA",
                        "css": ".t { position:absolute; left:120px; top:120px; font-size:56px; font-weight:800; color:#111; }",
                        "html": '<h1 class="t">Global Body Noise Slide</h1>',
                    },
                ],
                theme={
                    "title": "Global Body After Overlay Test",
                    "bg": "#F7F8FA",
                    "global_css": (
                        f'body::after {{ content:""; position:fixed; inset:0; pointer-events:none; '
                        f'opacity:0.06; background-image:url("{url_turb}"); }}'
                    ),
                },
            )
            html_path.write_text(html_text, encoding="utf-8")

            report = vd.capture_html_slides(html_path, slide_count=1, out_dir=td / "shots")
            self.assertFalse(report["ok"])
            s1_f = report["slides"][0]["metrics"]["expensiveSvgFilters"]
            self.assertTrue(
                any(
                    f["source"] == "css-background-image"
                    and f["primitive"] == "feTurbulence"
                    and f["selector"].startswith("body")
                    and f["selector"].endswith("::after")
                    for f in s1_f
                ),
                msg=s1_f,
            )
            self.assertTrue(
                any("Slide 1: expensive-svg-filter" in msg for msg in report["issues"]),
                msg=report["issues"],
            )

    def test_verify_deck_blocks_residual_crop_text_on_crops_and_cutouts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            crops_dir = td / "assets" / "crops"
            cutouts_dir = td / "assets" / "cutouts"
            crops_dir.mkdir(parents=True, exist_ok=True)
            cutouts_dir.mkdir(parents=True, exist_ok=True)

            # Bad crop with sliced CJK-like multi-stroke glyphs at bottom
            bad_crop = _make_object_cutout(440, 310, (95, 35, 345, 255))
            _draw_glyph_row(bad_crop, 110, 297, glyph_h=26, count=5, color=(20, 24, 32, 255), style="cjk")
            bad_crop.save(crops_dir / "bad-sliced.png")

            # Bad cutout with sliced Latin-like multi-stroke glyphs at top
            bad_cutout = _make_object_cutout(460, 340, (100, 62, 360, 310))
            _draw_glyph_row(bad_cutout, 115, 0, glyph_h=22, count=6, slice_top=11, color=(20, 24, 32, 255), style="latin")
            bad_cutout.save(cutouts_dir / "bad-top.webp", format="WEBP", quality=92)

            # Clean crop with no residual text
            clean_crop = _make_object_cutout(440, 360, (95, 50, 345, 300))
            clean_crop.save(crops_dir / "clean-obj.png")

            html_path = td / "web" / "index.html"
            html_path.parent.mkdir(parents=True, exist_ok=True)
            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#F7F8FA",
                        "css": (
                            ".t { position:absolute; left:120px; top:100px; font-size:52px; font-weight:800; color:#111; }"
                            ".pic { position:absolute; left:1000px; top:220px; width:440px; height:310px; }"
                        ),
                        "html": '<h1 class="t">Bad Crop Slide</h1><img class="pic" src="../assets/crops/bad-sliced.png" alt="">',
                    },
                    {
                        "slide_number": 2,
                        "bg": "#F7F8FA",
                        "css": (
                            ".t { position:absolute; left:120px; top:100px; font-size:52px; font-weight:800; color:#111; }"
                            ".pic { position:absolute; left:1000px; top:220px; width:460px; height:340px; }"
                        ),
                        "html": '<h1 class="t">Bad Cutout Slide</h1><img class="pic" src="../assets/cutouts/bad-top.webp" alt="">',
                    },
                    {
                        "slide_number": 3,
                        "bg": "#F7F8FA",
                        "css": (
                            ".t { position:absolute; left:120px; top:100px; font-size:52px; font-weight:800; color:#111; }"
                            ".pic { position:absolute; left:1000px; top:220px; width:440px; height:360px; }"
                        ),
                        "html": '<h1 class="t">Clean Crop Slide</h1><img class="pic" src="../assets/crops/clean-obj.png" alt="">',
                    },
                ],
                theme={"title": "Residual Crop Text Gate Test", "bg": "#F7F8FA"},
            )
            html_path.write_text(html_text, encoding="utf-8")

            report = vd.capture_html_slides(html_path, slide_count=3, out_dir=td / "shots")
            self.assertFalse(report["ok"])
            self.assertTrue(
                any("Slide 1: residual-crop-text" in msg and "bad-sliced.png" in msg for msg in report["issues"]),
                msg=report["issues"],
            )
            self.assertTrue(
                any("Slide 2: residual-crop-text" in msg and "bad-top.webp" in msg for msg in report["issues"]),
                msg=report["issues"],
            )
            self.assertFalse(
                any(msg.startswith("Slide 3:") for msg in report["issues"]),
                msg=report["issues"],
            )


if __name__ == "__main__":
    unittest.main()
