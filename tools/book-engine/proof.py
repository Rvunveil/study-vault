"""Generates the Book Mode proof PDF and compares page utilisation with an earlier proof.

python tools/book-engine/proof.py <out.pdf> <old-proof.pdf> <work-dir>
Utilisation is read back from each PDF's own geometry, with the same rule for old and new:
lowest text/image/drawing edge between the running head and the page number, as a share of that space.
"""
import json
import pathlib
import statistics
import sys

import pymupdf
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")
ROOT = pathlib.Path(__file__).resolve().parents[2]
URL = (ROOT / "subjects/cost-management/Executive_Costing_Journal.html").as_uri()
OUT, OLD, WORK = map(pathlib.Path, sys.argv[1:4])
WORK.mkdir(parents=True, exist_ok=True)


def generate(path, rng=None):
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=2)
        pg.goto(URL)
        pg.wait_for_timeout(1500)
        # Same reading setup as the earlier proof: Neat Notebook handwriting, two-page spreads.
        pg.evaluate("StudyVaultSettings.update({hwEnabled: true, hwStyle: 'notebook'})")
        pg.evaluate("setReadingMode('book')")
        pg.wait_for_timeout(600)
        pg.wait_for_function("StudyVaultBookEngine.ready()", timeout=120000)
        pages = pg.evaluate("StudyVaultBookEngine.pages().length")
        first, last = rng or (0, (pages + 1) // 2)
        merged = pymupdf.open()
        # Printed in batches (one very large print job can fail in headless Chrome), then merged.
        for start in range(first, last, 60):
            pg.evaluate("r => StudyVaultBookEngine.prepareProof(r)", [start, min(last, start + 60)])
            pg.wait_for_timeout(1500)
            part = pg.pdf(print_background=True, prefer_css_page_size=True)
            merged.insert_pdf(pymupdf.open(stream=part, filetype="pdf"))
            pg.evaluate("StudyVaultBookEngine.endProof()")
        merged.save(str(path), garbage=4, deflate=True)
        b.close()
    return pages


def folios(pdf):
    """-> list of (sheet, side, utilisation, head_y, foot_y, x0, x1)"""
    doc = pymupdf.open(pdf)
    out = []
    for n, page in enumerate(doc):
        words = page.get_text("words")
        heads = [w for w in words if w[4] in ("MANAGEMENT", "EXECUTIVE") ]
        if not heads:
            continue
        head_y = min(w[3] for w in heads)
        nums = [w for w in words if w[4].isdigit() and w[1] > head_y + 80]
        if not nums:
            continue
        foot_top = max(w[1] for w in nums)
        foot = [w for w in nums if abs(w[1] - foot_top) < 3]
        left_x = min(w[0] for w in foot)
        right_x = max(w[2] for w in foot)
        page_right = page.rect.width
        if len(foot) >= 2 and right_x - left_x > 150:
            mid = (left_x + right_x) / 2
        else:                       # right page cut off by the paper (earlier proof), or a single folio
            starts = sorted(w[0] for w in words if w[4] == "COST" and abs(w[3] - head_y) < 3)
            mid = starts[1] - 14 if len(starts) >= 2 else page_right
        boxes = [pymupdf.Rect(w[:4]) for w in words]
        boxes += [pymupdf.Rect(i["bbox"]) for i in page.get_image_info()]
        for d in page.get_drawings():
            r = d["rect"]
            if r.width > 4 and r.height > 4:
                boxes.append(r)
        height = foot_top - head_y
        sides = [(0, left_x - 2, mid)]
        if len(foot) >= 2:
            sides.append((1, mid, right_x + 2))
        for side, x0, x1 in sides:
            inside = [r for r in boxes if r.x0 >= x0 - 3 and r.x1 <= x1 + 3 and r.y0 > head_y + 2
                      and r.y1 < foot_top - 2 and r.height < height * 0.96]
            u = (max((r.y1 for r in inside), default=head_y) - head_y) / height
            out.append((n, side, min(1, u), head_y, foot_top, x0, x1))
    return out, doc


def stats(rows):
    u = [r[2] for r in rows]
    spreads = {}
    for r in rows:
        spreads.setdefault(r[0], []).append(r[2])
    pairs = [abs(v[0] - v[1]) for v in spreads.values() if len(v) == 2]
    return {"pagesMeasured": len(u), "mean": round(statistics.mean(u), 3), "median": round(statistics.median(u), 3),
            "below45pct": round(sum(v < .45 for v in u) / len(u), 3), "below50pct": round(sum(v < .50 for v in u) / len(u), 3),
            "atLeast65pct": round(sum(v >= .65 for v in u) / len(u), 3),
            "meanLeftRightGap": round(statistics.mean(pairs), 3) if pairs else None,
            "spreadsWithGapOver35": round(sum(g > .35 for g in pairs) / len(pairs), 3) if pairs else None}


if __name__ == "__main__":
    pages = generate(OUT)
    new_rows, new_doc = folios(OUT)
    old_rows, old_doc = folios(OLD)
    result = {"bookPages": pages, "newSheets": len(new_doc), "oldSheets": len(old_doc),
              "newSheetSize": list(new_doc[0].rect)[2:], "oldSheetSize": list(old_doc[0].rect)[2:],
              "new": stats(new_rows), "old": stats(old_rows)}

    # Put the emptiest earlier spreads next to the new spread that now carries the same opening words.
    def norm(s):
        return "".join(ch for ch in s.lower() if ch.isalnum())

    new_text = [norm(p.get_text()) for p in new_doc]
    by_sheet = {}
    for r in old_rows:
        by_sheet.setdefault(r[0], []).append(r)
    ranked = sorted(by_sheet.items(), key=lambda kv: sum(r[2] for r in kv[1]) / len(kv[1]))
    chosen = []
    for sheet, rows in ranked:
        page = old_doc[sheet]
        r = rows[0]
        clip = pymupdf.Rect(r[5], r[3] + 2, r[6], r[4] - 2)
        lines = [norm(l) for l in page.get_text("text", clip=clip).splitlines() if len(norm(l)) > 28]
        for line in lines:
            hits = [i for i, t in enumerate(new_text) if line[:28] in t]
            if len(hits) == 1 and all(abs(sheet - c[0]) > 12 for c in chosen):
                chosen.append((sheet, hits[0]))
                break
        if len(chosen) == 4:
            break

    def render(doc, i):
        p = doc[i]
        pm = p.get_pixmap(matrix=pymupdf.Matrix(1.5, 1.5))
        im = Image.frombytes("RGB", (pm.width, pm.height), pm.samples)
        box = Image.eval(im.convert("L"), lambda v: 255 if abs(v - 255) > 2 else 0).getbbox()
        bg = im.getpixel((5, 5))
        from PIL import ImageChops
        box = ImageChops.difference(im, Image.new("RGB", im.size, bg)).getbbox() or box
        im = im.crop(box)
        return im.resize((900, int(im.height * 900 / im.width)))

    rows_img = []
    for old_i, new_i in chosen:
        a, b = render(old_doc, old_i), render(new_doc, new_i)
        h = max(a.height, b.height) + 28
        row = Image.new("RGB", (1830, h), (40, 40, 46))
        row.paste(a, (6, 24))
        row.paste(b, (924, 24))
        d = ImageDraw.Draw(row)
        d.text((8, 6), f"EARLIER ddd.PDF  sheet {old_i + 1}", fill=(255, 255, 255))
        d.text((926, 6), f"NEW proof  sheet {new_i + 1}", fill=(255, 255, 255))
        rows_img.append(row)
    if rows_img:
        sheet = Image.new("RGB", (1830, sum(r.height + 8 for r in rows_img)), (200, 60, 120))
        y = 0
        for r in rows_img:
            sheet.paste(r, (0, y))
            y += r.height + 8
        sheet.save(WORK / "before-after.png")
    result["compared"] = [(a + 1, b + 1) for a, b in chosen]

    (WORK / "proof.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    print(json.dumps(result, indent=1))
