"""Tests for transparent asset sheet prompts and slicing."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

SCRIPT = Path(__file__).resolve().parents[1] / "oil-slide" / "scripts" / "asset_sheet.py"
sys.path.insert(0, str(SCRIPT.parent))
from asset_sheet import build_prompt, contact_sheet, grid_for, slice_sheet


class TestAssetSheet(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.sheet = self.directory / "sheet.png"
        self.out = self.directory / "out"

    def test_grid_table(self):
        expected = [(1, 1), (2, 1), (3, 1), (2, 2), (3, 2), (3, 2)]
        for n, (cols, rows) in enumerate(expected, 1):
            with self.subTest(n=n):
                self.assertEqual(grid_for(n), (cols, rows, "1024x1024" if n == 1 else "1536x1024"))
        self.assertEqual(grid_for(1, ratio="3:4"), (1, 1, "1104x1472"))
        self.assertEqual(grid_for(3, ratio="3:4"), (1, 3, "1104x1472"))
        self.assertEqual(grid_for(1, ratio="9:16"), (1, 1, "864x1536"))
        self.assertEqual(grid_for(4, ratio="1:1"), (2, 2, "1024x1024"))
        for n in (0, 7):
            with self.assertRaises(ValueError):
                grid_for(n)

    def test_prompt_lists_items_and_positions(self):
        items = [{"name": f"icon-{i}", "description": f"第{i}个图标"} for i in range(1, 6)]
        prompt = build_prompt(items, 3, 2)
        positions = ["第一行第 1 格", "第一行第 2 格", "第一行第 3 格", "第二行第 1 格", "第二行第 2 格"]
        for item, position in zip(items, positions):
            self.assertIn(f"{position}（{item['name']}）：{item['description']}", prompt)
        self.assertIn("未指定物件的格子保持完全透明", prompt)
        self.assertIn("仅作物件参考", prompt)
        self.assertIn("补全", prompt)

    def test_slices_multipart_item_and_flags_empty_and_edges(self):
        sheet = Image.new("RGBA", (300, 100))
        draw = ImageDraw.Draw(sheet)
        draw.rectangle((10, 15, 30, 29), fill="red")
        draw.rectangle((51, 35, 98, 49), fill="blue")
        draw.point((4, 70), fill="yellow")
        # Its centroid is in the middle cell but the object extends into the first.
        draw.rectangle((99, 0, 153, 9), fill="green")
        draw.point((240, 55), fill="blue")
        sheet.save(self.sheet)

        first, second, empty = slice_sheet(self.sheet, ["parts", "edge", "blank"], 3, 1, self.out)
        self.assertEqual(first["flags"], ["touches_cell_edge"])
        self.assertEqual(second["flags"], ["touches_cell_edge", "touches_canvas_edge"])
        self.assertEqual(empty, {"name": "blank", "path": None, "size": None, "flags": ["empty"]})
        self.assertFalse((self.out / "blank.png").exists())
        with Image.open(first["path"]) as asset:
            self.assertEqual(asset.mode, "RGBA")
            self.assertEqual(asset.getbbox(), (10, 15, 99, 50))
            self.assertEqual(asset.getpixel((10, 15)), (255, 0, 0, 255))
            self.assertEqual(asset.getpixel((51, 35)), (0, 0, 255, 255))
            self.assertEqual(asset.getpixel((100, 1))[3], 0)

    def test_opaque_sheets_are_rejected(self):
        for mode in ("RGB", "RGBA"):
            with self.subTest(mode=mode):
                Image.new(mode, (50, 50), "white").save(self.sheet)
                with self.assertRaisesRegex(ValueError, "fully opaque"):
                    slice_sheet(self.sheet, ["object"], 1, 1, self.out)

    def test_auto_mattes_opaque_sheet_with_uniform_background_and_preserves_interior_white(self):
        sheet = Image.new("RGB", (240, 120), (255, 255, 255))
        draw = ImageDraw.Draw(sheet)
        # Left item: dark blue badge with an enclosed white dot inside (must remain opaque!)
        draw.rectangle((25, 25, 95, 95), fill=(30, 60, 160))
        draw.rectangle((50, 50, 70, 70), fill=(255, 255, 255))
        # Right item: orange circle
        draw.ellipse((145, 25, 215, 95), fill=(235, 110, 40))
        sheet.save(self.sheet)

        results = slice_sheet(self.sheet, ["badge", "sun"], 2, 1, self.out)
        self.assertEqual(len(results), 2)
        for item in results:
            self.assertTrue(item.get("auto_matted"))
            self.assertEqual(item["flags"], [])
            self.assertTrue(Path(item["path"]).is_file())
        with Image.open(results[0]["path"]) as badge:
            self.assertEqual(badge.mode, "RGBA")
            # Corner is transparent
            self.assertEqual(badge.getpixel((0, 0))[3], 0)
            # Center enclosed white highlight stays fully opaque
            cx, cy = badge.width // 2, badge.height // 2
            self.assertEqual(badge.getpixel((cx, cy)), (255, 255, 255, 255))

    def test_auto_matte_preserves_light_gray_foreground_and_cross_cell_interior(self):
        # Regression: soft fringe must NOT propagate BFS into light-gray foreground (#E2E4E8),
        # and cross-cell object straddling x=120 must NOT be punctured by interior grid seeding.
        sheet = Image.new("RGB", (240, 120), (255, 255, 255))
        draw = ImageDraw.Draw(sheet)
        # Left item: light-gray card (#DCDFE4, RGB dist ~35 from white) inside cell 1
        draw.rectangle((20, 20, 90, 100), fill=(220, 223, 228))
        # Right item: dark frame straddling cell divider x=120 with white core right at x=120
        draw.rectangle((105, 20, 220, 100), fill=(30, 50, 140))
        draw.rectangle((114, 40, 140, 80), fill=(255, 255, 255))
        sheet.save(self.sheet)

        results = slice_sheet(self.sheet, ["card", "cross"], 2, 1, self.out)
        self.assertEqual(len(results), 2)
        with Image.open(results[0]["path"]) as card:
            # Interior of light-gray card remains fully opaque (not flooded!)
            self.assertEqual(card.getpixel((card.width // 2, card.height // 2))[3], 255)
        with Image.open(results[1]["path"]) as cross:
            # White core straddling the x=120 gutter stays fully opaque (not punctured!)
            self.assertEqual(cross.getpixel((cross.width // 4, cross.height // 2)), (255, 255, 255, 255))

    def test_rejects_opaque_sheet_with_busy_non_uniform_border(self):
        sheet = Image.new("RGB", (120, 120), (255, 255, 255))
        draw = ImageDraw.Draw(sheet)
        for x in range(0, 120, 4):
            draw.rectangle((x, 0, x + 2, 120), fill=(20, 40, 80) if (x // 4) % 2 == 0 else (220, 180, 40))
        sheet.save(self.sheet)
        with self.assertRaisesRegex(ValueError, "fully opaque"):
            slice_sheet(self.sheet, ["object"], 1, 1, self.out)

    def test_contact_sheet_displays_both_mats(self):
        Image.new("RGBA", (20, 20), "red").save(self.sheet)
        output = self.directory / "check.png"
        contact_sheet([self.sheet], output)
        with Image.open(output) as image:
            self.assertEqual(image.getpixel((0, image.height - 1)), (238, 242, 248))
            self.assertEqual(image.getpixel((image.width - 1, image.height - 1)), (60, 64, 72))

    def test_cli_prompt_and_slice(self):
        items = self.directory / "items.json"
        items.write_text('[{"name":"item","description":"图标"}]', encoding="utf-8")
        sheet = Image.new("RGBA", (100, 100))
        ImageDraw.Draw(sheet).rectangle((30, 30, 59, 59), fill="blue")
        sheet.save(self.sheet)
        prompt = subprocess.check_output([sys.executable, str(SCRIPT), "prompt", "--items", str(items)])
        self.assertEqual(json.loads(prompt)["size"], "1024x1024")
        output = subprocess.check_output([
            sys.executable, str(SCRIPT), "slice", "--sheet", str(self.sheet),
            "--items", str(items), "--out-dir", str(self.out),
        ])
        self.assertEqual(json.loads(output)[0]["path"], str(self.out / "item.png"))

    def test_six_icon_sample(self):
        sheet = Image.new("RGBA", (300, 200))
        draw = ImageDraw.Draw(sheet)
        for index, color in enumerate(("red", "green", "blue", "orange", "purple", "yellow")):
            row, col = divmod(index, 3)
            x, y = col * 100, row * 100
            draw.ellipse((x + 20, y + 20, x + 80, y + 80), fill=color)
        sheet.save(self.sheet)

        results = slice_sheet(self.sheet, [f"icon-{i}" for i in range(6)], 3, 2, self.out)
        self.assertEqual(len(results), 6)
        for result in results:
            self.assertNotIn("empty", result["flags"])
            with Image.open(result["path"]) as image:
                self.assertEqual(image.mode, "RGBA")
                low, high = image.getchannel("A").getextrema()
                self.assertEqual(low, 0)
                self.assertGreater(high, 16)
