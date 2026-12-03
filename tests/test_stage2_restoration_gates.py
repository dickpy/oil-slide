#!/usr/bin/env python3
"""Regression tests for Stage-2 editable restoration gates (ISS-006, ISS-007, ISS-008)."""
from __future__ import annotations

import random
import re
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter
from pptx import Presentation

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "oil-slide" / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import crop_asset as ca
import deck_shell as ds
import html_to_pptx as h2p
import verify_deck as vd


class TestHeavyFontsAndCrossPlatformPptx(unittest.TestCase):
    """ISS-006: Heavy CJK/Latin font ladders in deck_shell.py and cross-platform mapping in html_to_pptx.py."""

    def test_deck_shell_heavy_cjk_ordering_and_full_names(self) -> None:
        font_css, _, _, _, _ = ds._build_font_faces("sans")
        blocks = re.findall(r"@font-face\s*\{[^}]+\}", font_css, re.I | re.S)

        def find_block(family: str, weight: str) -> str:
            for blk in blocks:
                if (
                    f"font-family: '{family}'" in blk
                    and re.search(rf"font-weight\s*:\s*{re.escape(weight)}\s*;", blk)
                ):
                    return blk
            self.fail(f"Missing @font-face for {family!r} weight {weight!r}")

        required_heavy_faces = [
            "AlibabaPuHuiTi_3_115_Black",
            "Alibaba PuHuiTi 3.0 115 Black",
            "AlibabaPuHuiTi_3_105_Heavy",
            "Alibaba PuHuiTi 3.0 105 Heavy",
            "AlimamaShuHeiTi",
            "Source Han Sans SC Heavy",
            "SourceHanSansSC-Heavy",
            "Source Han Sans CN Heavy",
            "Noto Sans CJK SC Black",
            "NotoSansCJKsc-Black",
            "Lantinghei SC Heavy",
            "FZLanTingHeiS-H-GB",
            "AlibabaPuHuiTi_3_95_ExtraBold",
            "Alibaba PuHuiTi 3.0 95 ExtraBold",
        ]

        for family, weight in (
            ("AlibabaPuHuiTi3", "800"),
            ("AlibabaPuHuiTi3", "900"),
            ("AlimamaShuHei", "600 900"),
            ("BrandDisplay", "800"),
            ("BrandDisplay", "900"),
            ("BrandSans", "800 900"),
        ):
            blk = find_block(family, weight)
            hi_idx = blk.find("HiraginoSansGB-W6")
            pf_idx = blk.find("PingFangSC-Semibold")
            self.assertGreater(hi_idx, 0, msg=f"{family} {weight} missing HiraginoSansGB-W6")
            self.assertGreater(pf_idx, hi_idx, msg=f"{family} {weight} must keep Hiragino before PingFang")
            for face in required_heavy_faces:
                pos = blk.find(f"local('{face}')")
                self.assertGreater(pos, 0, msg=f"{family} {weight} missing {face!r}")
                self.assertLess(
                    pos,
                    hi_idx,
                    msg=f"{family} {weight}: heavy face {face!r} must precede HiraginoSansGB-W6",
                )

        # 700 weights include both PostScript and space-separated full names
        for family in ("AlibabaPuHuiTi3", "BrandDisplay", "BrandSans"):
            blk700 = find_block(family, "700")
            self.assertIn("local('AlibabaPuHuiTi_3_85_Bold')", blk700)
            self.assertIn("local('Alibaba PuHuiTi 3.0 85 Bold')", blk700)

        # BrandNumeric split into 600 700 and 800 900 with genuine heavy Latin numerals
        num_bold = find_block("BrandNumeric", "600 700")
        self.assertIn("local('SFProDisplay-Bold')", num_bold)
        self.assertIn("local('SFProDisplay-Semibold')", num_bold)

        num_heavy = find_block("BrandNumeric", "800 900")
        for face in (
            "SFProDisplay-Black",
            "SFProDisplay-Heavy",
            "Arial Black",
            "HelveticaNeue-CondensedBlack",
            "AlibabaPuHuiTi_3_105_Heavy",
            "Noto Sans Black",
            "Segoe UI Black",
        ):
            self.assertIn(f"local('{face}')", num_heavy)

    def test_html_to_pptx_map_fonts_cross_platform(self) -> None:
        # Heavy generic/webfont sans >= 800 -> Arial Black + Microsoft YaHei, bold=True across profiles
        for prof in ("macos", "windows", "cross-platform"):
            self.assertEqual(
                h2p.map_fonts("'AlibabaPuHuiTi3', sans-serif", 900, font_profile=prof),
                ("Arial Black", "Microsoft YaHei", True),
            )
            self.assertEqual(
                h2p.map_fonts("'Space Grotesk', sans-serif", 800, font_profile=prof),
                ("Arial Black", "Microsoft YaHei", True),
            )
        # Semibold/Bold webfont sans 600..799 -> profile Latin + Microsoft YaHei, bold=True
        self.assertEqual(
            h2p.map_fonts("'Plus Jakarta Sans', sans-serif", 700, font_profile="macos"),
            ("Helvetica Neue", "Microsoft YaHei", True),
        )
        self.assertEqual(
            h2p.map_fonts("'Plus Jakarta Sans', sans-serif", 700, font_profile="windows"),
            ("Segoe UI", "Microsoft YaHei", True),
        )
        self.assertEqual(
            h2p.map_fonts("'Plus Jakarta Sans', sans-serif", 700, font_profile="cross-platform"),
            ("Arial", "Microsoft YaHei", True),
        )
        # Explicit CJK font preserved as ea_typeface
        self.assertEqual(
            h2p.map_fonts("'PingFang SC', sans-serif", 600, font_profile="macos"),
            ("Helvetica Neue", "PingFang SC", True),
        )
        self.assertEqual(
            h2p.map_fonts("'PingFang SC', sans-serif", 400, font_profile="windows"),
            ("Segoe UI", "PingFang SC", False),
        )
        # Serif preserved (explicit CJK serif preserved; generic serif follows profile)
        self.assertEqual(
            h2p.map_fonts("'Noto Serif SC', Georgia, serif", 900, font_profile="macos"),
            ("Georgia", "Noto Serif SC", True),
        )
        self.assertEqual(
            h2p.map_fonts("'Fraunces', serif", 900, font_profile="macos"),
            ("Georgia", "STSongti-SC-Black", True),
        )
        self.assertEqual(
            h2p.map_fonts("'Fraunces', serif", 500, font_profile="macos"),
            ("Georgia", "Songti SC", False),
        )
        self.assertEqual(
            h2p.map_fonts("'Fraunces', serif", 500, font_profile="windows"),
            ("Georgia", "SimSun", False),
        )
        # Monospace preserved with Microsoft YaHei CJK (explicit Consolas respected)
        self.assertEqual(
            h2p.map_fonts("'JetBrains Mono', Menlo, monospace", 700, font_profile="macos"),
            ("Menlo", "Microsoft YaHei", True),
        )
        self.assertEqual(
            h2p.map_fonts("'JetBrains Mono', Menlo, monospace", 700, font_profile="windows"),
            ("Consolas", "Microsoft YaHei", True),
        )
        self.assertEqual(
            h2p.map_fonts("Consolas, monospace", 400, font_profile="macos"),
            ("Consolas", "Microsoft YaHei", False),
        )

    def test_add_native_textbox_heavy_width_buffer_and_canvas_clamp(self) -> None:
        prs = Presentation()
        prs.slide_width = h2p.SLIDE_W_EMU
        prs.slide_height = h2p.SLIDE_H_EMU
        slide = prs.slides.add_slide(prs.slide_layouts[6])

        def make_tb(x: float, w: float, fw: int, align: str = "left") -> dict:
            return {
                "align": align,
                "lines": [
                    {
                        "x": x,
                        "y": 120.0,
                        "w": w,
                        "h": 88.0,
                        "runs": [
                            {
                                "text": "98.6% 提速",
                                "fontSize": 80.0,
                                "fontWeight": fw,
                                "fontFamily": "sans-serif",
                                "color": "#111111",
                            }
                        ],
                    }
                ],
            }

        box_bold = h2p.add_native_textbox(slide, make_tb(200.0, 500.0, 700))
        box_heavy = h2p.add_native_textbox(slide, make_tb(200.0, 500.0, 900))
        self.assertGreater(
            box_heavy.width / h2p.EMU_PER_PX,
            box_bold.width / h2p.EMU_PER_PX + 40.0,
            "Heavy (>=800) textbox must receive wider horizontal buffer for Arial Black advance width",
        )
        expected_min_w = 500.0 + (500.0 * 0.12 + 80.0 * 0.28)
        self.assertGreaterEqual(box_heavy.width / h2p.EMU_PER_PX, expected_min_w - 0.5)

        # Clamped cleanly within [0, canvas_w] near edges while preserving RIGHT and CENTER anchors
        box_left = h2p.add_native_textbox(slide, make_tb(1650.0, 260.0, 900, align="left"), canvas_w=1920.0)
        self.assertAlmostEqual(box_left.left / h2p.EMU_PER_PX, 1650.0, delta=0.5)
        self.assertLessEqual((box_left.left + box_left.width) / h2p.EMU_PER_PX, 1920.5)

        # RIGHT near left edge: x=10, w=260 -> max_x=270; box_x clamps to 0 without shifting right anchor past 270
        box_right = h2p.add_native_textbox(slide, make_tb(10.0, 260.0, 900, align="right"), canvas_w=1920.0)
        right_left_px = box_right.left / h2p.EMU_PER_PX
        right_end_px = (box_right.left + box_right.width) / h2p.EMU_PER_PX
        self.assertAlmostEqual(right_left_px, 0.0, delta=0.5)
        self.assertAlmostEqual(right_end_px, 270.0, delta=0.5)

        # CENTER spanning near both edges: x=10, w=1890 -> center_x=955 stays anchored at 955
        box_center_wide = h2p.add_native_textbox(slide, make_tb(10.0, 1890.0, 900, align="center"), canvas_w=1920.0)
        cw_left = box_center_wide.left / h2p.EMU_PER_PX
        cw_right = (box_center_wide.left + box_center_wide.width) / h2p.EMU_PER_PX
        self.assertGreaterEqual(cw_left, -0.5)
        self.assertLessEqual(cw_right, 1920.5)
        self.assertAlmostEqual((cw_left + cw_right) * 0.5, 955.0, delta=0.5)

        # CENTER near right edge: x=1400, w=460 -> center_x=1630 stays anchored at 1630 with symmetric cap
        box_center_edge = h2p.add_native_textbox(slide, make_tb(1400.0, 460.0, 900, align="center"), canvas_w=1920.0)
        ce_left = box_center_edge.left / h2p.EMU_PER_PX
        ce_right = (box_center_edge.left + box_center_edge.width) / h2p.EMU_PER_PX
        self.assertGreaterEqual(ce_left, -0.5)
        self.assertLessEqual(ce_right, 1920.5)
        self.assertAlmostEqual((ce_left + ce_right) * 0.5, 1630.0, delta=0.5)


