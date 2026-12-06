"""Native page editing must preserve rich text and unrelated package parts."""
import base64
import hashlib
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

from PIL import Image
from pptx import Presentation
from pptx.util import Inches, Pt

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "oil-slide/scripts/slide_workflow.py"


def fixture(root):
    dist = root / "dist"
    dist.mkdir(parents=True)
    file = dist / "deck-editable.pptx"
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(12), Inches(6.75)
    logo = BytesIO()
    Image.new("RGB", (120, 48), "#397555").save(logo, "PNG")
    for _ in range(2):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        text = slide.shapes.add_textbox(Inches(1), Inches(.5), Inches(8), Inches(1))
        p = text.text_frame.paragraphs[0]
        lead = p.add_run()
        lead.text, lead.font.size, lead.font.bold = "Sales ", Pt(32), True
        tail = p.add_run()
        tail.text, tail.font.italic = "review", True
        table = slide.shapes.add_table(2, 2, Inches(1), Inches(2), Inches(5), Inches(1)).table
        table.cell(0,0).text = "Target"
        table.cell(1,0).text = "100"
        logo.seek(0)
        slide.shapes.add_picture(logo, Inches(10), Inches(.5), Inches(1))
    deck.save(file)
    image = dist / "deck-images.pptx"
    deck.save(image)
    entries = {}
    for n in (1,2):
        page = root / f"assets/reference/s{n}.png"
        page.parent.mkdir(parents=True,exist_ok=True)
        Image.new("RGB",(768,432),"white").save(page)
        entries[str(n)] = dict(path=str(page.relative_to(root)), sha256=hashlib.sha256(page.read_bytes()).hexdigest())
    state = dict(version=1,stage="editable_ready",ratio="16:9",outline=[dict(title=f"Page {n}",content="Summary") for n in (1,2)],
                 approved=None,outlineRevision="aa0123456789",candidates=[],pages=entries)
    (root/"slide-workflow.json").write_text(json.dumps(state))
    return file


class NativeEditTest(unittest.TestCase):
    def test_edit_save_version_conflict_and_shared_image(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = fixture(root)
            image_pptx = (file.parent/"deck-images.pptx").read_bytes()
            def run(*args, success=True):
                proc = subprocess.run([sys.executable,SCRIPT,"--deck",root,*args],capture_output=True,text=True)
                if not success:
                    self.assertNotEqual(proc.returncode,0)
                    return proc.stderr
                self.assertEqual(proc.returncode,0,proc.stderr)
                return json.loads(proc.stdout)

            page = run("open-native","--number","1")
            self.assertEqual([s["kind"] for s in page["objects"]],["text","table","image"])
            title, table, logo = page["objects"]
            self.assertEqual(title["text"], "Sales review")
            self.assertTrue(logo["image"].startswith("data:image/"))
            picture = BytesIO()
            Image.new("RGB",(60,24),"red").save(picture,"PNG")
            patch = {"version":page["version"],"edits":[
                {"id":title["id"],"text":"Sales report\nQ4","box":[.2,.1,.6,.2]},
                {"id":table["id"],"cells":[{"row":1,"col":0,"text":"125"}]},
                {"id":logo["id"],"picture":base64.b64encode(picture.getvalue()).decode()},
            ]}
            changes = root/"edits.json"
            changes.write_text(json.dumps(patch))
            before = file.read_bytes()
            preview = root / "dist/preview" / page["version"]
            preview.mkdir(parents=True)
            for n in (1,2):
                (preview/f"s{n}.png").write_bytes((root/f"assets/reference/s{n}.png").read_bytes())
            result = run("save-native","--number","1","--file",changes)
            after = file.read_bytes()
            self.assertEqual(result["version"],hashlib.sha256(after).hexdigest())
            self.assertTrue((preview.parent/result["version"]/"s2.png").is_file())
            self.assertFalse((preview.parent/result["version"]/"s1.png").exists())
            self.assertIn("changed since opening", run("save-native","--number","1","--file",changes,success=False))
            native = Presentation(file)
            shape, grid, mark = native.slides[0].shapes
            self.assertEqual(shape.text,"Sales report\nQ4")
            self.assertEqual(shape.left,round(.2*native.slide_width))
            self.assertTrue(shape.text_frame.paragraphs[0].runs[0].font.bold)
            self.assertTrue(shape.text_frame.paragraphs[0].runs[-1].font.italic)
            self.assertEqual(grid.table.cell(1,0).text,"125")
            self.assertEqual(Image.open(BytesIO(mark.image.blob)).getpixel((0,0))[:3],(255,0,0))
            self.assertEqual(Image.open(BytesIO(native.slides[1].shapes[-1].image.blob)).getpixel((0,0))[:3],(57,117,85))
            self.assertEqual((file.parent/"deck-images.pptx").read_bytes(),image_pptx)
            with ZipFile(BytesIO(before)) as old, ZipFile(BytesIO(after)) as new:
                for name in old.namelist():
                    if name not in {"ppt/slides/slide1.xml","ppt/slides/_rels/slide1.xml.rels","[Content_Types].xml"}:
                        self.assertEqual(old.read(name),new.read(name),name)
            patch.update(version=result["version"],edits=[{"id":title["id"],"text":"Not saved"},{"id":9999,"text":"Missing"}])
            changes.write_text(json.dumps(patch))
            run("save-native","--number","1","--file",changes,success=False)
            self.assertEqual(file.read_bytes(),after)
            state = json.loads((root/"slide-workflow.json").read_text())
            state["stage"] = "converting"
            (root/"slide-workflow.json").write_text(json.dumps(state))
            run("save-native","--number","1","--file",changes,success=False)
