"""Read and edit a single slide in an existing PowerPoint package."""
import base64
from copy import deepcopy
from difflib import SequenceMatcher
import hashlib
from io import BytesIO
import math
import re
from zipfile import ZipFile, ZIP_DEFLATED

from lxml import etree
from PIL import Image, ImageOps
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_COLOR_TYPE, MSO_FILL_TYPE
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml.ns import qn
from pptx.util import Pt


def rgb(color):
    return "#" + str(color.rgb) if color.type == MSO_COLOR_TYPE.RGB else None


def fill_color(fill):
    return rgb(fill.fore_color) if fill.type == MSO_FILL_TYPE.SOLID else None


def editable_text(frame):
    # Fields such as slide numbers have PowerPoint semantics of their own.
    return not frame._txBody.xpath(".//a:fld")


def picture_preview(shape, max_bytes):
    try:
        with Image.open(BytesIO(shape.image.blob)) as pic:
            if pic.width * pic.height > 36_000_000:
                return None
            crop = (round(pic.width * shape.crop_left), round(pic.height * shape.crop_top),
                    round(pic.width * (1-shape.crop_right)), round(pic.height * (1-shape.crop_bottom)))
            if (crop[2] <= crop[0] or crop[3] <= crop[1] or
                    (crop[2]-crop[0]) * (crop[3]-crop[1]) > 36_000_000):
                return None
            visible = pic.crop(crop)
            visible.thumbnail((840, 520))
            buf = BytesIO()
            visible.convert("RGBA").save(buf, format="WEBP", quality=76)
        if buf.tell() <= max_bytes:
            return "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
    except (ValueError, OSError, KeyError, Image.DecompressionBombError):
        pass
    return None


def editor_page(data, number):
    deck = Presentation(BytesIO(data))
    slide = deck.slides[number - 1]
    objects = []
    budget = 3 << 20
    for shape in slide.shapes:
        if None in (shape.left, shape.top, shape.width, shape.height):
            continue
        text = shape.text if shape.has_text_frame else ""
        kind = "table" if shape.has_table else "image" if shape.shape_type == MSO_SHAPE_TYPE.PICTURE else "text" if text else "shape"
        box = [shape.left / deck.slide_width, shape.top / deck.slide_height,
               shape.width / deck.slide_width, shape.height / deck.slide_height]
        item = dict(id=shape.shape_id, kind=kind, label=(text.splitlines() or [shape.name])[0][:90] or shape.name,
                    box=box, rotation=shape.rotation)
        if shape.has_text_frame:
            item["text"] = text
            item["canText"] = editable_text(shape.text_frame)
            first = next((r for p in shape.text_frame.paragraphs for r in p.runs if r.text), None)
            font = first.font if first else shape.text_frame.paragraphs[0].font
            if font.size is not None:
                item["fontSize"] = font.size.pt
            item.update(bold=bool(font.bold), color=rgb(font.color))
        if shape.has_table:
            item["cells"] = [[None if c.is_spanned or not editable_text(c.text_frame) else c.text for c in row.cells]
                             for row in shape.table.rows]
        if hasattr(shape, "fill"):
            item["fill"] = fill_color(shape.fill)
        if kind == "image":
            item["image"] = picture_preview(shape, budget)
            budget -= len(item["image"] or "")
            item["canReplace"] = shape._element.blipFill.blip is not None
        objects.append(item)
    return dict(version=hashlib.sha256(data).hexdigest(), slideWidth=deck.slide_width.pt,
                slideHeight=deck.slide_height.pt, objects=objects, background=fill_color(slide.background.fill))


def write_paragraph(p, text):
    if p.text == text:
        return
    # Keep the style and hyperlinks of matched characters. A replacement
    # inherits the run at its insertion point.
    old = p.text
    runs = []
    for child in p._p:
        if child.tag == qn("a:r"):
            runs.extend([child.find(qn("a:rPr"))] * len(child.findtext(qn("a:t")) or ""))
        elif child.tag == qn("a:br"):
            runs.append(child.find(qn("a:rPr")))
    styles = []
    for tag, a, b, c, d in SequenceMatcher(None, old, text).get_opcodes():
        if tag == "equal":
            styles.extend(runs[a:b])
        else:
            style = runs[min(a, len(runs)-1)] if runs else None
            styles.extend([style] * (d-c))
    p.clear()
    start = 0
    while start < len(text):
        if text[start] == "\v":
            p.add_line_break()
            start += 1
            continue
        end = start + 1
        while end < len(text) and text[end] != "\v" and styles[end] is styles[start]:
            end += 1
        r = p.add_run()
        if styles[start] is not None:
            r._r.insert(0, deepcopy(styles[start]))
        r.text = text[start:end]
        start = end


def set_text(frame, text):
    if not editable_text(frame) or not isinstance(text, str) or len(text) > 32000:
        raise ValueError("Unsupported text or field")
    from pptx.text.text import _Paragraph
    paras = list(frame.paragraphs)
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for tag, a, b, c, d in reversed(SequenceMatcher(None, [p.text for p in paras], lines).get_opcodes()):
        if tag == "equal":
            continue
        common = min(b-a, d-c)
        for i in range(common):
            write_paragraph(paras[a+i], lines[c+i])
        for p in paras[a+common:b]:
            frame._txBody.remove(p._p)
        if d-c > common:
            anchor = paras[b]._p if b < len(paras) else None
            template = paras[min(max(a+common-1, 0), len(paras)-1)]._p
            for line in lines[c+common:d]:
                node = deepcopy(template)
                if anchor is None:
                    frame._txBody.append(node)
                else:
                    anchor.addprevious(node)
                write_paragraph(_Paragraph(node, frame), line)


