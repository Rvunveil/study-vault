"""End-to-end checks of the shared Study Vault Reader in every subject, plus a throw-away future subject.

python tools/book-engine/test_reader.py <output-dir> [--http BASE_URL] [--only cost,om,macro,future,layouts]

Desktop Chrome with emulated Galaxy Tab S9 FE+ viewports and synthetic touch / pen input. Not a physical device.
"""
import json
import pathlib
import shutil
import statistics
import sys
import time

from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")
ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = pathlib.Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
ARGS = sys.argv[2:]
BASE = ARGS[ARGS.index("--http") + 1].rstrip("/") + "/" if "--http" in ARGS else ROOT.as_uri() + "/"
ONLY = ARGS[ARGS.index("--only") + 1].split(",") if "--only" in ARGS else ["cost", "om", "macro", "future", "layouts"]
SUBJECTS = {
    "cost": "subjects/cost-management/Executive_Costing_Journal.html",
    "om": "subjects/operations-management/Premium_Digital_Study_Journal.html",
    "macro": "subjects/macroeconomics/Macroeconomics_Premium_Study_Journal.html",
}
report = {"checks": [], "subjects": {}}


def check(subject, name, ok, detail=""):
    report["checks"].append({"subject": subject, "name": name, "ok": bool(ok), "detail": str(detail)})
    print(("PASS " if ok else "FAIL ") + f"[{subject}] {name}" + ("  " + str(detail)[:240] if detail != "" else ""))


RETENTION = """() => {
  const blocks = StudyVaultBook.blocks(), pages = StudyVaultBook.pages();
  const at = new Map(blocks.map((b, i) => [b.k, i]));
  let last = -1, end = 0; const problems = [];
  for (const p of pages) for (const f of p.frags) {
    const i = at.get(f.k);
    if (i === last) { if (f.s !== end) problems.push('gap ' + f.k); }
    else {
      if (last >= 0 && end !== blocks[last].n) problems.push('short ' + blocks[last].k);
      if (f.s !== 0) problems.push('start ' + f.k);
      for (let j = last + 1; j < i; j++) if (blocks[j].type !== 'hr') problems.push('missing ' + blocks[j].k);
      if (i < last) problems.push('order ' + f.k);
    }
    last = i; end = f.e;
  }
  if (end !== blocks[last].n || blocks.slice(last + 1).some(b => b.type !== 'hr')) problems.push('tail ' + blocks[last].k);
  return { blocks: blocks.filter(b => b.type !== 'hr').length, n: problems.length, problems: problems.slice(0, 8) };
}"""

RENDERED = """() => {
  const per = document.getElementById('bookReaderShell').dataset.layout === 'double' ? 2 : 1;
  const n = StudyVaultBook.pages().length, got = new Map(), over = []; let rawTex = 0, scrollable = 0;
  const norm = s => s.replace(/\\s+/g, '');
  const textOf = el => { const c = el.cloneNode(true); c.querySelectorAll('.sv-info').forEach(x => x.remove());
    return el.matches('.table-wrap') && el.querySelector('tbody') ? [...c.querySelectorAll('tbody tr')].map(r => r.textContent).join('') : c.textContent; };
  for (let i = 1; i <= n; i += per) {
    StudyVaultBook.jumpToPage(i);
    for (const id of per === 2 ? ['bookLeftFlow', 'bookRightFlow'] : ['bookLeftFlow']) {
      const f = document.getElementById(id), R = f.getBoundingClientRect();
      if (f.classList.contains('bk-scrollable')) scrollable++;
      let bottom = R.top, wide = 0;
      [...f.children].forEach(c => {
        if (!c.dataset.key) return;
        bottom = Math.max(bottom, c.getBoundingClientRect().bottom);
        const list = got.get(c.dataset.key) || []; list.push(textOf(c)); got.set(c.dataset.key, list);
      });
      f.querySelectorAll('table, .katex-display > .katex, img').forEach(e => { const r = e.getBoundingClientRect(); if (r.width) wide = Math.max(wide, r.right - R.right, R.left - r.left); });
      const walker = document.createTreeWalker(f, NodeFilter.SHOW_TEXT); let t;
      while ((t = walker.nextNode())) if (/\\$\\$|\\\\\\(.+\\\\\\)|\\\\frac|\\\\text\\{/.test(t.data) && !t.parentElement.closest('.katex, script, annotation')) rawTex++;
      if (bottom - R.bottom > 2 || wide > 3) over.push({ page: i, over: Math.round(bottom - R.bottom), wide: Math.round(wide) });
    }
  }
  let chars = 0, same = 0; const bad = [];
  StudyVaultBook.blocks().forEach(b => {
    if (b.type === 'hr') return;
    const want = norm(textOf(StudyVaultBook.element(b.k)));
    const have = norm((got.get(b.k) || []).join(''));
    chars += want.length;
    if (want === have) same += want.length; else bad.push(b.k + ':' + b.type);
  });
  StudyVaultBook.jumpToPage(1);
  return { chars, ratio: chars ? same / chars : 0, badCount: bad.length, bad: bad.slice(0, 8), overCount: over.length, over: over.slice(0, 10), scrollable, rawTex };
}"""

