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


def read_preset(key):
    if not isinstance(key, str) or not re.fullmatch("[a-f0-9]{32}", key):
        raise ValueError("Unknown material kit")
    return json.loads((library() / key / "brand.json").read_text(encoding="utf-8"))


def for_display(preset):
    if "logo.png" not in preset["images"]:
        return preset
    from PIL import Image
    with Image.open(library() / preset["id"] / "logo.png") as logo:
        logo.thumbnail((128, 64))
        data = BytesIO()
        logo.save(data, "PNG")
    return dict(preset, logoPreview="data:image/png;base64," + base64.b64encode(data.getvalue()).decode())


def list_brands():
    presets = [read_preset(f.parent.name) for f in library().glob("[0-9a-f]*/brand.json")]
    replaced = {p.get("previousId") for p in presets}
    return sorted((for_display(p) for p in presets if p["id"] not in replaced), key=lambda p: p["name"].casefold())


DEFAULT_LOGO = {"corner": "top-right", "size": "medium", "scope": "all"}
SIZES = {"small": 0.10, "medium": 0.14, "large": 0.18}


def logo_settings(value):
    settings = {**DEFAULT_LOGO, **(value or {})}
    if (settings["corner"] not in {"top-left", "top-right", "bottom-left", "bottom-right"} or
            settings["size"] not in SIZES or settings["scope"] not in {"all", "cover", "body"}):
        raise ValueError("Invalid logo placement")
    return settings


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
        previous = read_preset(data["baseId"]) if data.get("baseId") else {}
        previous_dir = root / previous["id"] if previous else None
        if previous:
            preset["previousId"] = previous["id"]
        if previous_dir and "logo.png" in previous["images"] and "logo" not in data:
            shutil.copyfile(previous_dir / "logo.png", folder / "logo.png")
        if data.get("logo"):
            src = Path(tmp) / "logo"
            materialize_asset(data["logo"], workspace, src, 6 << 20)
            png_image(src, folder / "logo.png")
        if (folder / "logo.png").is_file():
            preset["images"].append("logo.png")
            preset["logoPlacement"] = logo_settings(data.get("logoPlacement", previous.get("logoPlacement")))
        materials = data.get("materials", previous.get("materials", []))
        if len(materials) > 4:
            raise ValueError("Choose up to four reference images")
        preset["materials"] = []
        existing = {m["file"] for m in previous.get("materials", [])}
        for index, item in enumerate(materials, 1):
            file = f"material-{index}.png"
            if item.get("asset"):
                src = Path(tmp) / "material"
                materialize_asset(item["asset"], workspace, src, 6 << 20)
                png_image(src, folder / file)
            elif item.get("file") in existing:
                shutil.copyfile(previous_dir / item["file"], folder / file)
            else:
                raise ValueError("Unknown reference image")
            preset["materials"].append({"file": file, "name": str(item["name"])[:120]})
            preset["images"].append(file)
        if previous.get("template") and "template" not in data:
            for file in ("reference.pptx", "reference.png"):
                if (previous_dir / file).is_file():
                    shutil.copyfile(previous_dir / file, folder / file)
            if (folder / "reference.png").is_file():
                preset["images"].append("reference.png")
            preset["template"] = True
            preset["templateStyle"] = previous.get("templateStyle", "")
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
    return for_display(preset)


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
    preset = json.loads((target / "brand.json").read_text(encoding="utf-8"))
    if "logo.png" in preset["images"]:
        preset.setdefault("logoPlacement", DEFAULT_LOGO)
    return preset


def brand_inputs(state, number):
    brand = state.get("brand") or {}
    if not brand:
        return "", []
    detail = {k: brand[k] for k in ("name", "colors", "font", "footer", "templateStyle") if brand.get(k)}
    names = list(brand["images"])
    hints = ""
    if brand.get("logoPlacement"):
        names.remove("logo.png")
        hints = " Do not draw a logo or company wordmark. The original logo is added locally."
        if applies(brand, number):
            placement = brand["logoPlacement"]
            hints += (f" Reserve the {placement['corner']} corner with quiet background, inset 3% on each axis, "
                      f"within {SIZES[placement['size']]:.0%} of slide width and {SIZES[placement['size']]/2:.0%} of height.")
    labels = {m["file"]: m["name"] for m in brand.get("materials", [])}
    detail["references"] = [labels.get(n, n) for n in names]
    refs = [f"assets/brand-presets/{brand['id']}/{name}" for name in names]
    return "\nBrand guidelines: " + json.dumps(detail, ensure_ascii=False) + hints, refs


def applies(brand, number):
    placement = (brand or {}).get("logoPlacement")
    if not placement:
        return False
    scope = placement["scope"]
    return scope == "all" or (scope == "cover" and number == 1) or (scope == "body" and number > 1)


def logo_box(placement, canvas, logo_size):
    width, height = canvas
    size = SIZES[placement["size"]]
    scale = min(width * size / logo_size[0], height * size / 2 / logo_size[1])
    w, h = [max(1, round(n * scale)) for n in logo_size]
    x, y = round(width * .03), round(height * .03)
    corner = placement["corner"]
    return (x if corner.endswith("left") else width - x - w,
            y if corner.startswith("top") else height - y - h, w, h)


PRESENTATION_LOGO = {"corner": "top-right", "size": "medium", "scope": "all"}


def presentation_inputs(state, number):
    """Return only the active configuration; historical kits still render."""
    settings = state.get("presentation")
    if settings is None:
        return brand_inputs(state, number)
    notes = []
    if settings["headerEnabled"]:
        notes.append("Render the full artwork with safe margins but without a fixed header; "
                     "Oil Slide will reserve the header above the artwork locally.")
    if settings["logoEnabled"]:
        notes.append("Do not draw a logo or company wordmark; the original logo will be added locally.")
        if not settings["headerEnabled"]:
            notes.append("Keep the top-right quiet, 3% in from the slide edges, "
                         "with a clear area 14% of slide width by 7% of slide height.")
    materials = [key for key in settings["materialIds"]
                 if not (settings["logoEnabled"] and key == settings["logoId"])]
    if materials:
        notes.append("Use the selected material references where appropriate. "
                     "Do not copy incidental text or invent facts from the references.")
    return ("\n" + " ".join(notes) if notes else "",
            [f"assets/presentation-inputs/{key}.png" for key in materials])
