"""Comprehensive regression tests for GitHub Issues #1-#5 and all 12 Codex review findings."""
from __future__ import annotations

import base64
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from lxml import etree
from PIL import Image
from pptx import Presentation
from pptx.enum.text import PP_ALIGN
from pptx.oxml import parse_xml
from pptx.oxml.ns import qn

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = REPO_ROOT / "oil-slide" / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import _runtime_utils as ru
import brand_ref
import html_to_pptx as h2p
import verify_deck as vd

_NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main"


class TestIssue1RuntimeBrowserDiscovery(unittest.TestCase):
    """Issue #1 + Codex #3 & #8: Unified Chrome/Edge discovery, cached registry layouts, fallback order."""

    def test_find_chrome_binary_windows_standard_paths(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pf = root / "ProgramFiles"
            pf86 = root / "ProgramFilesX86"
            local = root / "LocalAppData"

            chrome_exe = pf / "Google" / "Chrome" / "Application" / "chrome.exe"
            edge_exe = pf86 / "Microsoft" / "Edge" / "Application" / "msedge.exe"
            chromium_exe = local / "Chromium" / "Application" / "chrome.exe"

            orig_is_file = Path.is_file

            def _only_tmp(p: Path) -> bool:
                return str(p).startswith(str(root)) and orig_is_file(p)

            env = {
                "PROGRAMFILES": str(pf),
                "PROGRAMFILES(X86)": str(pf86),
                "LOCALAPPDATA": str(local),
            }

            chromium_exe.parent.mkdir(parents=True, exist_ok=True)
            chromium_exe.write_bytes(b"MZ")
            with (
                patch.object(ru, "_is_windows", return_value=True),
                patch.dict(os.environ, env, clear=True),
                patch.object(ru.shutil, "which", return_value=None),
                patch.object(Path, "is_file", _only_tmp),
            ):
                self.assertEqual(ru.find_chrome_binary(), str(chromium_exe))

            edge_exe.parent.mkdir(parents=True, exist_ok=True)
            edge_exe.write_bytes(b"MZ")
            with (
                patch.object(ru, "_is_windows", return_value=True),
                patch.dict(os.environ, env, clear=True),
                patch.object(ru.shutil, "which", return_value=None),
                patch.object(Path, "is_file", _only_tmp),
            ):
                self.assertEqual(ru.find_chrome_binary(), str(edge_exe))

            chrome_exe.parent.mkdir(parents=True, exist_ok=True)
            chrome_exe.write_bytes(b"MZ")
            with (
                patch.object(ru, "_is_windows", return_value=True),
                patch.dict(os.environ, env, clear=True),
                patch.object(ru.shutil, "which", return_value=None),
                patch.object(Path, "is_file", _only_tmp),
            ):
                self.assertEqual(ru.find_chrome_binary(), str(chrome_exe))

    def test_iter_playwright_cached_chromiums_covers_all_layouts_and_xdg_cache(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            orig_is_file = Path.is_file

            def _only_tmp(p: Path) -> bool:
                return str(p).startswith(str(root)) and orig_is_file(p)

            # macOS: Chrome for Testing + Chromium + headless shell
            mac_pw = root / "mac-pw"
            cft_1228 = mac_pw / "chromium-1228" / "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
            shell_1228 = mac_pw / "chromium_headless_shell-1228" / "chrome-headless-shell-mac-arm64/chrome-headless-shell"
            old_1208 = mac_pw / "chromium-1208" / "chrome-mac-x64/Chromium.app/Contents/MacOS/Chromium"
            for p in (cft_1228, shell_1228, old_1208):
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("#!/bin/sh\n", encoding="utf-8")
                p.chmod(0o755)

            with (
                patch.object(ru, "_is_windows", return_value=False),
                patch.object(sys, "platform", "darwin"),
                patch.dict(os.environ, {"PLAYWRIGHT_BROWSERS_PATH": str(mac_pw)}, clear=True),
                patch.object(Path, "is_file", _only_tmp),
            ):
                found = ru.iter_playwright_cached_chromiums()
                self.assertEqual(found, [str(cft_1228), str(shell_1228), str(old_1208)])
                self.assertEqual(ru.find_playwright_cached_chromium(), str(cft_1228))

            # Linux: $XDG_CACHE_HOME/ms-playwright takes priority over ~/.cache/ms-playwright, supports chrome-linux64/arm64
            xdg_root = root / "xdg"
            xdg_bin = xdg_root / "ms-playwright" / "chromium-1230" / "chrome-linux64" / "chrome"
            xdg_bin.parent.mkdir(parents=True, exist_ok=True)
            xdg_bin.write_text("#!/bin/sh\n", encoding="utf-8")
            xdg_bin.chmod(0o755)

            with (
                patch.object(ru, "_is_windows", return_value=False),
                patch.object(sys, "platform", "linux"),
                patch.dict(os.environ, {"XDG_CACHE_HOME": str(xdg_root)}, clear=True),
                patch.object(Path, "is_file", _only_tmp),
            ):
                self.assertEqual(ru.iter_playwright_cached_chromiums(), [str(xdg_bin)])

    def test_launch_chromium_tries_all_cached_revisions_and_rejects_non_launch_errors(self) -> None:
        calls: list[dict] = []

        # Broken newest cached revision (1228) must fall through to working older cached revision (1208)
        # BEFORE falling back to channel="chrome"/"msedge".
        def _launch_older_cached(**kw):
            calls.append(dict(kw))
            if kw.get("executable_path") == "/cached/chromium-1208/chrome":
                return "OLDER_CACHED_OK"
            raise RuntimeError("BrowserType.launch: Executable doesn't exist")

        fake_pw = SimpleNamespace(chromium=SimpleNamespace(launch=_launch_older_cached))

        with (
            patch.dict(os.environ, {}, clear=True),
            patch.object(ru, "find_chrome_binary", return_value="/sys/chrome"),
            patch.object(
                ru,
                "iter_playwright_cached_chromiums",
                return_value=["/cached/chromium-1228/chrome", "/cached/chromium-1208/chrome"],
            ),
        ):
            res = ru.launch_chromium(fake_pw, headless=True, args=["--headless=new"])

        self.assertEqual(res, "OLDER_CACHED_OK")
        # Priority order: Playwright default -> cached revisions (newest first) -> auto-discovered system Chrome -> channels
        self.assertEqual(
            [(c.get("executable_path"), c.get("channel")) for c in calls],
            [
                (None, None),
                ("/cached/chromium-1228/chrome", None),
                ("/cached/chromium-1208/chrome", None),
            ],
        )

        # Missing host dependencies & browser process exit (TargetClosedError) MUST trigger fallback to older working browser
        for startup_err in (
            "BrowserType.launch: Target page, context or browser has been closed\nBrowser logs:\n...",
            "BrowserType.launch: Host system is missing dependencies to run browsers.",
        ):
            retry_calls: list[str | None] = []

            def _launch_startup_fallback(**kw):
                retry_calls.append(kw.get("executable_path"))
                if kw.get("executable_path") == "/cached/chromium-1208/chrome":
                    return "FALLBACK_OK"
                raise RuntimeError(startup_err)

            retry_pw = SimpleNamespace(chromium=SimpleNamespace(launch=_launch_startup_fallback))
            with (
                patch.dict(os.environ, {}, clear=True),
                patch.object(ru, "find_chrome_binary", return_value=None),
                patch.object(
                    ru,
                    "iter_playwright_cached_chromiums",
                    return_value=["/cached/chromium-1228/chrome", "/cached/chromium-1208/chrome"],
                ),
            ):
                self.assertEqual(ru.launch_chromium(retry_pw, headless=True), "FALLBACK_OK")
            self.assertEqual(retry_calls, [None, "/cached/chromium-1228/chrome", "/cached/chromium-1208/chrome"])

        # Codex #8: unrelated RuntimeError and Playwright argument validation errors must NOT be retried!
        for err_msg in (
            "Chromium launch must run on its owner thread",
            "BrowserType.launch: args[0]: expected string, got number",
        ):
            err_calls = 0

            def _launch_non_retryable(**kw):
                nonlocal err_calls
                err_calls += 1
                raise RuntimeError(err_msg)

            bad_pw = SimpleNamespace(chromium=SimpleNamespace(launch=_launch_non_retryable))
            with (
                patch.dict(os.environ, {}, clear=True),
                patch.object(ru, "find_chrome_binary", return_value="/sys/chrome"),
                patch.object(ru, "iter_playwright_cached_chromiums", return_value=["/cached/chromium-1228/chrome"]),
                self.assertRaises(RuntimeError),
            ):
                ru.launch_chromium(bad_pw, headless=True)
            self.assertEqual(err_calls, 1, msg=f"Should not retry error: {err_msg}")

    def test_brand_ref_browser_bin_precedence_and_subprocess_oserror_fallback(self) -> None:
        # Codex #8: BROWSER_BIN must take precedence over system Chrome in brand_ref.find_browser()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            custom_bin = root / "my-browser"
            custom_bin.write_text("#!/bin/sh\n", encoding="utf-8")
            custom_bin.chmod(0o755)
            with patch.dict(os.environ, {"BROWSER_BIN": str(custom_bin)}, clear=True):
                self.assertEqual(brand_ref.find_browser(), str(custom_bin))

            # render_brand_card catches OSError from subprocess.run and falls back to Playwright
            logo_png = root / "logo.png"
            Image.new("RGBA", (64, 64), (58, 131, 239, 255)).save(logo_png)
            out_card = root / "card.png"

            pw_called = False

            class _FakePage:
                def goto(self, *a, **kw): pass
                def screenshot(self, path, **kw):
                    Image.new("RGB", (brand_ref.CARD_W, brand_ref.CARD_H), (255, 255, 255)).save(path)

            class _FakeBrowser:
                def new_page(self, **kw): return _FakePage()
                def close(self): pass

            class _FakePW:
                def __enter__(self):
                    nonlocal pw_called
                    pw_called = True
                    return SimpleNamespace(chromium=SimpleNamespace(launch=lambda **kw: _FakeBrowser()))
                def __exit__(self, *a): return False

            with (
                patch.object(brand_ref, "find_browser", return_value="/nonexistent/broken-chrome"),
                patch.object(brand_ref.subprocess, "run", side_effect=OSError("Exec format error")),
                patch.dict(sys.modules, {"playwright.sync_api": SimpleNamespace(sync_playwright=lambda: _FakePW())}),
            ):
                meta = brand_ref.render_brand_card(
                    logo_png=logo_png,
                    name="TestBrand",
                    colors=[("#3A83EF", "Cobalt")],
                    out_card=out_card,
                )
            self.assertTrue(pw_called)
            self.assertTrue(out_card.is_file())
            self.assertEqual(meta["size"], [brand_ref.CARD_W, brand_ref.CARD_H])


class TestIssue2BrowserlessManifestFallback(unittest.TestCase):
    """Issue #2 + Codex #11 & #12: Browserless fallback pointer placement & standalone single-file import."""

    def test_skill_md_places_browserless_pointer_at_stage2_entry(self) -> None:
        skill_md = (REPO_ROOT / "oil-slide" / "SKILL.md").read_text(encoding="utf-8")
        restore_md = (REPO_ROOT / "oil-slide" / "references" / "restore-and-pptx.md").read_text(encoding="utf-8")
        self.assertIn("--from-manifest", skill_md)
        self.assertIn("--from-manifest", restore_md)
        self.assertIn("soffice --headless --convert-to pdf", restore_md)
        self.assertIn("manifest_version: 1", restore_md)
        # Codex #12: pointer must appear right at the Stage 2 delivery choice (before step 4 & browser commands)
        self.assertLess(skill_md.index("--from-manifest"), skill_md.index("### 4."))
        self.assertLess(skill_md.index("--from-manifest"), skill_md.index("scripts/deck_shell.py --slides-dir"))
        self.assertNotIn("--from-manifest", skill_md.split("pptx-missing-image", 1)[1])

    def test_standalone_single_file_copy_imports_and_builds_manifest_without_js_or_hijack(self) -> None:
        # Codex #11: copy html_to_pptx.py alone into an empty temp dir (no extract_slide_dom.js, no _runtime_utils.py)
        # AND poison sys.modules["_runtime_utils"] with a decoy module!
        manifest = {
            "manifest_version": 1,
            "canvas": {"width": 1920, "height": 1080},
            "title": "Standalone Copy Test",
            "slides": [
                {
                    "slideIdx": 1,
                    "backgroundColor": "rgb(248, 250, 252)",
                    "hasBackgroundImage": False,
                    "backgroundImageCss": "",
                    "motionPreset": "none",
                    "transition": "none",
                    "hasVisibleText": True,
                    "items": [
                        {
                            "kind": "text",
                            "align": "left",
                            "blockWidth": 900,
                            "direction": "ltr",
                            "lines": [
                                {
                                    "x": 120,
                                    "y": 140,
                                    "w": 760,
                                    "h": 64,
                                    "runs": [
                                        {
                                            "text": "Browserless Standalone Build",
                                            "fontFamily": "Arial, sans-serif",
                                            "fontSize": 56,
                                            "fontWeight": 700,
                                            "fontStyle": "normal",
                                            "color": "rgb(15, 23, 42)",
                                            "opacity": 1.0,
                                            "letterSpacingPx": 0.0,
                                        }
                                    ],
                                }
                            ],
                        }
                    ],
                    "captureRequests": [],
                }
            ],
        }
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            lone_h2p = root / "html_to_pptx.py"
            shutil.copy2(SCRIPTS_DIR / "html_to_pptx.py", lone_h2p)
            out_pptx = root / "standalone.pptx"

            decoy = SimpleNamespace(
                __file__=str(root / "unrelated_runtime_utils.py"),
                find_chrome_binary=lambda *a, **kw: "/hijacked/binary",
            )
            with (
                patch.dict(sys.modules, {"_runtime_utils": decoy, "playwright.sync_api": None}),
                patch.dict(os.environ, {"OIL_SLIDE_DIR": "", "OIL_ART_PPT_DIR": ""}),
            ):
                spec = importlib.util.spec_from_file_location("lone_h2p_mod", lone_h2p)
                assert spec and spec.loader
                lone_mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(lone_mod)

                # Must NOT be hijacked by unrelated sys.modules["_runtime_utils"]
                self.assertIsNone(lone_mod._load_runtime_utils())
                self.assertNotEqual(lone_mod.find_chrome_binary(), "/hijacked/binary")

                # Must build PPTX from manifest with zero extract_slide_dom.js and zero Playwright
                res = lone_mod.build_pptx_from_manifest(manifest, root, out_pptx, do_audit=True)
                self.assertTrue(res["ok"], msg=res)
                self.assertTrue(out_pptx.is_file())


class TestIssue3OoxmlAnimationsAndFonts(unittest.TestCase):
    """Issue #3 + Codex #4, #7, #9: OOXML entrance animations, <p:bldP>, timing audit, and font profiles."""

    def test_compiled_animated_slide_with_picture_ooxml_invariants(self) -> None:
        buf = io.BytesIO()
        Image.new("RGB", (120, 80), (58, 131, 239)).save(buf, format="PNG")
        img_data_uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

        click_divs = "\n".join(
            f'<p class="click-item" data-anim="float-left" data-anim-trigger="click" data-anim-order="1" '
            f'style="position:absolute;left:120px;top:{320 + i * 56}px;font-size:28px;color:#0F172A;">'
            f"Click bullet {i + 1}</p>"
            for i in range(10)
        )
        html_doc = f"""<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: #FFFFFF; font-family: 'Inter', sans-serif; }}
  .slide {{ position: relative; width: 1920px; height: 1080px; background: #FFFFFF; }}
</style>
</head>
<body data-motion="refined">
  <section class="slide is-active" data-slide="1" data-motion="refined" data-transition="fade">
    <h1 data-anim="float-up" data-anim-order="1" style="position:absolute;left:120px;top:90px;font-size:72px;font-weight:700;color:#0F172A;">Auto Headline</h1>
    <img data-anim="fade" data-anim-order="2" src="{img_data_uri}" style="position:absolute;left:1100px;top:120px;width:360px;height:240px;" />
    {click_divs}
  </section>
</body>
</html>"""

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            html_path = root / "index.html"
            out_pptx = root / "anim.pptx"
            html_path.write_text(html_doc, encoding="utf-8")

            res = h2p.compile_html_to_pptx(html_path, out_pptx, do_audit=True, font_profile="windows")
            self.assertTrue(res["ok"], msg=res)
            self.assertEqual(h2p.audit_pptx_timing_xml(out_pptx), [])
            vd_audit = vd.audit_pptx(out_pptx)
            self.assertTrue(vd_audit["ok"], msg=vd_audit)

            prs = Presentation(str(out_pptx))
            sld_el = prs.slides[0]._element
            xml_str = etree.tostring(sld_el, encoding="unicode")

            # 1) All style.visibility <p:set> use val="visible", zero val="vis"
            set_nodes = sld_el.findall(f".//{{{_NS_P}}}set")
            self.assertGreaterEqual(len(set_nodes), 12)
            for set_el in set_nodes:
                sv = set_el.find(f"{{{_NS_P}}}to/{{{_NS_P}}}strVal")
                self.assertIsNotNone(sv)
                self.assertEqual(sv.get("val"), "visible")
            self.assertNotIn('val="vis"', xml_str)

            # 2) Codex #4: <p:bldP> must NEVER reference <p:pic> shape IDs
            pic_ids = {
                c.get("id")
                for c in sld_el.findall(f".//{{{_NS_P}}}pic/{{{_NS_P}}}nvPicPr/{{{_NS_P}}}cNvPr")
                if c.get("id")
            }
            self.assertEqual(len(pic_ids), 1)
            bld_spids = {
                b.get("spid")
                for b in sld_el.findall(f".//{{{_NS_P}}}bldLst/{{{_NS_P}}}bldP")
            }
            self.assertTrue(bld_spids.isdisjoint(pic_ids), msg=f"bldP targeted pic: {bld_spids & pic_ids}")
            # The picture IS animated via <p:spTgt>, just not listed in <p:bldP>
            timing_spids = {
                el.get("spid")
                for el in sld_el.findall(f".//{{{_NS_P}}}timing//{{{_NS_P}}}spTgt")
            }
            self.assertTrue(pic_ids.issubset(timing_spids))

            # 3) Auto group under mainSeq uses delay="indefinite" + evt="onBegin" tn="2"
            main_seq = sld_el.find(f".//{{{_NS_P}}}cTn[@nodeType='mainSeq']")
            self.assertIsNotNone(main_seq)
            direct_pars = main_seq.findall(f"{{{_NS_P}}}childTnLst/{{{_NS_P}}}par")
            self.assertEqual(len(direct_pars), 2)
            auto_st = direct_pars[0].find(f"{{{_NS_P}}}cTn/{{{_NS_P}}}stCondLst")
            conds = auto_st.findall(f"{{{_NS_P}}}cond")
            self.assertEqual(len(conds), 2)
            self.assertEqual(conds[0].get("delay"), "indefinite")
            self.assertEqual(conds[1].get("evt"), "onBegin")
            self.assertEqual(conds[1].find(f"{{{_NS_P}}}tn").get("val"), "2")

            # 4) Click group stagger capped <= 180ms
            click_inner = direct_pars[1].find(f"{{{_NS_P}}}cTn/{{{_NS_P}}}childTnLst/{{{_NS_P}}}par/{{{_NS_P}}}cTn/{{{_NS_P}}}childTnLst")
            click_delays = [
                int(item_par.find(f"{{{_NS_P}}}cTn/{{{_NS_P}}}stCondLst/{{{_NS_P}}}cond").get("delay"))
                for item_par in click_inner.findall(f"{{{_NS_P}}}par")
            ]
            self.assertEqual(len(click_delays), 10)
            self.assertEqual(max(click_delays), 180)

    def test_only_animated_picture_omits_bld_lst(self) -> None:
        buf = io.BytesIO()
        Image.new("RGB", (120, 80), (58, 131, 239)).save(buf, format="PNG")
        img_data_uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        html_doc = f"""<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body {{ width: 1920px; height: 1080px; margin: 0; background: #fff; }}
  .slide {{ position: relative; width: 1920px; height: 1080px; }}
</style></head>
<body data-motion="refined">
  <section class="slide is-active" data-slide="1" data-motion="refined">
    <p style="position:absolute;left:80px;top:80px;font-size:32px;">Static Title</p>
    <img data-anim="fade" data-anim-order="1" src="{img_data_uri}" style="position:absolute;left:100px;top:200px;width:200px;height:140px;" />
  </section>
</body></html>"""
        with tempfile.TemporaryDirectory() as td:
            html_path = Path(td) / "pic_only.html"
            out_pptx = Path(td) / "pic_only.pptx"
            html_path.write_text(html_doc, encoding="utf-8")
            res = h2p.compile_html_to_pptx(html_path, out_pptx, do_audit=True)
            self.assertTrue(res["ok"], msg=res)
            prs = Presentation(str(out_pptx))
            sld_el = prs.slides[0]._element
            self.assertIsNone(sld_el.find(f".//{{{_NS_P}}}bldLst"))

    def test_audit_pptx_timing_xml_catches_all_defects_and_allows_valid_additive_base(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            # 1) Bad PPTX with: missing <p:to>, invalid <p:tn val="999"/>, indefinite auto par without evt,
            #    additive="sum" on #ppt_y, and <p:bldP> targeting a <p:pic>
            bad_pptx = Path(td) / "bad_timing.pptx"
            img_path = Path(td) / "dot.png"
            Image.new("RGB", (32, 32), (10, 20, 30)).save(img_path)

            prs = Presentation()
            prs.slide_width = h2p.SLIDE_W_EMU
            prs.slide_height = h2p.SLIDE_H_EMU
            slide = prs.slides.add_slide(prs.slide_layouts[6])
            tb = slide.shapes.add_textbox(100000, 100000, 3000000, 1000000)
            tb.text_frame.text = "Animated text"
            pic = slide.shapes.add_picture(str(img_path), 100000, 1500000, width=500000, height=500000)
            tb_id = tb.shape_id
            pic_id = pic.shape_id

            bad_timing_xml = f"""<p:timing xmlns:p="{_NS_P}">
              <p:tnLst><p:par>
                <p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">
                  <p:childTnLst>
                    <p:seq concurrent="1" nextAc="seek">
                      <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                        <p:childTnLst>
                          <p:par>
                            <p:cTn id="3" fill="hold">
                              <p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
                              <p:childTnLst>
                                <p:par>
                                  <p:cTn id="4" fill="hold" nodeType="withEffect">
                                    <p:stCondLst><p:cond evt="onBegin" delay="0"><p:tn val="999"/></p:cond></p:stCondLst>
                                    <p:childTnLst>
                                      <p:set>
                                        <p:cBhvr>
                                          <p:cTn id="5" dur="1" fill="hold"/>
                                          <p:tgtEl><p:spTgt spid="{tb_id}"/></p:tgtEl>
                                          <p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>
                                        </p:cBhvr>
                                      </p:set>
                                      <p:anim calcmode="lin" valueType="num">
                                        <p:cBhvr additive="sum">
                                          <p:cTn id="6" dur="400" fill="hold"/>
                                          <p:tgtEl><p:spTgt spid="{tb_id}"/></p:tgtEl>
                                          <p:attrNameLst><p:attrName>ppt_y</p:attrName></p:attrNameLst>
                                        </p:cBhvr>
                                        <p:tavLst>
                                          <p:tav tm="0"><p:val><p:strVal val="#ppt_y+0.024"/></p:val></p:tav>
                                          <p:tav tm="100000"><p:val><p:strVal val="#ppt_y"/></p:val></p:tav>
                                        </p:tavLst>
                                      </p:anim>
                                    </p:childTnLst>
                                  </p:cTn>
                                </p:par>
                              </p:childTnLst>
                            </p:cTn>
                          </p:par>
                        </p:childTnLst>
                      </p:cTn>
                    </p:seq>
                  </p:childTnLst>
                </p:cTn>
              </p:par></p:tnLst>
              <p:bldLst><p:bldP spid="{pic_id}" grpId="0"/></p:bldLst>
            </p:timing>"""
            slide._element.append(parse_xml(bad_timing_xml))
            prs.save(str(bad_pptx))

            issues = h2p.audit_pptx_timing_xml(bad_pptx)
            joined = "\n".join(issues)
            self.assertIn("missing <p:to><p:strVal>", joined)
            self.assertIn("nonexistent cTn id", joined)
            self.assertIn("without a valid sibling event", joined)
            self.assertIn('additive="sum"', joined)
            self.assertIn("non-text-bearing <p:pic>", joined)

            # 2) Valid PowerPoint Fly-In XML with additive="base" must NOT trigger false positive
            valid_pptx = Path(td) / "valid_base.pptx"
            prs2 = Presentation()
            prs2.slide_width = h2p.SLIDE_W_EMU
            prs2.slide_height = h2p.SLIDE_H_EMU
            s2 = prs2.slides.add_slide(prs2.slide_layouts[6])
            tb2 = s2.shapes.add_textbox(100000, 100000, 3000000, 1000000)
            tb2.text_frame.text = "PowerPoint native fly-in"
            ok_timing_xml = f"""<p:timing xmlns:p="{_NS_P}">
              <p:tnLst><p:par>
                <p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">
                  <p:childTnLst>
                    <p:seq concurrent="1" nextAc="seek">
                      <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                        <p:childTnLst>
                          <p:par>
                            <p:cTn id="3" fill="hold">
                              <p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst>
                              <p:childTnLst>
                                <p:par>
                                  <p:cTn id="4" fill="hold" nodeType="withEffect">
                                    <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                                    <p:childTnLst>
                                      <p:set>
                                        <p:cBhvr>
                                          <p:cTn id="5" dur="1" fill="hold"/>
                                          <p:tgtEl><p:spTgt spid="{tb2.shape_id}"/></p:tgtEl>
                                          <p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>
                                        </p:cBhvr>
                                        <p:to><p:strVal val="visible"/></p:to>
                                      </p:set>
                                      <p:anim calcmode="lin" valueType="num">
                                        <p:cBhvr additive="base">
                                          <p:cTn id="6" dur="400" fill="hold"/>
                                          <p:tgtEl><p:spTgt spid="{tb2.shape_id}"/></p:tgtEl>
                                          <p:attrNameLst><p:attrName>ppt_y</p:attrName></p:attrNameLst>
                                        </p:cBhvr>
                                        <p:tavLst>
                                          <p:tav tm="0"><p:val><p:strVal val="#ppt_y+0.024"/></p:val></p:tav>
                                          <p:tav tm="100000"><p:val><p:strVal val="#ppt_y"/></p:val></p:tav>
                                        </p:tavLst>
                                      </p:anim>
                                    </p:childTnLst>
                                  </p:cTn>
                                </p:par>
                              </p:childTnLst>
                            </p:cTn>
                          </p:par>
                        </p:childTnLst>
                      </p:cTn>
                    </p:seq>
                  </p:childTnLst>
                </p:cTn>
              </p:par></p:tnLst>
              <p:bldLst><p:bldP spid="{tb2.shape_id}" grpId="0"/></p:bldLst>
            </p:timing>"""
            s2._element.append(parse_xml(ok_timing_xml))
            prs2.save(str(valid_pptx))
            self.assertEqual(h2p.audit_pptx_timing_xml(valid_pptx), [])

            # 3) Codex #7: verify_deck.audit_pptx surfaces errors (ok=False) instead of swallowing or passing ok=True
            with patch.object(vd, "_load_sibling_module", return_value=None):
                rep_unavail = vd.audit_pptx(valid_pptx)
            self.assertFalse(rep_unavail["ok"])
            self.assertTrue(any("pptx-timing-audit-unavailable" in i for i in rep_unavail["issues"]))

            # Also verify dangling <p:tn> inside <p:endCondLst> is caught
            prs3 = Presentation(str(valid_pptx))
            end_el = parse_xml(
                f'<p:endCondLst xmlns:p="{h2p._NS_P}"><p:cond evt="onEnd"><p:tn val="999"/></p:cond></p:endCondLst>'
            )
            prs3.slides[0]._element.find(f".//{{{h2p._NS_P}}}cTn[@nodeType='tmRoot']").insert(0, end_el)
            dangling_end_pptx = Path(td) / "dangling_end.pptx"
            prs3.save(str(dangling_end_pptx))
            end_issues = h2p.audit_pptx_timing_xml(dangling_end_pptx)
            self.assertTrue(any("999" in i for i in end_issues), msg=end_issues)

            boom_mod = SimpleNamespace(audit_pptx_timing_xml=lambda _p: (_ for _ in ()).throw(RuntimeError("boom")))
            with patch.object(vd, "_load_sibling_module", return_value=boom_mod):
                rep_err = vd.audit_pptx(valid_pptx)
            self.assertFalse(rep_err["ok"])
            self.assertTrue(any("pptx-timing-audit-error" in i for i in rep_err["issues"]))

    def test_map_fonts_preserves_explicit_cjk_latin_heavy_and_linux_auto_default(self) -> None:
        # Codex #9: explicit CJK (including Noto Sans CJK JP / non-allowlist CJK families) preserved as ea_typeface
        self.assertEqual(h2p.map_fonts("Arial, SimSun, serif", 400, font_profile="macos"), ("Arial", "SimSun", False))
        self.assertEqual(h2p.map_fonts("Arial, 'Noto Sans CJK JP', sans-serif", 400, font_profile="windows"), ("Arial", "Noto Sans CJK JP", False))
        self.assertEqual(h2p.map_fonts("Segoe UI, SimHei, sans-serif", 700, font_profile="windows"), ("Segoe UI", "SimHei", True))
        self.assertEqual(h2p.map_fonts("'Inter', 'KaiTi', sans-serif", 400, font_profile="windows"), ("Segoe UI", "KaiTi", False))

        # Codex #9: explicit standard Latin sans with >=800 preserves explicit font with bold=True (not clobbered to Arial Black)
        self.assertEqual(h2p.map_fonts("Verdana, sans-serif", 800, font_profile="macos"), ("Verdana", "Microsoft YaHei", True))
        self.assertEqual(h2p.map_fonts("Arial, sans-serif", 900, font_profile="windows"), ("Arial", "Microsoft YaHei", True))
        self.assertEqual(h2p.map_fonts("Helvetica Neue, sans-serif", 800, font_profile="macos"), ("Helvetica Neue", "Microsoft YaHei", True))

        # Generic/custom heavy sans >=800 still maps to Arial Black
        for prof in ("auto", "windows", "macos", "cross-platform"):
            self.assertEqual(h2p.map_fonts("'Plus Jakarta Sans', sans-serif", 900, font_profile=prof), ("Arial Black", "Microsoft YaHei", True))
            self.assertEqual(h2p.map_fonts("sans-serif", 800, font_profile=prof), ("Arial Black", "Microsoft YaHei", True))

        # Codex #9: Linux font_profile="auto" defaults to cross-platform (Arial + Microsoft YaHei)
        with patch.object(sys, "platform", "linux"), patch.object(os, "name", "posix"):
            self.assertEqual(h2p.map_fonts("'Inter', sans-serif", 400, font_profile="auto"), ("Arial", "Microsoft YaHei", False))
            self.assertEqual(h2p.map_fonts("'JetBrains Mono', monospace", 400, font_profile="auto"), ("Courier New", "Microsoft YaHei", False))
            self.assertEqual(h2p.map_fonts("'Fraunces', serif", 500, font_profile="auto"), ("Georgia", "SimSun", False))

        with patch.object(sys, "platform", "win32"):
            self.assertEqual(h2p.map_fonts("'Inter', sans-serif", 500, font_profile="auto"), ("Segoe UI", "Microsoft YaHei", False))
            self.assertEqual(h2p.map_fonts("'JetBrains Mono', monospace", 400, font_profile="auto"), ("Consolas", "Microsoft YaHei", False))


class TestIssue4InlineWhitespaceAndReflowParagraphs(unittest.TestCase):
    """Issue #4 + Codex #1, #2, #5, #6, #10: Whitespace seams, reflow geometry, hard-break gaps, scaled/RTL, validator."""

    def test_issue4_repro_and_codex_seam_edge_cases_in_real_chromium(self) -> None:
        long_url = "https://example.org/reports/2026/public-trust-methodology-appendix-v2.pdf"
        hyphen_sentence = "Concerns reach an authorised decision-maker each quarter."
        cjk_para = "这是一段需要在窄容器内自然折行并在导出的演示文稿中保持连续段落的中文说明文字。"

        html_doc = f"""<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: #FFFFFF; font-family: Arial, sans-serif; color: #111827; }}
  .slide {{ position: relative; width: 1920px; height: 1080px; background: #FFFFFF; }}
  .url-box {{ position: absolute; left: 80px; top: 60px; width: 320px; font-size: 24px; line-height: 1.4; word-break: break-all; }}
  .hyphen-box {{ position: absolute; left: 80px; top: 220px; width: 340px; font-size: 24px; line-height: 1.4; }}
  .inline-space-box {{ position: absolute; left: 80px; top: 360px; width: 920px; font-size: 24px; line-height: 1.4; }}
  .inline-wrap-box {{ position: absolute; left: 80px; top: 430px; width: 320px; font-size: 24px; line-height: 1.4; }}
  .br-box {{ position: absolute; left: 80px; top: 580px; width: 600px; font-size: 24px; line-height: 1.4; }}
  .nbsp-box {{ position: absolute; left: 80px; top: 680px; width: 600px; font-size: 24px; line-height: 1.4; }}
  .prewrap-parent {{ position: absolute; left: 80px; top: 760px; width: 500px; font-size: 24px; line-height: 1.4; white-space: pre-wrap; }}
  .prewrap-parent span {{ white-space: normal; }}
  .hidden-seam-box {{ position: absolute; left: 80px; top: 880px; width: 220px; font-size: 24px; line-height: 1.4; word-break: break-all; }}
  .cjk-box {{ position: absolute; left: 1080px; top: 60px; width: 240px; font-size: 24px; line-height: 1.5; }}
  .scaled-wrap {{ position: absolute; left: 1080px; top: 320px; width: 200px; transform: scale(1.5); transform-origin: left top; font-size: 20px; line-height: 1.4; }}
  .rtl-box {{ position: absolute; left: 1080px; top: 560px; width: 420px; direction: rtl; text-align: start; font-size: 24px; line-height: 1.4; }}
  .kpi-badge {{ position: absolute; left: 1080px; top: 720px; font-size: 48px; font-weight: 700; white-space: nowrap; }}
</style>
</head>
<body>
  <section class="slide is-active" data-slide="1">
    <p class="url-box">{long_url}</p>
    <p class="hyphen-box">{hyphen_sentence}</p>
    <p class="inline-space-box">rose among those identifying <b>less strongly</b> <span>(Kershaw et al., 2021)</span>.</p>
    <p class="inline-wrap-box">Wrapped note with <b>bold phrase</b> <span>(Ref 2026)</span> across lines.</p>
    <p class="br-box">First hard line<br>Second hard line</p>
    <p class="nbsp-box"><b>Alpha</b>&nbsp;&nbsp;<span>Beta</span></p>
    <div class="prewrap-parent"><span>PreParentOne</span>
<span>PreParentTwo</span></div>
    <p class="hidden-seam-box"><span>https://example.org/</span><br style="display:none"><span style="display:none">   </span><span>hidden-seam-path-value-2026</span></p>
    <p class="cjk-box">{cjk_para}</p>
    <div class="scaled-wrap">Scaled container wraps across multiple lines cleanly.</div>
    <p class="rtl-box">مرحبا بالعالم في اختبار العرض التقديمي الكامل</p>
    <div class="kpi-badge">99.4%</div>
  </section>
</body>
</html>"""

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            html_path = root / "repro.html"
            reflow_pptx = root / "reflow.pptx"
            exact_pptx = root / "exact.pptx"
            html_path.write_text(html_doc, encoding="utf-8")

            # Also inspect extracted manifest for scaled blockWidth & RTL metadata (Codex #6)
            manifest = h2p.extract_manifest_from_html(html_path)
            h2p.validate_slide_manifest(manifest)
            s1_texts = [it for it in manifest["slides"][0]["items"] if it.get("kind") == "text"]
            scaled_item = next(
                it for it in s1_texts if "Scaled container" in "".join(r["text"] for ln in it["lines"] for r in ln["runs"])
            )
            # 200px * 1.5 visual scale = 300px rendered content width!
            self.assertGreater(scaled_item["blockWidth"], 285.0)
            self.assertLess(scaled_item["blockWidth"], 315.0)

            rtl_item = next(
                it for it in s1_texts if "مرحبا" in "".join(r["text"] for ln in it["lines"] for r in ln["runs"])
            )
            self.assertEqual(rtl_item["direction"], "rtl")
            self.assertEqual(rtl_item["align"], "right")

            # Compile in default reflow mode
            res_reflow = h2p.compile_html_to_pptx(html_path, reflow_pptx, do_audit=True)
            self.assertTrue(res_reflow["ok"], msg=res_reflow)

            prs = Presentation(str(reflow_pptx))
            tb_shapes = [sh for sh in prs.slides[0].shapes if sh.has_text_frame]

            def _find_tb(substr: str):
                for sh in tb_shapes:
                    if substr in sh.text_frame.text:
                        return sh
                self.fail(f"Textbox containing {substr!r} not found in {[s.text_frame.text for s in tb_shapes]}")

            # Issue #4 core cases
            url_tb = _find_tb("https://example.org/reports/")
            self.assertEqual(len(url_tb.text_frame.paragraphs), 1)
            self.assertEqual(url_tb.text_frame.paragraphs[0].text, long_url)
            self.assertTrue(url_tb.text_frame.word_wrap)

            hyphen_tb = _find_tb("Concerns reach")
            self.assertEqual(len(hyphen_tb.text_frame.paragraphs), 1)
            self.assertEqual(hyphen_tb.text_frame.paragraphs[0].text, hyphen_sentence)
            self.assertTrue(hyphen_tb.text_frame.word_wrap)

            inline_tb = _find_tb("rose among those identifying")
            self.assertEqual(len(inline_tb.text_frame.paragraphs), 1)
            self.assertEqual(
                inline_tb.text_frame.paragraphs[0].text,
                "rose among those identifying less strongly (Kershaw et al., 2021).",
            )

            wrap_inline_tb = _find_tb("Wrapped note with")
            self.assertEqual(len(wrap_inline_tb.text_frame.paragraphs), 1)
            self.assertEqual(
                wrap_inline_tb.text_frame.paragraphs[0].text,
                "Wrapped note with bold phrase (Ref 2026) across lines.",
            )

            br_tb = _find_tb("First hard line")
            self.assertEqual(len(br_tb.text_frame.paragraphs), 2)

            # Codex #2a: &nbsp;&nbsp; preserved verbatim as \u00A0\u00A0
            nbsp_tb = _find_tb("Alpha")
            self.assertEqual(nbsp_tb.text_frame.paragraphs[0].text, "Alpha\u00A0\u00A0Beta")

            # Codex #2b: parent pre-wrap newline between white-space:normal spans -> 2 paragraphs
            prewrap_tb = _find_tb("PreParentOne")
            self.assertEqual(len(prewrap_tb.text_frame.paragraphs), 2)
            self.assertEqual(prewrap_tb.text_frame.paragraphs[0].text, "PreParentOne")
            self.assertEqual(prewrap_tb.text_frame.paragraphs[1].text, "PreParentTwo")

            # Codex #2c: hidden <br> and hidden whitespace do NOT split paragraph or inject space
            hidden_seam_tb = _find_tb("hidden-seam-path")
            self.assertEqual(len(hidden_seam_tb.text_frame.paragraphs), 1)
            self.assertEqual(
                hidden_seam_tb.text_frame.paragraphs[0].text,
                "https://example.org/hidden-seam-path-value-2026",
            )

            # Codex #6: RTL paragraph sets alignment=RIGHT and a:pPr rtl="1"
            rtl_tb = _find_tb("مرحبا")
            p0 = rtl_tb.text_frame.paragraphs[0]
            self.assertEqual(p0.alignment, PP_ALIGN.RIGHT)
            p_pr = p0._p.find(qn("a:pPr"))
            self.assertIsNotNone(p_pr)
            self.assertEqual(p_pr.get("rtl"), "1")

            # CJK soft wrap & single-line KPI
            cjk_tb = _find_tb("这是一段需要在窄容器")
            self.assertEqual(len(cjk_tb.text_frame.paragraphs), 1)
            self.assertEqual(cjk_tb.text_frame.paragraphs[0].text, cjk_para)
            self.assertTrue(cjk_tb.text_frame.word_wrap)

            kpi_tb = _find_tb("99.4%")
            self.assertFalse(kpi_tb.text_frame.word_wrap)

            # Exact mode preserves per-line paragraphs
            res_exact = h2p.compile_html_to_pptx(html_path, exact_pptx, do_audit=True, wrap_mode="exact")
            self.assertTrue(res_exact["ok"], msg=res_exact)
            prs_exact = Presentation(str(exact_pptx))
            url_exact = next(
                sh for sh in prs_exact.slides[0].shapes if sh.has_text_frame and "https://example.org/reports/" in sh.text_frame.text
            )
            self.assertGreater(len(url_exact.text_frame.paragraphs), 1)
            self.assertFalse(url_exact.text_frame.word_wrap)

    def test_codex_reflow_mixed_nowrap_offslide_clamp_and_hardbreak_gap(self) -> None:
        prs = Presentation()
        prs.slide_width = h2p.SLIDE_W_EMU
        prs.slide_height = h2p.SLIDE_H_EMU
        slide = prs.slides.add_slide(prs.slide_layouts[6])

        def _run(txt: str, fs: float = 24.0) -> dict:
            return {
                "text": txt,
                "fontFamily": "Arial, sans-serif",
                "fontSize": fs,
                "fontWeight": 400,
                "fontStyle": "normal",
                "color": "rgb(15, 23, 42)",
                "opacity": 1.0,
                "letterSpacingPx": 0.0,
            }

        # 1) Codex #1a: Mixed 128px block with soft-wrapped paragraph + small 10px overflowing nowrap line (138px) -> falls back to exact mode
        mixed_tb = {
            "align": "left",
            "blockWidth": 128.0,
            "lines": [
                {"x": 100.0, "y": 100.0, "w": 72.0, "h": 28.0, "runs": [_run("AAAAAA")]},
                {"x": 100.0, "y": 134.0, "w": 64.0, "h": 28.0, "joinFromPrev": "space", "runs": [_run("BBBBBB")]},
                {"x": 100.0, "y": 168.0, "w": 138.0, "h": 28.0, "joinFromPrev": "hard", "runs": [_run("NowrapLine138px")]},
            ],
        }
        mixed_box = h2p.add_native_textbox(slide, mixed_tb, canvas_w=1920.0, wrap_mode="reflow")
        self.assertFalse(mixed_box.text_frame.word_wrap)
        self.assertEqual(len(mixed_box.text_frame.paragraphs), 3)

        # 2) Codex #1b: Off-slide centered text (including asymmetric line centers) preserves exact center_x
        offslide_tb = {
            "align": "center",
            "blockWidth": 164.0,
            "lines": [
                {"x": -85.0, "y": 300.0, "w": 140.0, "h": 28.0, "runs": [_run("Offslide line one")]},
                {"x": -10.0, "y": 334.0, "w": 205.0, "h": 28.0, "joinFromPrev": "space", "runs": [_run("Offslide two")]},
            ],
        }
        off_box = h2p.add_native_textbox(slide, offslide_tb, canvas_w=1920.0, wrap_mode="reflow")
        expected_center = ((-85.0 + 55.0) * 0.5 + (-10.0 + 195.0) * 0.5) * 0.5
        center_px = (off_box.left + off_box.width / 2.0) / h2p.EMU_PER_PX
        self.assertAlmostEqual(center_px, expected_center, delta=0.5)

        # 3) Codex #5: Merged paragraph followed by hard break with 75px gap AND short 30px vs 23px hard break emit space_before
        gap_tb = {
            "align": "left",
            "blockWidth": 400.0,
            "lines": [
                {"x": 100.0, "y": 500.0, "w": 380.0, "h": 28.0, "runs": [_run("Paragraph one line A")]},
                {"x": 100.0, "y": 532.0, "w": 320.0, "h": 28.0, "joinFromPrev": "space", "runs": [_run("Paragraph one line B")]},
                {"x": 100.0, "y": 607.0, "w": 340.0, "h": 28.0, "joinFromPrev": "hard", "runs": [_run("Paragraph two after 75px gap")]},
            ],
        }
        gap_box = h2p.add_native_textbox(slide, gap_tb, canvas_w=1920.0, wrap_mode="reflow")
        self.assertEqual(len(gap_box.text_frame.paragraphs), 2)
        p0, p1 = gap_box.text_frame.paragraphs[0], gap_box.text_frame.paragraphs[1]
        self.assertAlmostEqual(p0.line_spacing.pt, 16.0, delta=0.1)
        self.assertAlmostEqual(p1.space_before.pt, 21.5, delta=0.2)

        short_gap_tb = {
            "align": "left",
            "lines": [
                {"x": 100.0, "y": 30.0, "w": 80.0, "h": 21.0, "runs": [_run("Line A", fs=20.0)]},
                {"x": 100.0, "y": 60.0, "w": 80.0, "h": 21.0, "joinFromPrev": "hard", "runs": [_run("Line B", fs=20.0)]},
            ],
        }
        sg_box = h2p.add_native_textbox(slide, short_gap_tb, canvas_w=1920.0, wrap_mode="reflow")
        sg_p0, sg_p1 = sg_box.text_frame.paragraphs[0], sg_box.text_frame.paragraphs[1]
        self.assertAlmostEqual(sg_p0.line_spacing.pt, 11.5, delta=0.1)
        self.assertAlmostEqual(sg_p1.space_before.pt, 3.5, delta=0.1)

        # 3b) Exact mode and mixed-width nowrap fallback preserve compact 18px line spacing (9.0pt) between soft-wrapped lines
        compact_exact_tb = {
            "align": "left",
            "blockWidth": 128.0,
            "lines": [
                {"x": 100.0, "y": 40.0, "w": 75.0, "h": 21.0, "runs": [_run("First", fs=20.0)]},
                {"x": 100.0, "y": 58.0, "w": 75.0, "h": 21.0, "joinFromPrev": "space", "runs": [_run("Second", fs=20.0)]},
                {"x": 100.0, "y": 76.0, "w": 140.0, "h": 21.0, "joinFromPrev": "space", "runs": [_run("ThirdNowrap", fs=20.0)]},
            ],
        }
        for mode in ("exact", "reflow"):
            ce_box = h2p.add_native_textbox(slide, compact_exact_tb, canvas_w=1920.0, wrap_mode=mode)
            self.assertEqual([round(p.line_spacing.pt, 2) for p in ce_box.text_frame.paragraphs], [9.0, 9.0, 9.0])
            self.assertEqual([round(p.space_before.pt, 2) for p in ce_box.text_frame.paragraphs], [0.0, 0.0, 0.0])

        # 4) Codex #6 & #10: Browserless RTL align='start' maps to RIGHT + rtl='1'; huge int blockWidth 10**400 ignored safely
        from pptx.enum.text import PP_ALIGN

        rtl_tb = {
            "align": "start",
            "direction": "rtl",
            "blockWidth": 10**400,
            "lines": [
                {"x": 100.0, "y": 750.0, "w": 200.0, "h": 28.0, "runs": [_run("Alpha")]},
                {"x": 100.0, "y": 784.0, "w": 200.0, "h": 28.0, "joinFromPrev": "bogus_mode", "runs": [_run("Beta")]},
            ],
        }
        rtl_box = h2p.add_native_textbox(slide, rtl_tb, canvas_w=1920.0, wrap_mode="reflow")
        self.assertEqual(len(rtl_box.text_frame.paragraphs), 2)
        self.assertEqual(rtl_box.text_frame.paragraphs[0].alignment, PP_ALIGN.RIGHT)
        self.assertEqual([p.text for p in rtl_box.text_frame.paragraphs], ["Alpha", "Beta"])

    def test_validate_slide_manifest_validates_blockwidth_direction_and_joinfromprev(self) -> None:
        def _base_manifest(**text_overrides):
            line_extra = text_overrides.pop("line_extra", {})
            item = {
                "kind": "text",
                "align": "left",
                "lines": [
                    {"x": 10, "y": 10, "w": 200, "h": 30, "runs": [{"text": "A"}]},
                    {"x": 10, "y": 44, "w": 200, "h": 30, "runs": [{"text": "B"}], **line_extra},
                ],
            }
            item.update(text_overrides)
            return {
                "manifest_version": 1,
                "canvas": {"width": 1920, "height": 1080},
                "slides": [{"slideIdx": 1, "items": [item]}],
            }

        # Valid optional fields pass
        h2p.validate_slide_manifest(_base_manifest(blockWidth=320, direction="rtl", line_extra={"joinFromPrev": "space"}))

        # Invalid blockWidth (bool, <=0, str, huge int 10**400) fails cleanly with ValueError (never OverflowError)
        for bad_bw in (True, 0, -10, "320", 10**400):
            with self.assertRaises(ValueError):
                h2p.validate_slide_manifest(_base_manifest(blockWidth=bad_bw))

        # Invalid direction fails
        with self.assertRaises(ValueError):
            h2p.validate_slide_manifest(_base_manifest(direction="ttb"))

        # Invalid joinFromPrev fails
        with self.assertRaises(ValueError):
            h2p.validate_slide_manifest(_base_manifest(line_extra={"joinFromPrev": "merge"}))


class TestIssue5Utf8Stdio(unittest.TestCase):
    """Issue #5: Piped non-ASCII UTF-8 JSON output and safe configure_utf8_stdio()."""

    def test_configure_utf8_stdio_reconfigures_non_tty_and_ignores_stringio(self) -> None:
        reconfig_calls: list[dict] = []

        class _FakePipeStream:
            def isatty(self) -> bool:
                return False

            def reconfigure(self, **kw) -> None:
                reconfig_calls.append(kw)

        fake_out = _FakePipeStream()
        fake_err = io.StringIO()
        with patch.object(sys, "stdout", fake_out), patch.object(sys, "stderr", fake_err):
            ru.configure_utf8_stdio()

        self.assertEqual(reconfig_calls, [{"encoding": "utf-8", "errors": "replace"}])

    def test_asset_sheet_cli_emits_valid_utf8_chinese_json_when_piped(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            items_path = Path(td) / "items.json"
            items_path.write_text(
                json.dumps(
                    [
                        {"name": "rocket", "description": "亮钴蓝火箭图标（中文测试）"},
                        {"name": "chart", "description": "极简折线图卡片"},
                    ],
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            proc = subprocess.run(
                [sys.executable, str(SCRIPTS_DIR / "asset_sheet.py"), "prompt", "--items", str(items_path)],
                capture_output=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr.decode("utf-8", errors="replace"))
            decoded = proc.stdout.decode("utf-8")
            payload = json.loads(decoded)
            self.assertIn("亮钴蓝火箭图标（中文测试）", payload["prompt"])


if __name__ == "__main__":
    unittest.main()
