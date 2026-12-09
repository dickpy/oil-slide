"""Image-only project material library. No brand templates or external storage."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from io import BytesIO

from slide_brand import library, materialize_asset, png_image

KEY = re.compile(r"[a-f0-9]{64}")
MAX_ITEMS = 24


def images_dir():
    return library().parent / "images"


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as fd:
        name = fd.name
        try:
            fd.write(data)
            fd.close()
            os.replace(name, path)
        finally:
            Path(name).unlink(missing_ok=True)


def describe(key, filename):
    from PIL import Image
    if not KEY.fullmatch(key) or not filename.is_file():
        raise ValueError("Unknown image")
    metadata = filename.with_suffix(".json")
    name = metadata.read_text(encoding="utf-8")[:120] if metadata.is_file() else key[:12] + ".png"
    with Image.open(filename) as image:
        image.thumbnail((160, 96))
        data = BytesIO()
        image.save(data, "PNG")
    return dict(id=key, name=name, preview="data:image/png;base64," + base64.b64encode(data.getvalue()).decode("ascii"))


def keep(source, name):
    root = images_dir()
    root.mkdir(parents=True, exist_ok=True)
    data = source.read_bytes()
    key = hashlib.sha256(data).hexdigest()
    dest = root / (key + ".png")
    if not dest.is_file():
        atomic(dest, data)
    metadata = dest.with_suffix(".json")
    if not metadata.is_file():
        atomic(metadata, (str(name).strip()[:120] or "Image").encode("utf-8"))
    return key, dest


def import_legacy():
    # Idempotent; preserves user files and makes existing product/reference
    # images individually selectable. Logos remain with their historical kits.
    root = library()
    for f in root.glob("*/brand.json"):
        try:
            if f.is_symlink() or not f.parent.resolve().is_relative_to(root.resolve()):
                continue
            kit = json.loads(f.read_text(encoding="utf-8"))
            for item in kit.get("materials", []):
                file = str(item.get("file", ""))
                if not re.fullmatch(r"material-[1-4]\.png", file):
                    continue
                source = f.parent / file
                if source.is_file() and not source.is_symlink() and source.stat().st_size <= 24 << 20:
                    keep(source, item.get("name", file))
        except (OSError, ValueError, TypeError, AttributeError):
            continue


def run(data):
    if data["kind"] == "upload-project-image":
        with tempfile.TemporaryDirectory() as temp:
            source, image = Path(temp) / "upload", Path(temp) / "normalized.png"
            materialize_asset({"data": data["data"]}, Path(temp), source, 3 << 20)
            png_image(source, image)
            key, file = keep(image, data["name"])
            return {"image": describe(key, file)}
    import_legacy()
    files = {}
    for path in images_dir().glob("*.png"):
        if KEY.fullmatch(path.stem) and not path.is_symlink() and path.is_file():
            files[path.stem] = path
    offset = max(0, int(data.get("offset", 0)))
    ordered = sorted(files, key=lambda key: (-files[key].stat().st_mtime_ns, key))
    selected = [key for key in data.get("selected", []) if key in files]
    seen = list(dict.fromkeys([*selected, *ordered[offset:offset+MAX_ITEMS]]))
    return {"images": [describe(key, files[key]) for key in seen],
            "nextOffset": offset+MAX_ITEMS if offset+MAX_ITEMS < len(ordered) else None}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(run(json.loads(args.file.read_text(encoding="utf-8"))), ensure_ascii=False))
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f"{exc}\n")
