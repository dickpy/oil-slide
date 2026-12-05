"""Plan editable rebuilds by comparing the exact source images. Keep untouched OPC parts."""
import hashlib
import posixpath as path
from pathlib import Path
import shutil
import uuid
from urllib.parse import unquote
from zipfile import ZipFile, ZIP_DEFLATED
from lxml import etree
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE


def previous_deck(root, revision, pages):
    archives = root / "dist/revisions"
    if not archives.exists():
        return None
    folders = sorted((p for p in archives.iterdir() if p.name.startswith("r") and p.name[1:].isdigit()
                      and int(p.name[1:]) < revision), key=lambda p: int(p.name[1:]), reverse=True)
    for folder in folders:
        native, image = folder / "deck-editable.pptx", folder / "deck-images.pptx"
        if not all(p.resolve().is_relative_to(root) and p.is_file() for p in (native, image)):
            continue
        old = Presentation(image)
        editable = Presentation(native)
        if len(old.slides) != len(pages) or len(editable.slides) != len(pages):
            continue
        hashes = []
        changed = []
        for n, (slide, page) in enumerate(zip(old.slides, pages), 1):
            source = slide.shapes[0].image.blob if len(slide.shapes) == 1 and slide.shapes[0].shape_type == MSO_SHAPE_TYPE.PICTURE else b""
            hashes.append(hashlib.sha256(source).hexdigest())
            if source != page.read_bytes():
                changed.append(n)
        return dict(base=str(native.relative_to(root)), baseHash=hashlib.sha256(native.read_bytes()).hexdigest(),
                    changed=changed, hashes=hashes, total=len(pages))
    return None


def native_objects(file, number):
    deck = Presentation(file)
    slide = deck.slides[number - 1]
    nodes = []
    for shape in slide.shapes:
        text = shape.text.strip() if shape.has_text_frame else ""
        if shape.has_table:
            kind = "table"
        elif text:
            kind = "text"
        elif shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
            kind = "image"
        else:
            kind = "shape"
        bounds = [shape.left / deck.slide_width, shape.top / deck.slide_height,
                  shape.width / deck.slide_width, shape.height / deck.slide_height]
        nodes.append(dict(label=(text.splitlines()[0] if text else shape.name)[:90], kind=kind, box=bounds))
    return nodes


def rel_part(name):
    return path.join(path.dirname(name), "_rels", path.basename(name) + ".rels")


def resolve_target(name, target):
    return path.normpath(path.join(path.dirname(name), unquote(target))).lstrip("/")


def patch_native_slides(base, replacement, numbers, output):
    """Transplant rebuilt slide XML and its dependencies into the previous presentation."""
    if not numbers:
        shutil.copyfile(base, output)
        return
    old_slides, new_slides = Presentation(base).slides, Presentation(replacement).slides
    if len(numbers) != len(new_slides):
        raise ValueError("Wrong number of replacement slides")
    mapping = {str(slide.part.partname).lstrip("/"): str(old_slides[n - 1].part.partname).lstrip("/")
               for slide, n in zip(new_slides, numbers)}
    slide_roots = list(mapping)
    content_types = "[Content_Types].xml"
    with ZipFile(base) as old, ZipFile(replacement) as new, ZipFile(output, "w", ZIP_DEFLATED) as out:
        types = etree.fromstring(old.read(content_types))
        source_types = etree.fromstring(new.read(content_types))
        overrides = {n.get("PartName", "").lstrip("/"): n.get("ContentType") for n in source_types if n.get("PartName")}
        defaults = {n.get("Extension"): n.get("ContentType") for n in source_types if n.get("Extension")}
        written = {}
        prefix = "ppt/oil-updates/" + uuid.uuid4().hex + "/"
        def translate(src):
            if src not in mapping:
                mapping[src] = prefix + src
            dst = mapping[src]
            if dst in written:
                return dst
            written[dst] = new.read(src)
            if src not in slide_roots:
                mime = overrides.get(src) or defaults[path.splitext(src)[1][1:]]
                etree.SubElement(types, "{%s}Override" % etree.QName(types).namespace,
                                 PartName="/" + dst, ContentType=mime)
            links = rel_part(src)
            if links in new.namelist():
                rels = etree.fromstring(new.read(links))
                base_layout = None
                if src in slide_roots:
                    old_rels = etree.fromstring(old.read(rel_part(dst)))
                    base_layout = next((r.get("Target") for r in old_rels if r.get("Type", "").endswith("/slideLayout")), None)
                for rel in rels:
                    if rel.get("TargetMode") == "External":
                        continue
                    if base_layout and rel.get("Type", "").endswith("/slideLayout"):
                        rel.set("Target", base_layout)
                    else:
                        target = translate(resolve_target(src, rel.get("Target")))
                        rel.set("Target", path.relpath(target, path.dirname(dst)))
                written[rel_part(dst)] = etree.tostring(rels, encoding="UTF-8", xml_declaration=True)
            return dst
        for src in slide_roots:
            translate(src)
        written[content_types] = etree.tostring(types, encoding="UTF-8", xml_declaration=True)
        for item in old.infolist():
            if item.filename not in written:
                out.writestr(item, old.read(item))
        for name, data in written.items():
            out.writestr(name, data)
