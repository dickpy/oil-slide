"""Personal brand presets and portable, per-deck copies."""
import base64
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import uuid
import zipfile
from io import BytesIO
from xml.etree import ElementTree as ET


def library():
    config = os.environ.get("XDG_CONFIG_HOME") or (os.environ.get("APPDATA") if os.name == "nt" else None)
    return (Path(config) if config else Path.home() / ".config") / "oil-slide/brands"


def list_brands():
    return sorted([json.loads(f.read_text(encoding="utf-8")) for f in library().glob("[0-9a-f]*/brand.json")],
                  key=lambda item: item["name"].casefold())


def materialize_asset(asset, workspace, dest, limit):
    if asset.get("path"):
        source = (workspace / asset["path"]).resolve()
        if not source.is_relative_to(workspace) or not source.is_file() or source.stat().st_size > limit:
            raise ValueError("Invalid workspace asset or file too large")
        shutil.copyfile(source, dest)
    else:
        data = base64.b64decode(asset["data"], validate=True)
        if len(data) > limit:
            raise ValueError("Brand asset is too large")
        dest.write_bytes(data)


def png_image(source, target):
    from PIL import Image
    with Image.open(source) as image:
        if image.format not in {"PNG", "JPEG", "WEBP"} or image.width * image.height > 32_000_000:
            raise ValueError("Expected a PNG, JPEG or WebP image under 32 megapixels")
        image.thumbnail((2048, 2048))
        image.convert("RGBA").save(target, "PNG")


def save_brand(data, workspace):
    preset = {k: str(data.get(k, "")).strip() for k in ("name", "colors", "font", "footer")}
    if not preset["name"] or any(len(v) > 500 for v in preset.values()):
        raise ValueError("Supply a brand name and brief style fields")
    preset.update(id=uuid.uuid4().hex, images=[])
    root = library()
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root, prefix=".brand-") as tmp:
        folder = Path(tmp) / "preset"
        folder.mkdir()
        if data.get("logo"):
            src = Path(tmp) / "logo"
            materialize_asset(data["logo"], workspace, src, 6 << 20)
            png_image(src, folder / "logo.png")
            preset["images"].append("logo.png")
        if data.get("template"):
            pptx = folder / "reference.pptx"
            materialize_asset(data["template"], workspace, pptx, 80 << 20)
            if not zipfile.is_zipfile(pptx):
                raise ValueError("Expected a PowerPoint .pptx file")
            with zipfile.ZipFile(pptx) as archive:
                if "ppt/presentation.xml" not in archive.namelist():
                    raise ValueError("Expected a PowerPoint .pptx file")
                for suffix in ("jpeg", "png", "jpg"):
                    name = "docProps/thumbnail." + suffix
                    if name in archive.namelist() and archive.getinfo(name).file_size <= 6 << 20:
                        png_image(BytesIO(archive.read(name)), folder / "reference.png")
                        preset["images"].append("reference.png")
                        break
                theme = "ppt/theme/theme1.xml"
                if theme in archive.namelist() and archive.getinfo(theme).file_size < 1 << 20:
                    xml = ET.fromstring(archive.read(theme))
                    colors = [v.get("val", "") for n in range(1, 7)
                              for v in xml.findall(f".//{{*}}clrScheme/{{*}}accent{n}/{{*}}srgbClr")]
                    font = xml.find(".//{*}majorFont/{*}latin")
                    preset["templateStyle"] = "Theme accents: " + ", ".join(colors) + ". Heading font: " + (font.get("typeface", "") if font is not None else "")
            preset["template"] = True
        (folder / "brand.json").write_text(json.dumps(preset, ensure_ascii=False), encoding="utf-8")
        folder.rename(root / preset["id"])
    return preset


def attach_brand(root, key):
    if not re.fullmatch("[a-f0-9]{32}", key):
        raise ValueError("Unknown brand preset")
    target = root / "assets" / "brand-presets" / key
    if not target.resolve().is_relative_to(root):
        raise ValueError("Brand folder escapes the deck")
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
            copied = Path(tmp) / "snapshot"
            shutil.copytree(library() / key, copied)
            copied.rename(target)
    return json.loads((target / "brand.json").read_text(encoding="utf-8"))


def brand_inputs(state):
    brand = state.get("brand") or {}
    if not brand:
        return "", []
    detail = {k: brand[k] for k in ("name", "colors", "font", "footer", "templateStyle") if brand.get(k)}
    refs = [f"assets/brand-presets/{brand['id']}/{name}" for name in brand["images"]]
    return ("\nBrand guidelines (use exact footer; preserve logo proportions): " +
            json.dumps(detail, ensure_ascii=False) + ". Brand asset references: " + ", ".join(brand["images"])), refs
