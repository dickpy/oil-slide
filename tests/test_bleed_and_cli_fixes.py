"""Regression tests for bleed_edges, floating-bleed-cutout, verify_deck --slides carry-over, and oiloil-image.mjs retry."""
from __future__ import annotations

import base64
import http.server
import io
import json
import os
import socketserver
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = REPO_ROOT / "oil-slide" / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))

import asset_sheet
import crop_asset
import deck_shell


def _make_bleed_cutout_png(path: Path, *, width: int = 320, height: int = 320) -> None:
    """Create a transparent PNG with a solid opaque shape flush against the bottom & right edges."""
    im = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    # Character/sleeve touching bottom (y=height-1) and right (x=width-1) continuously
    draw.rectangle([110, 80, width - 1, height - 1], fill=(58, 131, 239, 255))
    im.save(path, format="PNG")


class TestBleedEdgeAndCliFixes(unittest.TestCase):
    def test_crop_asset_reports_bleed_edges_and_anchor_css(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            src = root / "s4.png"
            # Light background with a blue subject bleeding off bottom-right
            bg = Image.new("RGB", (1920, 1080), (247, 248, 250))
            draw = ImageDraw.Draw(bg)
            draw.rectangle([1300, 500, 1919, 1079], fill=(58, 131, 239))
            draw.ellipse([300, 300, 620, 620], fill=(220, 80, 60))
            bg.save(src, format="PNG")

            bleed_out = root / "bleed.png"
            res_bleed = crop_asset.crop_asset(
                src,
                "1240,460,680,620",
                bleed_out,
                coord_space="1920x1080",
                remove_bg="blend",
            )
            self.assertTrue(res_bleed["ok"])
            self.assertEqual(res_bleed.get("bleed_edges"), ["bottom", "right"])
            self.assertEqual(res_bleed.get("anchor_css"), "bottom: 0; right: 0;")

            center_out = root / "center.png"
            res_center = crop_asset.crop_asset(
                src,
                "260,260,400,400",
                center_out,
                coord_space="1920x1080",
                remove_bg="blend",
            )
            self.assertTrue(res_center["ok"])
            self.assertNotIn("bleed_edges", res_center)
            self.assertNotIn("anchor_css", res_center)

            # Rounded/pill explicit mask or opaque rect photo must NOT emit bleed_edges
            masked_out = root / "masked.png"
            res_masked = crop_asset.crop_asset(
                src,
                "1240,460,680,620",
                masked_out,
                coord_space="1920x1080",
                mask="rounded:24",
                remove_bg="none",
            )
            self.assertTrue(res_masked["ok"])
            self.assertNotIn("bleed_edges", res_masked)

            opaque_out = root / "opaque.png"
            res_opaque = crop_asset.crop_asset(
                src,
                "1240,460,680,620",
                opaque_out,
                coord_space="1920x1080",
                remove_bg="none",
            )
            self.assertTrue(res_opaque["ok"])
            self.assertNotIn("bleed_edges", res_opaque)

    def test_verify_deck_blocks_floating_bleed_cutout_and_preserves_on_incremental_slides(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "assets" / "cutouts").mkdir(parents=True, exist_ok=True)
            (root / "web" / "slides").mkdir(parents=True, exist_ok=True)
            _make_bleed_cutout_png(root / "assets" / "cutouts" / "hero.png")

            theme = {
                "title": "Bleed Test",
                "ratio": "16:9",
                "bg": "#F7F8FA",
                "ink": "#14171F",
                "accent": "#3A83EF",
                "motion": "none",
            }
            (root / "web" / "theme.json").write_text(json.dumps(theme), encoding="utf-8")
            # Slide 1: floating bleed cutout 130px above bottom & 200px from right (BAD)
            (root / "web" / "slides" / "s01.html").write_text(
                '<div style="padding:72px;"><h1>Slide One</h1><p>Body copy for slide one.</p></div>'
                '<img src="../assets/cutouts/hero.png" style="position:absolute;left:1300px;top:630px;width:320px;height:320px;" />',
                encoding="utf-8",
            )
            # Slide 2: clean anchored bleed cutout (GOOD)
            (root / "web" / "slides" / "s02.html").write_text(
                '<div style="padding:72px;"><h1>Slide Two</h1><p>Body copy for slide two.</p></div>'
                '<img src="../assets/cutouts/hero.png" style="position:absolute;right:0;bottom:0;width:320px;height:320px;" />',
                encoding="utf-8",
            )
            # Slide 3: framed rounded card containing the same cutout (GOOD, must not false-positive)
            (root / "web" / "slides" / "s03.html").write_text(
                '<div style="padding:72px;"><h1>Slide Three</h1><p>Framed card slide.</p></div>'
                '<div style="position:absolute;left:1200px;top:360px;width:320px;height:320px;border-radius:18px;overflow:hidden;border:2px solid #D9DCE3;">'
                '<img src="../assets/cutouts/hero.png" style="width:100%;height:100%;object-fit:cover;" /></div>',
                encoding="utf-8",
            )
            # Slide 4: scaleX(-1) mirrored bottom-right cutout anchored flush to bottom:0; left:0; (GOOD!)
            (root / "web" / "slides" / "s04.html").write_text(
                '<div style="padding:72px;"><h1>Slide Four</h1><p>Mirrored flush cutout.</p></div>'
                '<img src="../assets/cutouts/hero.png" style="position:absolute;left:0;bottom:0;width:320px;height:320px;transform:scaleX(-1);" />',
                encoding="utf-8",
            )
            # Slide 5: bare overflow:hidden layout column (no border/radius/bg) with floating cutout inside (BAD, must NOT bypass!)
            (root / "web" / "slides" / "s05.html").write_text(
                '<div style="padding:72px;"><h1>Slide Five</h1><p>Bare layout column.</p></div>'
                '<div style="position:absolute;left:800px;top:100px;width:900px;height:900px;overflow:hidden;">'
                '<img src="../assets/cutouts/hero.png" style="position:absolute;left:120px;top:120px;width:320px;height:320px;" /></div>',
                encoding="utf-8",
            )
            deck_shell.assemble_from_slides_dir(
                root / "web" / "slides",
                root / "web" / "index.html",
                theme_path=root / "web" / "theme.json",
                ratio="16:9",
            )

            # 0) Calling --slides 2 with NO prior audit-report.json MUST fall back to full verify (no false green!)
            p0 = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "verify_deck.py"),
                    "--html",
                    str(root / "web" / "index.html"),
                    "--out-dir",
                    str(root / "verify"),
                    "--skip-pptx",
                    "--slides",
                    "2",
                    "--json",
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertEqual(p0.returncode, 1, p0.stdout + p0.stderr)
            rep1 = json.loads(p0.stdout)
            self.assertFalse(rep1["ok"])
            issues1 = rep1["html"]["issues"]
            self.assertTrue(
                any("Slide 1: floating-bleed-cutout" in i and "bottom: 0;" in i for i in issues1),
                f"Expected floating-bleed-cutout on Slide 1, got: {issues1}",
            )
            self.assertTrue(
                any("Slide 5: floating-bleed-cutout" in i for i in issues1),
                f"Expected floating-bleed-cutout on Slide 5 (bare overflow:hidden col), got: {issues1}",
            )
            self.assertFalse(any(i.startswith("Slide 2:") for i in issues1), f"Slide 2 should pass: {issues1}")
            self.assertFalse(any(i.startswith("Slide 3:") for i in issues1), f"Slide 3 framed card should pass: {issues1}")
            self.assertFalse(any(i.startswith("Slide 4:") for i in issues1), f"Slide 4 mirrored flush should pass: {issues1}")

            # 2) Incremental --slides 2 MUST carry over Slide 1 & Slide 5's blocking issues (no false green!)
            p2 = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "verify_deck.py"),
                    "--html",
                    str(root / "web" / "index.html"),
                    "--out-dir",
                    str(root / "verify"),
                    "--skip-pptx",
                    "--slides",
                    "2",
                    "--json",
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertEqual(p2.returncode, 1, p2.stdout + p2.stderr)
            rep2 = json.loads(p2.stdout)
            self.assertFalse(rep2["ok"])
            self.assertTrue(any("Slide 1: floating-bleed-cutout" in i for i in rep2["html"]["issues"]))
            self.assertTrue(any("Slide 5: floating-bleed-cutout" in i for i in rep2["html"]["issues"]))

            # 3) Fix Slides 1 & 5 by anchoring flush -> incremental --slides 1,5 passes!
            (root / "web" / "slides" / "s01.html").write_text(
                '<div style="padding:72px;"><h1>Slide One</h1><p>Body copy for slide one.</p></div>'
                '<img src="../assets/cutouts/hero.png" style="position:absolute;right:0;bottom:0;width:320px;height:320px;" />',
                encoding="utf-8",
            )
            (root / "web" / "slides" / "s05.html").write_text(
                '<div style="padding:72px;"><h1>Slide Five</h1><p>Body copy for slide five.</p></div>'
                '<img src="../assets/cutouts/hero.png" style="position:absolute;right:0;bottom:0;width:320px;height:320px;" />',
                encoding="utf-8",
            )
            deck_shell.assemble_from_slides_dir(
                root / "web" / "slides",
                root / "web" / "index.html",
                theme_path=root / "web" / "theme.json",
                ratio="16:9",
            )
            p3 = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "verify_deck.py"),
                    "--html",
                    str(root / "web" / "index.html"),
                    "--out-dir",
                    str(root / "verify"),
                    "--skip-pptx",
                    "--slides",
                    "1,5",
                    "--json",
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertEqual(p3.returncode, 0, p3.stdout + p3.stderr)
            rep3 = json.loads(p3.stdout)
            self.assertTrue(rep3["ok"])

    def test_verify_deck_catches_10px_gap_object_fit_contain_and_1px_antialiased_edge(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "assets" / "cutouts").mkdir(parents=True, exist_ok=True)
            (root / "web" / "slides").mkdir(parents=True, exist_ok=True)

            # Sprite with 1px antialiased semi-transparent outer row (y=319 alpha=90) and solid hard cut on y=318
            im = Image.new("RGBA", (320, 320), (0, 0, 0, 0))
            draw = ImageDraw.Draw(im)
            draw.rectangle([90, 80, 319, 318], fill=(58, 131, 239, 255))
            draw.line([(90, 319), (319, 319)], fill=(58, 131, 239, 90))
            im.save(root / "assets" / "cutouts" / "aa_bleed.png", format="PNG")

            theme = {
                "title": "Tight Bleed Guard",
                "ratio": "16:9",
                "bg": "#F7F8FA",
                "ink": "#14171F",
                "accent": "#3A83EF",
                "motion": "none",
            }
            (root / "web" / "theme.json").write_text(json.dumps(theme), encoding="utf-8")
            # Slide 1: 10px white sliver at bottom (top:750 + height:320 = 1070, 10px above 1080) -> MUST fail!
            (root / "web" / "slides" / "s01.html").write_text(
                '<div style="padding:72px;"><h1>Ten Pixel Gap</h1><p>Bottom gap check.</p></div>'
                '<img src="../assets/cutouts/aa_bleed.png" style="position:absolute;right:0;top:750px;width:320px;height:320px;" />',
                encoding="utf-8",
            )
            # Slide 2: object-fit:contain letterbox centered vertically inside full-height box -> painted bottom floats!
            (root / "web" / "slides" / "s02.html").write_text(
                '<div style="padding:72px;"><h1>Object Fit Contain</h1><p>Letterboxed sprite.</p></div>'
                '<img src="../assets/cutouts/aa_bleed.png" style="position:absolute;right:0;top:0;width:320px;height:1080px;object-fit:contain;" />',
                encoding="utf-8",
            )
            deck_shell.assemble_from_slides_dir(
                root / "web" / "slides",
                root / "web" / "index.html",
                theme_path=root / "web" / "theme.json",
                ratio="16:9",
            )
            p = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPTS_DIR / "verify_deck.py"),
                    "--html",
                    str(root / "web" / "index.html"),
                    "--out-dir",
                    str(root / "verify"),
                    "--skip-pptx",
                    "--json",
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertEqual(p.returncode, 1, p.stdout + p.stderr)
            rep = json.loads(p.stdout)
            issues = rep["html"]["issues"]
            self.assertTrue(
                any("Slide 1: floating-bleed-cutout" in i and "BOTTOM" in i for i in issues),
                f"Expected 10px bottom sliver with 1px AA edge to be blocked on Slide 1, got: {issues}",
            )
            self.assertTrue(
                any("Slide 2: floating-bleed-cutout" in i and "BOTTOM" in i for i in issues),
                f"Expected object-fit:contain floating painted bottom to be blocked on Slide 2, got: {issues}",
            )

    def test_asset_sheet_slice_reports_bleed_edges_and_anchor_css(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            sheet_path = root / "sheet.png"
            sheet = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
            draw = ImageDraw.Draw(sheet)
            # Single-cell sprite bleeding off the bottom edge of the sheet
            draw.rectangle([140, 140, 380, 511], fill=(58, 131, 239, 255))
            sheet.save(sheet_path, format="PNG")
            out_dir = root / "out"
            res = asset_sheet.slice_sheet(sheet_path, ["sleeve"], 1, 1, out_dir)
            self.assertEqual(len(res), 1)
            self.assertEqual(res[0].get("bleed_edges"), ["bottom"])
            self.assertEqual(res[0].get("anchor_css"), "bottom: 0;")

            # WebP slice output preserves RGBA alpha and bleed_edges
            webp_dir = root / "out_webp"
            res_webp = asset_sheet.slice_sheet(sheet_path, ["sleeve"], 1, 1, webp_dir, fmt="webp", quality=86)
            self.assertEqual(len(res_webp), 1)
            webp_file = Path(res_webp[0]["path"])
            self.assertEqual(webp_file.suffix, ".webp")
            self.assertTrue(webp_file.is_file())
            self.assertEqual(res_webp[0].get("bleed_edges"), ["bottom"])
            with Image.open(webp_file) as wim:
                self.assertEqual(wim.format, "WEBP")
                self.assertEqual(wim.mode, "RGBA")

            # crop_asset also honors .webp extension while preserving alpha and bleed_edges
            src_rgb = root / "src_webp.png"
            bg = Image.new("RGB", (1920, 1080), (247, 248, 250))
            ImageDraw.Draw(bg).rectangle([1300, 500, 1919, 1079], fill=(58, 131, 239))
            bg.save(src_rgb, format="PNG")
            crop_webp = root / "crop.webp"
            res_crop = crop_asset.crop_asset(
                src_rgb,
                "1240,460,680,620",
                crop_webp,
                coord_space="1920x1080",
                remove_bg="blend",
            )
            self.assertTrue(res_crop["ok"])
            self.assertEqual(Path(res_crop["path"]).suffix, ".webp")
            self.assertEqual(res_crop.get("bleed_edges"), ["bottom", "right"])
            with Image.open(crop_webp) as cim:
                self.assertEqual(cim.format, "WEBP")
                self.assertEqual(cim.mode, "RGBA")

    def test_oiloil_image_retries_once_on_confirmed_unbilled_504_and_never_on_402_or_500(self):
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (58, 131, 239)).save(buf, format="PNG")
        png_b64 = base64.b64encode(buf.getvalue()).decode("ascii")

        state: dict[str, object] = {"mode": "504_then_ok", "calls": [], "keys": []}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or "0")
                _ = self.rfile.read(length)
                keys = state["keys"]
                assert isinstance(keys, list)
                keys.append(self.headers.get("Idempotency-Key"))
                calls = state["calls"]
                assert isinstance(calls, list)
                calls.append(len(calls) + 1)
                mode = state["mode"]
                if mode == "504_then_ok" and len(calls) == 1:
                    body = json.dumps({"request_id": "req_a1b2c3", "error": {"code": "timeout"}}).encode("utf-8")
                    self.send_response(504)
                elif mode == "429_then_ok" and len(calls) == 1:
                    body = json.dumps({"request_id": "req_r429", "error": {"code": "rate_limit_exceeded"}}).encode("utf-8")
                    self.send_response(429)
                elif mode in ("504_then_ok", "429_then_ok"):
                    body = json.dumps(
                        {
                            "image": {"mime_type": "image/png", "data": png_b64},
                            "usage": {"credits": 4, "balance": 96},
                        }
                    ).encode("utf-8")
                    self.send_response(200)
                elif mode == "402":
                    body = json.dumps({"error": {"code": "insufficient_credits"}}).encode("utf-8")
                    self.send_response(402)
                elif mode == "503_unavailable":
                    body = json.dumps({"request_id": "req_u503", "error": {"code": "unavailable"}}).encode("utf-8")
                    self.send_response(503)
                else:
                    body = b"internal error"
                    self.send_response(500)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, fmt: str, *args: object) -> None:
                pass

        server = socketserver.TCPServer(("127.0.0.1", 0), _Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as td:
                env = {
                    **os.environ,
                    "OIL_SLIDE_TOKEN": "test-token",
                    "OIL_IMAGE_API": f"http://127.0.0.1:{port}",
                }
                # Case 1: Confirmed unbilled 504 -> retries once with a fresh idempotency key and succeeds
                out1 = Path(td) / "ok.png"
                r1 = subprocess.run(
                    ["node", str(SCRIPTS_DIR / "oiloil-image.mjs"), "image", "test prompt", "--out", str(out1)],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(r1.returncode, 0, r1.stdout + r1.stderr)
                self.assertTrue(out1.is_file())
                self.assertEqual(len(state["calls"]), 2)
                self.assertNotEqual(state["keys"][0], state["keys"][1])

                # Case 2: 402 insufficient credits -> exit 4, zero retries
                state["mode"] = "402"
                state["calls"] = []
                state["keys"] = []
                r2 = subprocess.run(
                    ["node", str(SCRIPTS_DIR / "oiloil-image.mjs"), "image", "test prompt", "--out", str(Path(td) / "no.png")],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(r2.returncode, 4, r2.stdout + r2.stderr)
                self.assertEqual(len(state["calls"]), 1)

                # Case 3: Ambiguous 500 -> exit 7, zero retries (safety invariant)
                state["mode"] = "500"
                state["calls"] = []
                state["keys"] = []
                r3 = subprocess.run(
                    ["node", str(SCRIPTS_DIR / "oiloil-image.mjs"), "image", "test prompt", "--out", str(Path(td) / "err.png")],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(r3.returncode, 7, r3.stdout + r3.stderr)
                self.assertEqual(len(state["calls"]), 1)

                # Case 4: Confirmed unbilled 429 rate_limit_exceeded -> retries once with fresh key
                state["mode"] = "429_then_ok"
                state["calls"] = []
                state["keys"] = []
                out4 = Path(td) / "ok429.png"
                r4 = subprocess.run(
                    ["node", str(SCRIPTS_DIR / "oiloil-image.mjs"), "image", "test prompt", "--out", str(out4)],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(r4.returncode, 0, r4.stdout + r4.stderr)
                self.assertTrue(out4.is_file())
                self.assertEqual(len(state["calls"]), 2)
                self.assertNotEqual(state["keys"][0], state["keys"][1])

                # Case 5: 503 unavailable (unknownOutcome in image-wallet.ts) -> NEVER retries
                state["mode"] = "503_unavailable"
                state["calls"] = []
                state["keys"] = []
                r5 = subprocess.run(
                    ["node", str(SCRIPTS_DIR / "oiloil-image.mjs"), "image", "test prompt", "--out", str(Path(td) / "err503.png")],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertNotEqual(r5.returncode, 0, r5.stdout + r5.stderr)
                self.assertEqual(len(state["calls"]), 1)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