class TestRenderedContrastAndCardContainment(unittest.TestCase):
    """ISS-007: Rendered-pixel text contrast gate & visual card containment gate in verify_deck.py."""

    def test_evaluate_rendered_text_contrast_blocks_invisible_and_overflow_and_passes_clean(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)

            # 1) Full-width navy-on-navy (#0B1236 on #0B1236 -> 1.0:1) => blocking
            shot_navy = td / "navy.png"
            Image.new("RGB", (1920, 1080), (11, 18, 54)).save(shot_navy)
            blocks, warns = vd.evaluate_rendered_text_contrast(
                shot_navy,
                [
                    {
                        "id": "tb-navy",
                        "text": "看不见的深蓝字",
                        "x": 120,
                        "y": 140,
                        "w": 320,
                        "h": 42,
                        "colorRgb": [11, 18, 54],
                        "fontSize": 32,
                    }
                ],
            )
            self.assertEqual(len(blocks), 1)
            self.assertEqual(blocks[0]["code"], "low-contrast-text")
            self.assertLess(blocks[0]["contrast"], 2.2)
            self.assertEqual(warns, [])

            # 2) Partial white text overflowing dark navy card onto bright lime backdrop (#C7F25A -> ~1.22:1) => blocking
            shot_split = td / "split.png"
            im_split = Image.new("RGB", (1920, 1080), (199, 242, 90))
            ImageDraw.Draw(im_split).rectangle((80, 120, 480, 560), fill=(11, 18, 54))
            im_split.save(shot_split)
            blocks_split, _ = vd.evaluate_rendered_text_contrast(
                shot_split,
                [
                    {
                        "id": "tb-overflow",
                        "text": "白字超出深蓝卡片落到浅绿底上",
                        "x": 120,
                        "y": 200,
                        "w": 540,
                        "h": 40,
                        "colorRgb": [255, 255, 255],
                        "fontSize": 30,
                    }
                ],
            )
            self.assertEqual(len(blocks_split), 1)
            self.assertEqual(blocks_split[0]["segment"], 2)
            self.assertLess(blocks_split[0]["contrast"], 2.2)

            # 3) Normal legible text (#1A1F1C on #F4EFE3) => pass
            shot_clean = td / "clean.png"
            Image.new("RGB", (1920, 1080), (244, 239, 227)).save(shot_clean)
            b_ok, w_ok = vd.evaluate_rendered_text_contrast(
                shot_clean,
                [
                    {
                        "id": "tb-clean",
                        "text": "清晰可读标题",
                        "x": 100,
                        "y": 100,
                        "w": 420,
                        "h": 56,
                        "colorRgb": [26, 31, 28],
                        "fontSize": 48,
                    }
                ],
            )
            self.assertEqual(b_ok, [])
            self.assertEqual(w_ok, [])

            # 4) Noisy textured photo backdrop (high stddev >= 36) => skipped, zero false positive
            shot_photo = td / "photo.png"
            rng = random.Random(42)
            noisy = Image.new("RGB", (600, 300))
            noisy.putdata([(rng.randint(0, 255), rng.randint(0, 255), rng.randint(0, 255)) for _ in range(600 * 300)])
            noisy.save(shot_photo)
            b_photo, w_photo = vd.evaluate_rendered_text_contrast(
                shot_photo,
                [
                    {
                        "id": "tb-photo",
                        "text": "Photo Overlay",
                        "x": 100,
                        "y": 100,
                        "w": 240,
                        "h": 40,
                        "colorRgb": [128, 128, 128],
                        "fontSize": 32,
                    }
                ],
                canvas_w=600,
                canvas_h=300,
            )
            self.assertEqual(b_photo, [])
            self.assertEqual(w_photo, [])

            # 5) Tight white pill badge on dark slide (1px padding so outer band hits dark slide, interior is white) => pass
            shot_pill = td / "pill.png"
            im_pill = Image.new("RGB", (600, 300), (11, 18, 54))
            ImageDraw.Draw(im_pill).rectangle((98, 99, 262, 133), fill=(255, 255, 255))
            im_pill.save(shot_pill)
            b_pill, w_pill = vd.evaluate_rendered_text_contrast(
                shot_pill,
                [
                    {
                        "id": "tb-pill",
                        "text": "Badge",
                        "x": 100,
                        "y": 100,
                        "w": 160,
                        "h": 32,
                        "colorRgb": [11, 18, 54],
                        "alpha": 0.85,
                        "fontSize": 22,
                    }
                ],
                canvas_w=600,
                canvas_h=300,
            )
            self.assertEqual(b_pill, [])
            self.assertEqual(w_pill, [])

            # 6) Corrupt / unreadable screenshot file degrades gracefully without raising
            bad_shot = td / "corrupt.png"
            bad_shot.write_bytes(b"not-a-valid-png")
            b_bad, w_bad = vd.evaluate_rendered_text_contrast(
                bad_shot,
                [
                    {
                        "id": "tb-corrupt",
                        "text": "Test",
                        "x": 100,
                        "y": 100,
                        "w": 160,
                        "h": 32,
                        "colorRgb": [0, 0, 0],
                        "fontSize": 24,
                    }
                ],
            )
            self.assertEqual(b_bad, [])
            self.assertEqual(w_bad, [])

    def test_evaluate_text_card_containment_nested_flat_and_exclusions(self) -> None:
        cards = [
            {"id": "card-nested", "x": 100, "y": 200, "w": 400, "h": 300, "domOrder": 10},
            {"id": "card-flat", "x": 600, "y": 200, "w": 380, "h": 300, "domOrder": 20},
            {"id": "accent-bar", "x": 1100, "y": 200, "w": 150, "h": 360, "domOrder": 30},
            {"id": "col-left", "x": 120, "y": 600, "w": 500, "h": 320, "domOrder": 40},
        ]
        text_boxes = [
            # 1) Nested overflow right by 90px => BLOCK
            {
                "id": "tb-nested-overflow",
                "text": "超长不换行嵌套卡片标题文字溢出右侧",
                "x": 130,
                "y": 230,
                "w": 460,
                "h": 36,
                "fontSize": 28,
                "isNowrap": True,
                "ancestorCardIds": ["card-nested"],
                "domOrder": 11,
            },
            # 2) Flat sibling overflow right by 85px => BLOCK
            {
                "id": "tb-flat-overflow",
                "text": "平级定位文字超出背景卡片右侧边界",
                "x": 625,
                "y": 240,
                "w": 440,
                "h": 36,
                "fontSize": 28,
                "isNowrap": True,
                "ancestorCardIds": [],
                "domOrder": 25,
            },
            # 3) Normal wrapped text inside nested card => PASS
            {
                "id": "tb-clean",
                "text": "正常卡片内文案",
                "x": 130,
                "y": 300,
                "w": 320,
                "h": 40,
                "fontSize": 24,
                "isNowrap": False,
                "ancestorCardIds": ["card-nested"],
                "domOrder": 12,
            },
            # 4) Wide heading starting over narrow left accent bar (card.w < 200 and tb.w > card.w * 1.35) => PASS
            {
                "id": "tb-accent-heading",
                "text": "跨左侧装饰窄条的标题",
                "x": 1110,
                "y": 240,
                "w": 480,
                "h": 44,
                "fontSize": 32,
                "isNowrap": False,
                "ancestorCardIds": [],
                "domOrder": 35,
            },
            # 5) Intentional centered full-canvas title spanning columns => PASS
            {
                "id": "tb-centered-banner",
                "text": "全画布居中跨栏主标题展示文字内容",
                "x": 420,
                "y": 640,
                "w": 1080,
                "h": 64,
                "fontSize": 56,
                "isNowrap": False,
                "ancestorCardIds": [],
                "domOrder": 45,
            },
        ]

        hits = vd.evaluate_text_card_containment(text_boxes, cards)
        hit_ids = {h["id"] for h in hits}
        self.assertEqual(hit_ids, {"tb-nested-overflow", "tb-flat-overflow"})
        nested_hit = next(h for h in hits if h["id"] == "tb-nested-overflow")
        self.assertEqual(nested_hit["card_id"], "card-nested")
        self.assertAlmostEqual(nested_hit["overflow_right_px"], 90.0, delta=0.5)
        self.assertIn("white-space: nowrap", nested_hit["hint"])

        flat_hit = next(h for h in hits if h["id"] == "tb-flat-overflow")
        self.assertEqual(flat_hit["card_id"], "card-flat")
        self.assertAlmostEqual(flat_hit["overflow_right_px"], 85.0, delta=0.5)

    def test_capture_html_slides_wires_contrast_and_card_overflow_gates(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            html_path = td / "web" / "index.html"
            html_path.parent.mkdir(parents=True, exist_ok=True)
            html_text = ds.assemble_deck_html(
                slides=[
                    {
                        "slide_number": 1,
                        "bg": "#C7F25A",
                        "css": (
                            ".navy-card { position:absolute; left:100px; top:160px; width:360px; height:360px; background:#0B1236; border-radius:20px; padding:28px; }"
                            ".invisible-txt { font-size:32px; font-weight:700; color:#0B1236; margin:0 0 24px 0; }"
                            ".overflow-txt { font-size:32px; font-weight:800; color:#FFFFFF; white-space:nowrap; margin:0; }"
                        ),
                        "html": (
                            '<div class="navy-card">'
                            '  <p class="invisible-txt">隐形深蓝文字</p>'
                            '  <h2 class="overflow-txt">这段超长白色标题一定会溢出卡片右侧落到浅绿底上</h2>'
                            "</div>"
                        ),
                    },
                    {
                        "slide_number": 2,
                        "bg": "#F4EFE3",
                        "css": (
                            ".good-card { position:absolute; left:120px; top:180px; width:640px; height:360px; background:#FFFFFF; border:2px solid #D8D2C5; border-radius:20px; padding:32px; }"
                            ".good-title { font-size:40px; font-weight:800; color:#1A1F1C; margin:0 0 18px 0; }"
                            ".ellip-title { font-size:28px; font-weight:700; color:#1A1F1C; margin:0; width:560px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }"
                            ".divider-box { position:absolute; left:860px; top:180px; width:260px; height:320px; border-left:4px solid #3A83EF; background:transparent; padding-left:20px; }"
                            ".divider-heading { font-size:32px; font-weight:700; color:#1A1F1C; white-space:nowrap; margin:0; }"
                            ".sr-decor { position:absolute; left:120px; top:620px; font-size:32px; color:#F4EFE3; }"
                        ),
                        "html": (
                            '<div class="good-card">'
                            '  <h1 class="good-title">高对比度且完整容纳在卡片内</h1>'
                            '  <p class="ellip-title">这段刻意设置了省略号截断的超长单行标题不应该触发溢出误报或外部对比度采样</p>'
                            "</div>"
                            '<div class="divider-box">'
                            '  <h2 class="divider-heading">单侧装饰竖线旁边的宽标题不应被当成卡片</h2>'
                            "</div>"
                            '<div class="sr-decor" aria-hidden="true">隐藏装饰文本</div>'
                        ),
                    },
                ],
                theme={"title": "ISS-007 Gate Test", "bg": "#F4EFE3"},
            )
            html_path.write_text(html_text, encoding="utf-8")

            report = vd.capture_html_slides(html_path, slide_count=2, out_dir=td / "shots")
            self.assertFalse(report["ok"])
            self.assertTrue(
                any("Slide 1: low-contrast-text" in msg for msg in report["issues"]),
                msg=report["issues"],
            )
            self.assertTrue(
                any("Slide 1: text-overflows-card" in msg for msg in report["issues"]),
                msg=report["issues"],
            )
            self.assertFalse(
                any(msg.startswith("Slide 2:") for msg in report["issues"]),
                msg=report["issues"],
            )
            # Single-sided divider bar (border-left only, transparent bg) must not be collected as a visualCard
            s2_cards = report["slides"][1]["metrics"]["visualCards"]
            self.assertEqual(len(s2_cards), 1, msg=s2_cards)


class TestCropAssetCardSurfaceProtection(unittest.TestCase):
    """ISS-008: Card-interior illustration crop must not jump across card border or grow into card text."""

    def test_blend_uses_local_card_surface_and_excludes_adjacent_card_title(self) -> None:
        # Reproduce exact real-world failure: #F8F8F9 card on #EBEBEC canvas with dark text 15px below bbox
        canvas = Image.new("RGB", (600, 480), (235, 235, 236))  # #EBEBEC
        draw = ImageDraw.Draw(canvas)
        # Light card interior (#F8F8F9)
        draw.rounded_rectangle((60, 40, 540, 440), radius=18, fill=(248, 248, 249))

        # Illustration with soft halo inside bbox (100, 80, 460, 310) -> w=360, h=230
        halo = Image.new("L", canvas.size, 0)
        ImageDraw.Draw(halo).ellipse((150, 110, 410, 290), fill=140)
        canvas = Image.composite(
            Image.new("RGB", canvas.size, (120, 170, 240)),
            canvas,
            halo.filter(ImageFilter.GaussianBlur(6)),
        )
        draw = ImageDraw.Draw(canvas)
        draw.ellipse((165, 125, 395, 278), fill=(46, 125, 90))

        # Dark card title text sitting 15px below the bbox (y=325..348)
        for gx in range(180, 380, 22):
            draw.rectangle((gx, 325, gx + 14, 348), fill=(25, 28, 36))

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            src = td / "card_slide.png"
            out = td / "tree.png"
            canvas.save(src)
            meta = ca.crop_asset(
                src,
                "100,80,360,230",
                out,
                coord_space="native",
                remove_bg="blend",
            )
            self.assertTrue(meta["ok"])
            self.assertTrue(meta["has_alpha"])
            # Must NOT grow downward into the card title at y=325
            _, _, _, final_bottom = meta["crop_px"]
            self.assertLess(final_bottom, 325, msg=f"Grew into adjacent card text: meta={meta}")
            self.assertEqual(meta["grown_px"]["left"], 0)
            self.assertEqual(meta["grown_px"]["right"], 0)

            with Image.open(out) as res_im:
                px = res_im.load()
                # Corners cleanly transparent (card background removed)
                self.assertEqual(px[0, 0][3], 0)
                self.assertEqual(px[res_im.width - 1, res_im.height - 1][3], 0)
                # Center of illustration opaque
                self.assertEqual(px[res_im.width // 2, res_im.height // 2][3], 255)
                # Zero dark clipped text pixels near bottom edge
                dark_bottom = sum(
                    1
                    for yy in range(max(0, res_im.height - 12), res_im.height)
                    for xx in range(res_im.width)
                    if px[xx, yy][3] > 30 and (px[xx, yy][0] + px[xx, yy][1] + px[xx, yy][2]) / 3 < 90
                )
                self.assertEqual(dark_bottom, 0)

    def test_grow_blend_box_stops_before_card_border_and_across_quiet_valley(self) -> None:
        # Subject touches bottom edge of bbox, fades to quiet card interior for 2px, then dark text appears 3px later
        canvas = Image.new("RGB", (400, 400), (232, 232, 235))
        draw = ImageDraw.Draw(canvas)
        # Card from x=40..360, y=40..360 in #FAFAFB
        draw.rectangle((40, 40, 360, 360), fill=(250, 250, 251))
        # Subject inside (100, 100, 300, 260) that extends 4px past bottom edge to y=264
        draw.rectangle((140, 120, 260, 264), fill=(35, 95, 180))
        # Quiet gap y=265..267, then dark card title at y=268..288
        draw.rectangle((130, 268, 270, 288), fill=(20, 20, 25))

        out, final, skip = ca._blend_crop_with_meta(canvas, (100, 100, 300, 260))
        self.assertIsNone(skip)
        # Must include subject extension up to ~264..267, and stop strictly BEFORE y=268 text!
        self.assertGreaterEqual(final[3], 265)
        self.assertLessEqual(final[3], 268)
        # Verify zero dark text pixels leaked at the very bottom
        px = out.load()
        dark_last = sum(
            1
            for xx in range(out.width)
            if px[xx, out.height - 1][3] > 40 and sum(px[xx, out.height - 1][:3]) / 3 < 80
        )
        self.assertEqual(dark_last, 0)

    def test_blend_preserves_linear_gradient_plane_instead_of_flattening_to_constant(self) -> None:
        # Smooth linear gradient backdrop with a central illustration: _blend_background must
        # keep the fitted non-zero linear plane rather than flattening to a constant local_bg.
        grad = Image.new("RGB", (600, 400))
        grad.putdata(
            [
                (212 + round(x * 0.05), 218 + round(y * 0.04), 232 + round(x * 0.03))
                for y in range(400)
                for x in range(600)
            ]
        )
        ImageDraw.Draw(grad).ellipse((230, 130, 370, 270), fill=(32, 82, 168))

        box = (180, 90, 420, 310)
        w, h = box[2] - box[0], box[3] - box[1]
        room = (box[0], box[1], grad.width - box[2], grad.height - box[3])
        limits = [min(96, round(span * 0.15), space) for span, space in zip((w, h, w, h), room)]
        bg_fn = ca._blend_background(grad, box, limits)
        self.assertFalse(getattr(bg_fn, "_is_local_card", False))
        _, dx, dy = bg_fn._plane
        self.assertGreater(dx[0], 0.02, msg=f"Expected linear x-slope preserved, got dx={dx}")
        self.assertGreater(dy[1], 0.015, msg=f"Expected linear y-slope preserved, got dy={dy}")

        out, final, skip = ca._blend_crop_with_meta(grad, box)
        self.assertIsNone(skip)
        self.assertEqual(final, box)
        # All 4 corners across the sloped gradient must cleanly resolve to alpha=0
        px = out.load()
        for cx, cy in ((0, 0), (out.width - 1, 0), (0, out.height - 1), (out.width - 1, out.height - 1)):
            self.assertEqual(px[cx, cy][3], 0, msg=f"corner ({cx},{cy}) alpha={px[cx, cy][3]}")
        self.assertEqual(px[out.width // 2, out.height // 2][3], 255)


if __name__ == "__main__":
    unittest.main()
