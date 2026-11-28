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
        self.assertEqual(grid_for(1, ratio="3:4"), (1, 1, "1152x1536"))
        self.assertEqual(grid_for(3, ratio="3:4"), (1, 3, "1152x1536"))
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
