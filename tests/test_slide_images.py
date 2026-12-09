import base64
import hashlib
import json
import os
from io import BytesIO
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "oil-slide" / "scripts"))
import slide_images


def png(color):
    output = BytesIO()
    Image.new("RGBA", (20, 15), color).save(output, "PNG")
    return output.getvalue()


class ProjectImageLibraryTests(unittest.TestCase):
    def test_upload_deduplicates_and_invalid_payload_never_creates_image(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"XDG_CONFIG_HOME": tmp}):
            request = {"kind": "upload-project-image", "name": "透明图.png", "data": base64.b64encode(png((120, 25, 35, 190))).decode()}
            first = slide_images.run(request)["image"]
            second = slide_images.run(dict(request, name="duplicate.png"))["image"]
            self.assertEqual(first, second)
            stored = slide_images.images_dir() / (first["id"] + ".png")
            self.assertEqual(hashlib.sha256(stored.read_bytes()).hexdigest(), first["id"])
            with Image.open(stored) as obj:
                self.assertEqual(obj.getpixel((10, 10)), (120, 25, 35, 190))
            with self.assertRaises(ValueError):
                slide_images.run(dict(request, data="invalid%%%"))
            self.assertEqual(slide_images.run({"kind": "project-images"})["images"], [first])

    def test_legacy_product_images_are_individually_available_without_logo(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"XDG_CONFIG_HOME": tmp}):
            kit = slide_images.library() / ("1" * 32)
            kit.mkdir(parents=True)
            (kit / "brand.json").write_text(json.dumps({"materials": [{"file": "material-1.png", "name": "Product"}]}), encoding="utf-8")
            (kit / "material-1.png").write_bytes(png("red"))
            (kit / "logo.png").write_bytes(png("blue"))
            results = slide_images.run({"kind": "project-images"})
            self.assertEqual([row["name"] for row in results["images"]], ["Product"])
            self.assertEqual((kit / "logo.png").read_bytes(), png("blue"))