# Anything the reader can see that is not part of the two pages.
CHROME = """() => {
  const seen = [];
  document.querySelectorAll('body *').forEach(e => {
    if (e.closest('#bookSpread, #svFocusEdge, #svFocusLeave, .katex')) return;
    const inScroll = !document.body.classList.contains('book-mode-active') && e.closest('.reader-inner, .reading-canvas, .reading-column');
    if (inScroll) return;
    if (!e.matches('button, a, input, select, nav, header.topbar, .topbar, .sidebar, .toc-sidebar, .nav-rail, [class*=hud], [class*=pill], [class*=bottom-bar], [class*=back-to-top], [class*=back-top]')) return;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > .05 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) {
      let o = e, hidden = false; while (o) { const c = getComputedStyle(o); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < .05) hidden = true; o = o.parentElement; }
      if (!hidden) seen.push((e.id || e.className || e.tagName).toString().slice(0, 40));
    }
  });
  return seen.slice(0, 12);
}"""


def wait_ready(pg, timeout=150000):
    pg.wait_for_timeout(420)
    pg.wait_for_function("window.StudyVaultBook && StudyVaultBook.ready()", timeout=timeout)


class Touch:
    def __init__(self, ctx, pg):
        self.c, self.pg = ctx.new_cdp_session(pg), pg

    def send(self, kind, pts):
        self.c.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for i, (x, y) in enumerate(pts)]})

    def swipe(self, x0, y0, x1, y1, steps=14, shot=None, settle=900):
        self.send("touchStart", [(x0, y0)])
        for i in range(1, steps + 1):
            self.send("touchMove", [(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps)])
            self.pg.wait_for_timeout(16)
            if shot and i == int(steps * .55):
                self.pg.wait_for_timeout(60)
                self.pg.screenshot(path=str(OUT / shot), scale="css")
        self.send("touchEnd", [])
        self.pg.wait_for_timeout(settle)

    def tap(self, x, y, settle=120):
        self.send("touchStart", [(x, y)])
        self.pg.wait_for_timeout(40)
        self.send("touchEnd", [])
        self.pg.wait_for_timeout(settle)

    def pinch(self, cx, cy, d0, d1, steps=12):
        self.send("touchStart", [(cx - d0, cy), (cx + d0, cy)])
        for i in range(1, steps + 1):
            d = d0 + (d1 - d0) * i / steps
            self.send("touchMove", [(cx - d, cy), (cx + d, cy)])
            self.pg.wait_for_timeout(16)
        self.send("touchEnd", [])
        self.pg.wait_for_timeout(250)

    def hold(self, pts, ms):
        self.send("touchStart", pts)
        self.pg.wait_for_timeout(ms)
        self.send("touchEnd", [])
        self.pg.wait_for_timeout(700)

    def pen(self, x0, y0, x1, y1, steps=12):
        ev = lambda t, x, y, b: self.c.send("Input.dispatchMouseEvent", {"type": t, "x": x, "y": y, "button": "left", "buttons": b, "pointerType": "pen", "clickCount": 1})
        ev("mousePressed", x0, y0, 1)
        for i in range(1, steps + 1):
            ev("mouseMoved", x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps, 1)
            self.pg.wait_for_timeout(16)
        ev("mouseReleased", x1, y1, 0)
        self.pg.wait_for_timeout(900)


def new_page(browser, w=1280, h=800, dpr=2, touch=True):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dpr, has_touch=touch)
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and "ERR_FILE_NOT_FOUND" not in m.text and "favicon" not in m.text and errors.append(m.text))
    return ctx, pg, errors


def open_book(pg, url):
    pg.goto(url, timeout=180000)
    pg.wait_for_function("!!window.StudyVaultBook", timeout=90000)
    pg.wait_for_timeout(900)
    t = time.time()
    pg.evaluate("document.querySelector('#btnModeBook, #svModeBookBtn').click()")
    wait_ready(pg)
    return round((time.time() - t) * 1000)


def spread(pg):
    return pg.evaluate("StudyVaultBook.spread()")