def resize(shape, box, deck):
    if (not isinstance(box, list) or len(box) != 4 or
            not all(isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 10 for v in box)
            or min(box[2:]) < 0):
        raise ValueError("Invalid object bounds")
    left, top, width, height = [round(n * axis) for n, axis in zip(box, (deck.slide_width, deck.slide_height)*2)]
    if shape.has_table:
        for items, attr, total in ((shape.table.columns, "width", width), (shape.table.rows, "height", height)):
            original = [getattr(i, attr) for i in items]
            if sum(original) and total != sum(original):
                sizes = [round(total * value / sum(original)) for value in original]
                sizes[-1] += total - sum(sizes)
                for item, size in zip(items, sizes):
                    setattr(item, attr, size)
    shape.left, shape.top, shape.width, shape.height = left, top, width, height


def replace_picture(slide, shape, encoded):
    if shape.shape_type != MSO_SHAPE_TYPE.PICTURE or not isinstance(encoded, str) or len(encoded) > 4*1024*1024:
        raise ValueError("Choose a PNG, JPEG or WebP image up to 3 MB")
    with Image.open(BytesIO(base64.b64decode(encoded, validate=True))) as pic:
        if pic.format not in {"PNG", "JPEG", "WEBP"} or pic.width * pic.height > 32_000_000:
            raise ValueError("Unsupported image")
        buf = BytesIO()
        ImageOps.exif_transpose(pic).convert("RGBA").save(buf, format="PNG")
        buf.seek(0)
    part, rid = slide.part.get_or_add_image_part(buf)
    blip = shape._element.blipFill.blip
    blip.set(qn("r:embed"), rid)
    blip.attrib.pop(qn("r:link"), None)
    for svg in blip.xpath(".//*[local-name()='svgBlip']"):
        svg.getparent().remove(svg)
    # Fit the replacement into the existing frame using a centered crop.
    w, h = part.image.size
    ratio = shape.width / max(1, shape.height)
    x, y = max(0, (1-ratio*h/w)/2), max(0, (1-w/h/max(ratio,1e-9))/2)
    shape.crop_left = shape.crop_right = x
    shape.crop_top = shape.crop_bottom = y
    return part


def write_edits(data, output, number, edits):
    if not isinstance(edits, list) or not 1 <= len(edits) <= 250:
        raise ValueError("Provide 1–250 object edits")
    deck = Presentation(BytesIO(data))
    slide = deck.slides[number-1]
    shapes = {s.shape_id:s for s in slide.shapes}
    images = {}
    seen = set()
    for edit in edits:
        key = edit["id"]
        if key not in shapes or key in seen or not set(edit) <= {"id","box","text","cells","picture","fontSize","bold","color"}:
            raise ValueError("Unknown or duplicate object edit")
        seen.add(key)
        s = shapes[key]
        if "box" in edit:
            resize(s, edit["box"], deck)
        if "text" in edit:
            if not s.has_text_frame:
                raise ValueError("Object has no text frame")
            set_text(s.text_frame, edit["text"])
        if "cells" in edit:
            if not s.has_table:
                raise ValueError("Object has no table")
            for cell in edit["cells"]:
                r, c = cell["row"], cell["col"]
                if not 0 <= r < len(s.table.rows) or not 0 <= c < len(s.table.columns) or s.table.cell(r,c).is_spanned:
                    raise ValueError("Invalid table cell")
                set_text(s.table.cell(r,c).text_frame, cell["text"])
        if any(k in edit for k in ("fontSize","color","bold")):
            if not s.has_text_frame or not editable_text(s.text_frame):
                raise ValueError("Object does not support text styling")
            for paragraph in s.text_frame.paragraphs:
                for font in [paragraph.font, *(r.font for r in paragraph.runs)]:
                    if "fontSize" in edit:
                        if not 1 <= edit["fontSize"] <= 400: raise ValueError("Invalid font size")
                        font.size = Pt(edit["fontSize"])
                    if "color" in edit:
                        if not re.fullmatch("#[0-9a-fA-F]{6}", edit["color"]): raise ValueError("Invalid color")
                        font.color.rgb = RGBColor.from_string(edit["color"][1:])
                    if "bold" in edit:
                        font.bold = edit["bold"]
        if "picture" in edit:
            part = replace_picture(slide, s, edit["picture"])
            images[str(part.partname).lstrip("/")] = part.blob
    name = str(slide.part.partname).lstrip("/")
    changed = {name:slide.part.blob}
    if images:
        changed[str(slide.part.partname.rels_uri).lstrip("/")] = slide.part.rels.xml
    with ZipFile(BytesIO(data)) as old, ZipFile(output, "w", ZIP_DEFLATED) as new:
        if images:
            ct = etree.fromstring(old.read("[Content_Types].xml"))
            if not any(n.get("Extension","").lower()=="png" for n in ct):
                etree.SubElement(ct, "{%s}Default"%etree.QName(ct).namespace, Extension="png",ContentType="image/png")
                changed["[Content_Types].xml"] = etree.tostring(ct, encoding="UTF-8", xml_declaration=True)
        for name, blob in images.items():
            if name in old.namelist() and old.read(name) != blob:
                raise ValueError("Conflicting media name in PowerPoint package")
        for item in old.infolist():
            new.writestr(item, changed[item.filename] if item.filename in changed else old.read(item))
        for name, blob in images.items():
            if name not in old.namelist():
                new.writestr(name,blob)
        for name, blob in changed.items():
            if name not in old.namelist():
                new.writestr(name, blob)
