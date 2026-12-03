"""Regression tests for bleed_edges, floating-bleed-cutout, verify_deck --slides carry-over, and custom image channel routing."""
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

    def test_image_and_edit_commands_use_saved_channel_only(self):
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), "navy").save(buf, format="PNG")
        fixture = buf.getvalue()
        calls = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                raw = self.rfile.read(int(self.headers["Content-Length"]))
                calls.append((self.path, self.headers.get("Authorization"), raw))
                failures = {"/broken/": 503, "/invalid/": 400, "/limited/": 429}
                for prefix, status in failures.items():
                    if self.path.startswith(prefix):
                        self.send_error(status)
                        return
                body = json.dumps({"data": [{"b64_json": base64.b64encode(fixture).decode()}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        with http.server.HTTPServer(("127.0.0.1", 0), Handler) as server, tempfile.TemporaryDirectory() as td:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            root = f"http://127.0.0.1:{server.server_port}"
            cfg = Path(td) / "oil-slide/image-channel.json"
            cfg.parent.mkdir()
            env = dict(os.environ, XDG_CONFIG_HOME=td, APPDATA=td, OIL_SLIDE_PYTHON=sys.executable,
                       OPENAI_BASE_URL=root + "/ignored", CODEX_PPT_IMAGE_MODEL="wrong-model",
                       OPENAI_API_KEY="wrong-key", OIL_IMAGE_API=root + "/oil", OIL_SLIDE_TOKEN="old-token",
                       NO_PROXY="127.0.0.1", no_proxy="127.0.0.1")
            def configure(url):
                cfg.write_text(json.dumps({"baseUrl": url, "model": "my-image-alias", "apiKey": "channel-key"}))
            entry = [sys.executable, str(REPO_ROOT / "oil-slide/vendor/image-to-editable-ppt/cli/editppt/runtime/image_gen.py")]
            cli = ["node", str(SCRIPTS_DIR / "oiloil-image.mjs"), "image"]
            def run(args):
                return subprocess.run(args, env=env, text=True, capture_output=True, timeout=20)
            configure(root + "/v1")
            out = Path(td) / "sample.png"
            result = run([*cli, "Sample", "--out", str(out)])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(out.read_bytes(), fixture)
            edit = run([*entry, "edit", "--prompt", "Match style", "--image", str(out), "--out", str(Path(td) / "edit.png")])
            self.assertEqual(edit.returncode, 0, edit.stderr)
            self.assertEqual([call[0] for call in calls], ["/v1/images/generations", "/v1/images/edits"])
            self.assertEqual([call[1] for call in calls], ["Bearer channel-key"] * 2)
            self.assertEqual(json.loads(calls[0][2])["model"], "my-image-alias")
            self.assertIn(b"my-image-alias", calls[1][2])
            self.assertIn(fixture, calls[1][2])
            configure(root + "/broken")
            failed = run([*cli, "Retry", "--out", str(Path(td) / "failed.png")])
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn("503", failed.stderr)
            self.assertNotIn("channel-key", failed.stderr)
            self.assertEqual(len(calls), 3)

            channel_specs = [
                ("first", "/broken", "default-image"),
                ("second", "/limited", "rate-limited-image"),
                ("third", "/v1", "backup-image"),
                ("unused", "/never", "not-opted-in"),
            ]
            config = {
                "version": 2, "revision": "test", "channels": [
                    {"id": cid, "baseUrl": root + path, "apiKey": cid + "-key", "models": [model]}
                    for cid, path, model in channel_specs
                ],
                "routes": [{"channelId": cid, "model": model} for cid, _, model in channel_specs[:3]],
            }
            cfg.write_text(json.dumps(config))
            calls.clear()
            generated = Path(td) / "backup.png"
            result = run([*cli, "Sample", "--out", str(generated)])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("backup-image", result.stderr)
            self.assertEqual([json.loads(call[2])["model"] for call in calls],
                             ["default-image", "rate-limited-image", "backup-image"])
            self.assertEqual([call[1] for call in calls], ["Bearer first-key", "Bearer second-key", "Bearer third-key"])

            calls.clear()
            result = run([*entry, "edit", "--prompt", "Keep style", "--image", str(generated),
                          "--image", str(out), "--out", str(Path(td) / "backup-edit.png")])
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual([call[0] for call in calls],
                             ["/broken/images/edits", "/limited/images/edits", "/v1/images/edits"])
            self.assertTrue(all(body.count(fixture) == 2 for _, _, body in calls))

            config["channels"][0]["baseUrl"] = root + "/invalid"
            cfg.write_text(json.dumps(config))
            calls.clear()
            result = run([*cli, "Invalid input", "--out", str(Path(td) / "invalid.png")])
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("400", result.stderr)
            self.assertEqual([call[0] for call in calls], ["/invalid/images/generations"])

            config["routes"] = []
            cfg.write_text(json.dumps(config))
            self.assertNotEqual(run([*cli, "No default"]).returncode, 0)
            cfg.unlink()
            env.pop("OPENAI_BASE_URL")
            self.assertNotEqual(run([*cli, "Missing config"]).returncode, 0)
            self.assertEqual(len(calls), 1)
            server.shutdown()


if __name__ == "__main__":
    unittest.main()