def interactions(browser, name, url, full=True):
    ctx, pg, errors = new_page(browser)
    ms = open_book(pg, url)
    info = report["subjects"][name] = {"openMs": ms}
    pages = pg.evaluate("StudyVaultBook.pages()")
    u = [p["u"] for p in pages]
    info.update({"pages": len(u), "meanFill": round(statistics.mean(u), 3), "under45": sum(x < .45 for x in u),
                 "binding": pg.evaluate("(r => [Math.round(r.width), Math.round(r.height), Math.round(r.top)])(document.querySelector('#svReaderRoot .book-binding').getBoundingClientRect())"),
                 "bottomBar": pg.evaluate("Math.round(document.getElementById('bookBottomBar').getBoundingClientRect().height)"),
                 "topBar": pg.evaluate("Math.round(document.querySelector('[data-sv-topbar]')?.getBoundingClientRect().height || 0)")})
    check(name, "two facing pages in landscape", pg.evaluate("document.getElementById('bookReaderShell').dataset.layout") == "double", info["binding"])
    pg.screenshot(path=str(OUT / f"{name}-book.png"), scale="css")
    if full:
        ret = pg.evaluate(RETENTION)
        txt = pg.evaluate(RENDERED)
        info["retention"], info["rendered"] = ret, txt
        check(name, "every block paginated once, in order", ret["n"] == 0, ret)
        check(name, "rendered page text identical to the source", txt["badCount"] == 0, [txt["ratio"], txt["bad"]])
        check(name, "no clipped or over-wide pages", txt["overCount"] == 0, txt["over"])
        check(name, "no raw LaTeX on pages", txt["rawTex"] == 0, txt["rawTex"])
    t = Touch(ctx, pg)
    R = pg.evaluate("(r => ({l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height}))(document.getElementById('bookSpread').getBoundingClientRect())")
    midy = R["t"] + R["h"] * .55
    pg.evaluate("StudyVaultBook.jumpToPage(21)")
    pg.wait_for_timeout(300)

    # the leaf must stay under a resting finger, follow it back and forth, and only settle on release
    for label, x0, y0 in (("page surface", R["l"] + R["w"] * .82, R["b"] - 120), ("right edge", R["r"] - 9, R["b"] - 24)):
        s = spread(pg)
        state = "(() => { const f = document.querySelector('.svt-flap'); return f ? f.style.transform : null })()"
        t.send("touchStart", [(x0, y0)])
        for i in range(1, 9):
            t.send("touchMove", [(x0 - 50 * i, y0 - 6 * i)]); pg.wait_for_timeout(16)
        pg.wait_for_timeout(900)
        a = pg.evaluate(state)
        pg.screenshot(path=str(OUT / f"{name}-held-{label.split()[-1]}.png"), scale="css")
        t.send("touchMove", [(x0 - 520, y0 - 70)]); pg.wait_for_timeout(120)
        b = pg.evaluate(state)
        t.send("touchMove", [(x0 - 150, y0 - 20)]); pg.wait_for_timeout(120)
        c = pg.evaluate(state)
        pg.wait_for_timeout(500)
        t.send("touchMove", [(x0 - 20, y0)]); pg.wait_for_timeout(200)
        still = pg.evaluate("document.querySelectorAll('.svt').length")
        t.send("touchEnd", []); pg.wait_for_timeout(1000)
        check(name, f"{label}: page stays under a held finger and follows it", bool(a and b and c) and len({a, b, c}) == 3 and still == 1, [bool(a), bool(b), bool(c), still])
        check(name, f"{label}: pulling it back and letting go puts the page down", spread(pg) == s and pg.evaluate("document.querySelectorAll('.svt').length") == 0, spread(pg) - s)
    s = spread(pg)
    t.swipe(R["l"] + R["w"] * .84, midy, R["r"] - 10, midy, shot=f"{name}-curl-forward.png")
    check(name, "swipe: right page left-to-right turns forward", spread(pg) == s + 1, spread(pg) - s)
    t.swipe(R["l"] + R["w"] * .36, midy, R["l"] + R["w"] * .14, midy, shot=f"{name}-curl-back.png")
    check(name, "swipe: left page right-to-left turns back", spread(pg) == s, spread(pg) - s)
    t.swipe(R["l"] + R["w"] * .14, midy, R["l"] + R["w"] * .36, midy)
    check(name, "swipe: left page left-to-right turns forward", spread(pg) == s + 1)
    t.swipe(R["r"] - 8, R["b"] - 20, R["l"] + R["w"] * .35, R["t"] + R["h"] * .62, shot=f"{name}-corner.png")
    check(name, "drag from the bottom-right corner right-to-left turns back", spread(pg) == s)
    t.swipe(R["r"] - 8, midy, R["l"] + R["w"] * .82, midy)
    check(name, "swipe: right middle right-to-left turns back", spread(pg) == s - 1)
    t.tap(R["r"] - 14, midy, 900)
    t.swipe(R["l"] + R["w"] * .8, midy, R["l"] + R["w"] * .785, midy, steps=16)
    check(name, "a short drag lets the page fall back", spread(pg) == s)
    t.swipe(R["l"] + R["w"] * .50, midy, R["l"] + R["w"] * .45, midy)
    check(name, "central spine drag does not turn", spread(pg) == s)
    t.swipe(R["l"] + R["w"] * .75, midy, R["l"] + R["w"] * .73, midy - 200)
    check(name, "vertical movement does not turn", spread(pg) == s)
    t.tap(R["r"] - 14, midy, 900)
    check(name, "tap on the right outer edge goes forward", spread(pg) == s + 1)
    t.tap(R["l"] + 14, midy, 900)
    check(name, "tap on the left outer edge goes back", spread(pg) == s)
    spot = pg.evaluate("(() => { const p = [...document.querySelectorAll('#bookSpread .book-page-flow p')].find(x => x.textContent.length > 20); const g = document.createRange(); g.selectNodeContents(p); const r = g.getClientRects()[0]; return [r.left + 30, r.top + r.height / 2, r.width]; })()")
    t.tap(spot[0], spot[1], 600)
    check(name, "tap in the text does not turn", spread(pg) == s)
    pg.mouse.move(spot[0] - 22, spot[1]); pg.mouse.down(); pg.mouse.move(spot[0] + 170, spot[1], steps=8); pg.mouse.up()
    check(name, "dragging across text selects it", pg.evaluate("String(getSelection()).length") > 4 and spread(pg) == s)
    t.swipe(R["l"] + R["w"] * .86, midy, R["l"] + R["w"] * .4, midy)
    check(name, "no turn while text is selected", spread(pg) == s)
    pg.evaluate("getSelection().removeAllRanges()")
    t.tap(R["r"] - 14, midy, 900)
    t.pen(R["r"] - 10, R["b"] - 60, R["l"] + R["w"] * .4, R["b"] - 120)
    check(name, "S Pen (emulated) drag from bottom-right outer edge turns back", spread(pg) == s, spread(pg) - s)
    t.pen(spot[0] - 20, spot[1], spot[0] + 150, spot[1])
    check(name, "S Pen (emulated) over text does not turn", spread(pg) == s)
    pg.evaluate("getSelection().removeAllRanges()")
    pg.mouse.move(R["l"] + 10, R["b"] - 12); pg.mouse.down(); pg.mouse.move(R["l"] + R["w"] * .65, R["b"] - 90, steps=12); pg.mouse.up(); pg.wait_for_timeout(900)
    check(name, "mouse corner drag turns", spread(pg) == s + 1)
    pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(800)
    check(name, "arrow key", spread(pg) == s + 2)
    pg.click("#btnBookPrev"); pg.wait_for_timeout(800)
    check(name, "Previous button", spread(pg) == s + 1)
    check(name, "no leftover turning leaf", pg.evaluate("document.querySelectorAll('.svt').length") == 0)
    frames = pg.evaluate("""async () => { const g = []; let last = performance.now(), on = true; const f = n => { g.push(n - last); last = n; if (on) requestAnimationFrame(f) };
        requestAnimationFrame(f); StudyVaultBook.turnPage(1); await new Promise(r => setTimeout(r, 620)); on = false; g.shift(); g.sort((a, b) => a - b);
        return { frames: g.length, median: +g[g.length >> 1].toFixed(1), worst: +g[g.length - 1].toFixed(1) } }""")
    info["curlFrames"] = frames
    check(name, "curl animates over many frames", frames["frames"] >= 20, frames)
    pg.emulate_media(reduced_motion="reduce")
    s2 = spread(pg); pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(80)
    check(name, "reduced motion turns instantly", spread(pg) == s2 + 1 and pg.evaluate("document.querySelectorAll('.svt').length") == 0)
    pg.emulate_media(reduced_motion="no-preference")

    # ---- image viewer in Book Mode
    key = pg.evaluate("(() => { for (const p of StudyVaultBook.pages()) for (const f of p.frags) { const e = StudyVaultBook.element(f.k); const i = e.querySelector('img'); if (i && f.k !== 'cover' && StudyVaultBook.blocks().find(b => b.k === f.k).type === 'visual') return f.k; } })()")
    pg.evaluate(f"StudyVaultBook.goToKey('{key}')"); pg.wait_for_timeout(500)
    img = pg.evaluate(f"(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector('#bookSpread [data-key=\"{key}\"] img').getBoundingClientRect())")
    before = [spread(pg), pg.evaluate("document.getElementById('bookStatusText').textContent")]
    t.tap(img[0], img[1], 500)
    opened = pg.evaluate("StudyVaultViewer.isOpen()")
    check(name, "tap on a picture opens the viewer", opened)
    view = lambda: pg.evaluate("StudyVaultViewer.state()")
    pg.screenshot(path=str(OUT / f"{name}-viewer.png"), scale="css")
    t.pinch(640, 400, 60, 220)
    k1 = view()["k"]
    check(name, "pinch zooms in", k1 > 2, round(k1, 2))
    x0 = view()["x"]
    t.swipe(800, 420, 560, 360, settle=250)
    check(name, "drag pans the zoomed picture", abs(view()["x"] - x0) > 40, [round(x0), round(view()["x"])])
    check(name, "panning never turns the page", spread(pg) == before[0])
    pg.screenshot(path=str(OUT / f"{name}-viewer-zoomed.png"), scale="css")
    pg.click(".svv [data-svv=fit]"); pg.wait_for_timeout(350)
    check(name, "Fit returns to full view", view()["k"] == 1)
    t.tap(640, 400, 70); t.tap(640, 400, 400)
    check(name, "double-tap zooms", view()["k"] > 2, view())
    t.tap(640, 400, 70); t.tap(640, 400, 400)
    check(name, "double-tap again resets", view()["k"] == 1, view())
    t.pinch(640, 400, 50, 700)
    check(name, "zoom is capped", view()["k"] <= 6.001, view()["k"])
    pg.click(".svv [data-svv=close]"); pg.wait_for_timeout(500)
    after = [spread(pg), pg.evaluate("document.getElementById('bookStatusText').textContent")]
    check(name, "closing returns to the same spread", not pg.evaluate("StudyVaultViewer.isOpen()") and before == after, [before, after])
    t.tap(img[0], img[1], 500); pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
    check(name, "Escape closes the viewer", not pg.evaluate("StudyVaultViewer.isOpen()") and spread(pg) == before[0])

    # ---- in-page controls still work
    if name in ("cost", "om", "macro"):
        sel = {"cost": "[role=button] .sv-info", "om": "button.v-btn", "macro": "button.ai-v-btn"}[name]
        k = pg.evaluate("s => { for (const b of StudyVaultBook.blocks()) if (StudyVaultBook.element(b.k).querySelector(s)) return b.k }", sel)
        pg.evaluate(f"StudyVaultBook.goToKey('{k}')"); pg.wait_for_timeout(500)
        state = f"(() => {{ const e = StudyVaultBook.element('{k}'); return [e.querySelector('[hidden]') ? 1 : 0, e.querySelectorAll('[hidden]').length, e.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')] }})()"
        b0 = pg.evaluate(state)
        pg.click(f"#bookSpread [data-key='{k}'] {sel.split()[-1]}"); pg.wait_for_timeout(900)
        b1 = pg.evaluate(state)
        shown = pg.evaluate(f"!!document.querySelector(\"#bookSpread [data-key='{k}'] [aria-expanded=true]\")")
        check(name, "picture explanation opens from its small button", b0 != b1 and shown and not pg.evaluate("StudyVaultViewer.isOpen()"), [b0, b1])
        pg.screenshot(path=str(OUT / f"{name}-explain.png"), scale="css")
        pg.click(f"#bookSpread [data-key='{k}'] {sel.split()[-1]}"); pg.wait_for_timeout(900)
        check(name, "and closes again", pg.evaluate(state) == b0, pg.evaluate(state))
    if name == "macro":
        k = pg.evaluate("StudyVaultBook.blocks().find(b => StudyVaultBook.element(b.k).matches('.selfcheck-box') || StudyVaultBook.element(b.k).querySelector('.selfcheck-item input'))?.k")
        pg.evaluate(f"StudyVaultBook.goToKey('{k}')"); pg.wait_for_timeout(500)
        pg.click(f"#bookSpread [data-key='{k}'] input[type=checkbox]"); pg.wait_for_timeout(700)
        ok = pg.evaluate(f"StudyVaultBook.element('{k}').querySelector('input').checked")
        shown = pg.evaluate(f"document.querySelector(\"#bookSpread [data-key='{k}'] input\")?.checked")
        check(name, "mastery checklist ticks from the book page", ok and shown, [ok, shown])
        pg.click(f"#bookSpread [data-key='{k}'] input[type=checkbox]"); pg.wait_for_timeout(500)
    if name == "om":
        k = pg.evaluate("StudyVaultBook.blocks().find(b => StudyVaultBook.element(b.k).querySelector('[data-open-lab]'))?.k")
        pg.evaluate(f"StudyVaultBook.goToKey('{k}')"); pg.wait_for_timeout(500)
        pg.click(f"#bookSpread [data-key='{k}'] [data-open-lab]"); pg.wait_for_timeout(900)
        lab = "(() => { const l = document.getElementById('memory-lab-overlay'); const s = getComputedStyle(l); return s.display !== 'none' && s.visibility !== 'hidden' && l.getBoundingClientRect().height > 200 })()"
        check(name, "study button on the page opens the Memory Lab", pg.evaluate(lab))
        pg.screenshot(path=str(OUT / f"{name}-lab.png"), scale="css")
        pg.evaluate("document.getElementById('btn-lab-close').click()"); pg.wait_for_timeout(600)
        check(name, "Memory Lab closes back to the book", not pg.evaluate(lab))
        pg.click("#btn-toc-toggle"); pg.wait_for_timeout(400)
        vis = pg.evaluate("document.querySelector('.toc-sidebar').getBoundingClientRect().width > 100 && getComputedStyle(document.querySelector('.toc-sidebar')).display !== 'none'")
        pg.evaluate("document.querySelectorAll('.toc-sidebar a, .toc-sidebar button')[8].click()"); pg.wait_for_timeout(800)
        check(name, "contents rail opens on request and navigates the book", vis)

    # ---- reading position through settings and rotation
    blocks = pg.evaluate("StudyVaultBook.blocks()")
    pool = [b for b in blocks if b["type"] == "text" and b["n"] > 90]
    tgt = pool[len(pool) // 2]
    pg.evaluate(f"StudyVaultBook.goToAnchor('{tgt['k']}', {tgt['n'] // 2})")
    here = lambda: pg.evaluate(f"!!document.querySelector(\"#bookSpread [data-key='{tgt['k']}']\") && StudyVaultBook.anchor().k === '{tgt['k']}'")
    results = []
    for label, js in (("13px", "StudyVaultSettings.update({fontSize:13})"), ("22px", "StudyVaultSettings.update({fontSize:22})"),
                      ("handwriting", "StudyVaultSettings.update({fontSize:18, hwEnabled:true, hwStyle:'notebook'})"),
                      ("relaxed", "StudyVaultSettings.update({hwEnabled:false, bookDensity:'relaxed'})"), ("balanced", "StudyVaultSettings.update({bookDensity:'balanced'})")):
        n0 = pg.evaluate("StudyVaultBook.pages().length")
        pg.evaluate(js); wait_ready(pg)
        results.append((label, here(), n0, pg.evaluate("StudyVaultBook.pages().length")))
    check(name, "position kept through size, handwriting and density", all(r[1] for r in results), results)
    check(name, "font size really re-paginates", results[0][3] < results[0][2] and results[1][3] > results[0][3], results[:2])
    pg.set_viewport_size({"width": 800, "height": 1200}); pg.wait_for_timeout(700); wait_ready(pg)
    check(name, "portrait: one page, position kept", pg.evaluate("document.getElementById('bookReaderShell').dataset.layout") == "single" and here())
    pg.screenshot(path=str(OUT / f"{name}-portrait.png"), scale="css")
    R2 = pg.evaluate("(r => [r.left, r.right, r.top, r.height])(document.getElementById('bookSpread').getBoundingClientRect())")
    s = spread(pg)
    t.swipe(R2[1] - 120, R2[2] + R2[3] * .5, R2[1] - 16, R2[2] + R2[3] * .5, shot=f"{name}-portrait-curl.png")
    check(name, "portrait: swipe forward", spread(pg) == s + 1)
    t.swipe(R2[1] - 80, R2[2] + R2[3] * .5, R2[0] + 120, R2[2] + R2[3] * .5)
    check(name, "portrait: swipe back", spread(pg) == s)
    pg.evaluate(f"StudyVaultBook.goToAnchor('{tgt['k']}', {tgt['n'] // 2})")   # swiping moved the reading position
    pg.set_viewport_size({"width": 1280, "height": 800}); pg.wait_for_timeout(700); wait_ready(pg)
    check(name, "back to landscape, position kept", here())

    # ---- Focus Mode in Book Mode
    status = pg.evaluate("document.getElementById('bookStatusText').textContent")
    pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(400)
    pg.click("#svForestModal [data-sv-min='25']"); pg.click("#svBtnBeginFocus"); pg.wait_for_timeout(900); wait_ready(pg)
    chrome = pg.evaluate(CHROME)
    check(name, "Focus: nothing but the pages is visible", chrome == [], chrome)
    check(name, "Focus: still two pages, anchored", pg.evaluate("document.getElementById('bookReaderShell').dataset.layout") == "double" and here())
    info["focusBinding"] = pg.evaluate("(r => [Math.round(r.width), Math.round(r.height)])(document.querySelector('#svReaderRoot .book-binding').getBoundingClientRect())")
    check(name, "Focus: book uses the whole screen", info["focusBinding"][1] >= 780, info["focusBinding"])
    pg.screenshot(path=str(OUT / f"{name}-focus.png"), scale="css")
    s = spread(pg); t.swipe(1090, 380, 1230, 380)
    check(name, "Focus: swiping still turns", spread(pg) == s + 1)
    t.swipe(260, 380, 140, 380)
    # the clock is wall-time based: jump it forward and wake the page as a throttled tab would
    pg.evaluate("window.__now = Date.now.bind(Date); const off = 10 * 60000; Date.now = () => window.__now() + off")
    r = pg.evaluate("StudyVaultForest.getState().remainingMs")
    check(name, "Focus: timer follows the wall clock", 14 * 60000 < r < 15.1 * 60000, r)
    pg.evaluate("Date.now = () => window.__now() + 26 * 60000; window.dispatchEvent(new Event('focus'))"); pg.wait_for_timeout(3200)
    edge = pg.evaluate("(() => { const e = document.getElementById('svFocusEdge'); const s = getComputedStyle(e); return [!e.hidden, s.display, s.pointerEvents, s.boxShadow.slice(0, 40)] })()")
    check(name, "Focus: green edge appears at the end", edge[0] and edge[1] != "none" and edge[2] == "none", edge)
    check(name, "Focus: no completion dialog or controls", pg.evaluate(CHROME) == [] and pg.evaluate("!document.querySelector('.sv-complete-card:not([hidden])') && document.querySelector('.sv-forest-backdrop').hidden"))
    pg.screenshot(path=str(OUT / f"{name}-focus-done.png"), scale="css")
    pg.wait_for_timeout(1500)
    check(name, "Focus: green edge stays", pg.evaluate("!document.getElementById('svFocusEdge').hidden"))
    pg.evaluate("Date.now = window.__now")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(900); wait_ready(pg)
    check(name, "Focus: Escape leaves, edge gone, book and spread restored",
          pg.evaluate("!document.documentElement.hasAttribute('data-sv-focus') && document.getElementById('svFocusEdge').hidden && document.body.classList.contains('book-mode-active')")
          and pg.evaluate("document.getElementById('bookStatusText').textContent") == status, [status, pg.evaluate("document.getElementById('bookStatusText').textContent")])
    pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(300)
    msg = pg.evaluate("document.getElementById('svSessionText').textContent")
    check(name, "Focus setup reports the finished session", "finished" in msg, msg)
    pg.click("#svBtnBeginFocus"); pg.wait_for_timeout(900)
    pg.wait_for_timeout(1500); t.hold([(500, 400), (760, 420)], 1200)
    check(name, "Focus: two-finger hold leaves", not pg.evaluate("document.documentElement.hasAttribute('data-sv-focus')"))
    pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(300)
    msg = pg.evaluate("document.getElementById('svSessionText').textContent")
    check(name, "leaving pauses and keeps the remaining time", "paused" in msg and "24:" in msg, msg)
    pg.click("#svBtnBeginFocus"); pg.wait_for_timeout(900)
    t.hold([(1262, 16)], 1500)
    check(name, "Focus: corner hold leaves", not pg.evaluate("document.documentElement.hasAttribute('data-sv-focus')"))
    wait_ready(pg)

    # ---- Scroll Mode: zoom and focus keep the position
    pg.evaluate(f"StudyVaultBook.goToKey('{key}')"); pg.wait_for_timeout(300)
    pg.evaluate("StudyVaultBook.setMode('scroll')"); pg.wait_for_timeout(900)
    pg.evaluate(f"(e => window.scrollTo({{top: e.getBoundingClientRect().top + scrollY - 160, behavior: 'instant'}}))(StudyVaultBook.element('{key}'))"); pg.wait_for_timeout(700)
    y0 = pg.evaluate("scrollY")
    spot = pg.evaluate(f"(r => [r.left + r.width / 2, r.top + Math.min(r.height / 2, 120)])(StudyVaultBook.element('{key}').querySelector('img').getBoundingClientRect())")
    t.tap(spot[0], spot[1], 600)
    if not pg.evaluate("StudyVaultViewer.isOpen()"):
        pg.screenshot(path=str(OUT / f"{name}-dbg.png"), scale="css")
        print("DBG", spot, y0, pg.evaluate(f"(e=>e&&(e.tagName+'.'+e.className+'#'+e.id))(document.elementFromPoint({spot[0]},{spot[1]}))"), pg.evaluate("[document.body.className, document.documentElement.getAttribute('data-sv-focus'), StudyVaultBook.isBook(), String(getSelection()).length]"))
    check(name, "Scroll Mode: tap opens the viewer", pg.evaluate("StudyVaultViewer.isOpen()"))
    t.pinch(640, 400, 60, 200); pg.click(".svv [data-svv=close]"); pg.wait_for_timeout(600)
    check(name, "Scroll Mode: closing keeps the scroll position", abs(pg.evaluate("scrollY") - y0) <= 2, [y0, pg.evaluate("scrollY")])
    pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(300); pg.click("#svBtnBeginFocus"); pg.wait_for_timeout(1000)
    chrome = pg.evaluate(CHROME)
    check(name, "Scroll Mode Focus: no website controls visible", chrome == [], chrome)
    pg.screenshot(path=str(OUT / f"{name}-focus-scroll.png"), scale="css")
    top = pg.evaluate(f"Math.round(StudyVaultBook.element('{key}').getBoundingClientRect().top)")
    check(name, "Scroll Mode Focus: same passage on screen", -300 < top < 400, top)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(1000)
    check(name, "Scroll Mode Focus: exact position restored", abs(pg.evaluate("scrollY") - y0) <= 3, [y0, pg.evaluate("scrollY")])
    focus_btn = {"cost": "#btnFocus", "om": "#btn-focus-toggle", "macro": "#btnFocus"}.get(name)
    if focus_btn:
        pg.evaluate(f"document.querySelector('{focus_btn}').click()"); pg.wait_for_timeout(500)
        check(name, "the subject's own Focus button opens Forest Focus", pg.evaluate("!!document.querySelector('.sv-forest-backdrop') && !document.querySelector('.sv-forest-backdrop').hidden"))
        pg.keyboard.press("Escape")
    check(name, "no script errors", not errors, errors[:5])
    ctx.close()


def real_minute(browser):
    ctx, pg, errors = new_page(browser)
    open_book(pg, BASE + SUBJECTS["om"])
    pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(300)
    pg.fill("#svCustomMinInp", "1"); pg.click("#svBtnBeginFocus")
    t = time.time()
    pg.wait_for_function("!document.getElementById('svFocusEdge').hidden", timeout=80000)
    took = time.time() - t
    check("om", "a real one-minute session ends on time with no clock tricks", 58 < took < 64, round(took, 1))
    ctx.close()


def future(browser):
    """Copies the template, gives it content, and checks the shared reader attaches with no new code."""
    d = ROOT / "subjects/_reader_selftest"
    d.mkdir(exist_ok=True)
    try:
        html = (ROOT / "subjects/_template/future-subject-adapter.html").read_text(encoding="utf-8")
        img = (ROOT / "assets/images/forest/canopy.jpg").as_uri()
        paras = "".join(f"<p>Paragraph {i}. A longer sample sentence about demand, supply and capacity that wraps across a couple of lines on a page.</p>" for i in range(60))
        html = html.replace('<div class="chapter-body">', f'<div class="chapter-body"><figure><img src="../../assets/images/forest/canopy.jpg" alt="Canopy"></figure>{paras}', 1)
        (d / "index.html").write_text(html.replace("subject-04", "subject-selftest"), encoding="utf-8")
        ctx, pg, errors = new_page(browser)
        pg.goto(BASE + "subjects/_reader_selftest/index.html"); pg.wait_for_function("!!window.StudyVaultBook", timeout=30000)
        pg.evaluate("StudyVaultSettings.update({readingMode:'book'})"); wait_ready(pg)
        n = pg.evaluate("StudyVaultBook.pages().length")
        check("future", "template subject paginates with no subject code", n >= 3, n)
        ret = pg.evaluate(RETENTION)
        check("future", "all its blocks retained", ret["n"] == 0, ret)
        t = Touch(ctx, pg)
        t.swipe(1090, 360, 1230, 360)
        check("future", "swipe turns", spread(pg) == 1)
        t.tap(14, 420, 900)
        check("future", "edge tap goes back", spread(pg) == 0)
        pg.evaluate("StudyVaultBook.goToKey(StudyVaultBook.blocks().find(b => b.type === 'visual').k)"); pg.wait_for_timeout(500)
        c = pg.evaluate("(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector('#bookSpread figure img').getBoundingClientRect())")
        t.tap(c[0], c[1], 500)
        check("future", "image viewer opens", pg.evaluate("StudyVaultViewer.isOpen()"))
        pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
        pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(300); pg.click("#svBtnBeginFocus"); pg.wait_for_timeout(900); wait_ready(pg)
        check("future", "Focus Mode shows only the pages", pg.evaluate(CHROME) == [], pg.evaluate(CHROME))
        pg.keyboard.press("Escape")
        check("future", "no script errors", not errors, errors[:5])
        ctx.close()
    finally:
        shutil.rmtree(d, ignore_errors=True)


def layouts(browser):
    for label, w, h, dpr in (("tab-browser", 1280, 690, 2), ("tab-1.75", 1463, 914, 1.75), ("desktop", 1920, 960, 1), ("phone", 390, 780, 3)):
        for name, rel in SUBJECTS.items():
            ctx, pg, errors = new_page(browser, w, h, dpr, w != 1920)
            open_book(pg, BASE + rel)
            ret = pg.evaluate(RETENTION)
            txt = pg.evaluate(RENDERED)
            pg.evaluate("StudyVaultBook.jumpToPage(15)"); pg.wait_for_timeout(300)
            pg.screenshot(path=str(OUT / f"layout-{label}-{name}.png"), scale="css")
            lay = pg.evaluate("document.getElementById('bookReaderShell').dataset.layout")
            bind = pg.evaluate("(r => [Math.round(r.width), Math.round(r.height)])(document.querySelector('#svReaderRoot .book-binding').getBoundingClientRect())")
            pages = pg.evaluate("StudyVaultBook.pages()")
            ok = ret["n"] == 0 and txt["badCount"] == 0 and txt["overCount"] == 0 and not errors and lay == ("single" if w < h or w < 900 else "double")
            check(name, f"{label} {w}x{h}: layout, retention, no clipping", ok,
                  {"layout": lay, "binding": bind, "pages": len(pages), "fill": round(statistics.mean([p['u'] for p in pages]), 3), "ret": ret["n"], "text": txt["bad"], "over": txt["over"][:4], "scrollable": txt["scrollable"], "err": errors[:2]})
            ctx.close()


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    for name, rel in SUBJECTS.items():
        if name in ONLY:
            try:
                interactions(browser, name, BASE + rel)
            except Exception as e:
                check(name, "suite completed", False, str(e)[:600])
    if "future" in ONLY:
        try:
            future(browser)
        except Exception as e:
            check("future", "suite completed", False, str(e)[:600])
    if "om" in ONLY:
        real_minute(browser)
    if "layouts" in ONLY:
        layouts(browser)
    browser.close()

report["passed"] = sum(c["ok"] for c in report["checks"])
report["total"] = len(report["checks"])
(OUT / "results.json").write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")
print(report["passed"], "/", report["total"])
print(json.dumps({k: {x: y for x, y in v.items() if x not in ("retention", "rendered")} for k, v in report["subjects"].items()}))
