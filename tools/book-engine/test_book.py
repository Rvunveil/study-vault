"""End-to-end checks for Book Engine v2.   python tools/book-engine/test_book.py <output-dir>

Runs in desktop Chrome with emulated Galaxy Tab S9 FE+ viewports. Emulation, not a physical device.
"""
import json
import pathlib
import statistics
import sys
import time

from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")
ROOT = pathlib.Path(__file__).resolve().parents[2]
URL = (ROOT / "subjects/cost-management/Executive_Costing_Journal.html").as_uri()
OUT = pathlib.Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
report = {"viewports": {}, "checks": []}


def check(name, ok, detail=""):
    report["checks"].append({"name": name, "ok": bool(ok), "detail": str(detail)})
    print(("PASS " if ok else "FAIL ") + name + ("  " + str(detail) if detail else ""))


def wait_full(pg, timeout=120000):
    pg.wait_for_timeout(450)
    pg.wait_for_function("StudyVaultBookEngine.ready()", timeout=timeout)


def timed(pg, js):
    t = time.time()
    pg.evaluate(js)
    pg.wait_for_timeout(200)
    pg.wait_for_function("StudyVaultBookEngine.ready()", timeout=120000)
    return round((time.time() - t) * 1000)


# Every unit of every block must appear on exactly one page, in order.
RETENTION = """() => {
  const blocks = StudyVaultBookEngine.blocks(), pages = StudyVaultBookEngine.pages();
  const at = new Map(blocks.map((b, i) => [b.k, i]));
  let last = -1, end = 0, problems = [];
  const seen = new Set();
  for (const p of pages) for (const f of p.frags) {
    const i = at.get(f.k), b = blocks[i];
    if (i === last) { if (f.s !== end) problems.push('gap ' + f.k); }
    else {
      if (last >= 0 && end !== blocks[last].n) problems.push('short ' + blocks[last].k);
      if (f.s !== 0) problems.push('start ' + f.k);
      for (let j = last + 1; j < i; j++) if (blocks[j].type !== 'hr') problems.push('missing ' + blocks[j].k);
      if (i < last) problems.push('order ' + f.k);
    }
    last = i; end = f.e; seen.add(f.k);
  }
  if (end !== blocks[last].n || last !== blocks.length - 1) problems.push('tail');
  const total = blocks.filter(b => b.type !== 'hr').reduce((a, b) => a + b.len, 0);
  const kept = blocks.filter(b => b.type !== 'hr' && seen.has(b.k)).reduce((a, b) => a + b.len, 0);
  return { blocks: blocks.filter(b => b.type !== 'hr').length, kept: kept / total, problems: problems.slice(0, 10), n: problems.length };
}"""

# Text actually rendered on the pages, compared character-for-character with the source blocks.
RENDERED_TEXT = """() => {
  const per = document.getElementById('bookReaderShell').dataset.layout === 'double' ? 2 : 1;
  const n = StudyVaultBookEngine.pages().length, got = new Map(), over = [];
  for (let i = 1; i <= n; i += per) {
    jumpToBookPage(i);
    for (const id of per === 2 ? ['bookLeftFlow', 'bookRightFlow'] : ['bookLeftFlow']) {
      const f = document.getElementById(id), R = f.getBoundingClientRect();
      let bottom = R.top, wide = 0;
      [...f.children].forEach(c => {
        if (!c.dataset.key) return;
        bottom = Math.max(bottom, c.getBoundingClientRect().bottom);
        const list = got.get(c.dataset.key) || [];
        if (c.matches('.table-wrap')) list.push([...c.querySelectorAll('tbody tr')].map(r => r.textContent).join(''));
        else list.push(c.textContent);
        got.set(c.dataset.key, list);
      });
      f.querySelectorAll('.formula-panel, .table-wrap table, .katex-display > .katex, img, .svg-scroll > svg').forEach(e => {
        const r = e.getBoundingClientRect();
        if (r.width) wide = Math.max(wide, r.right - R.right, R.left - r.left);
      });
      if (bottom - R.bottom > 2 || wide > 2) over.push({ page: i, over: Math.round(bottom - R.bottom), wide: Math.round(wide) });
    }
  }
  const norm = s => s.replace(/\\s+/g, '');
  let chars = 0, same = 0; const bad = [];
  document.querySelectorAll('[data-book-key]').forEach(o => {
    if (o.tagName === 'HR') return;
    const want = norm(o.matches('.table-wrap') ? [...o.querySelectorAll('tbody tr')].map(r => r.textContent).join('') : o.textContent);
    const have = norm((got.get(o.dataset.bookKey) || []).join(''));
    chars += want.length;
    if (want === have) same += want.length; else bad.push(o.dataset.bookKey);
  });
  jumpToBookPage(1);
  return { chars, ratio: same / chars, bad: bad.slice(0, 8), badCount: bad.length, overflow: over.slice(0, 10), overflowCount: over.length };
}"""


def summarise(pages):
    u = [p["u"] for p in pages]
    return {"pages": len(u), "mean": round(statistics.mean(u), 3), "median": round(statistics.median(u), 3),
            "under45": sum(v < .45 for v in u), "under50": sum(v < .50 for v in u), "atLeast65": sum(v >= .65 for v in u)}


VIEWPORTS = [("tab-landscape-fullscreen", 1280, 800, 2), ("tab-landscape-browser", 1280, 700, 2),
             ("tab-landscape-dpr1.75", 1463, 840, 1.75), ("tab-portrait", 800, 1200, 2), ("desktop", 1920, 960, 1)]

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=["--enable-precise-memory-info"])
    for name, w, h, dpr in VIEWPORTS:
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dpr, has_touch=name.startswith("tab"))
        pg = ctx.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
        pg.goto(URL)
        pg.wait_for_timeout(1200)
        t = time.time()
        pg.evaluate("setReadingMode('book')")
        pg.wait_for_function("document.documentElement.getAttribute('data-book-ready') === 'true'", timeout=60000)
        first = round((time.time() - t) * 1000)
        wait_full(pg)
        full = round((time.time() - t) * 1000)
        info = pg.evaluate("({layout: document.getElementById('bookReaderShell').dataset.layout, box: StudyVaultBookEngine.box(), "
                           "binding: (r => [Math.round(r.width), Math.round(r.height)])(document.querySelector('#bookReaderShell .book-binding').getBoundingClientRect()), "
                           "dpr: devicePixelRatio, vv: [visualViewport.width, visualViewport.height]})")
        v = {"viewport": [w, h, dpr], **info, "firstSpreadMs": first, "fullBookMs": full, **summarise(pg.evaluate("StudyVaultBookEngine.pages()"))}
        v["screenShare"] = round(info["binding"][0] * info["binding"][1] / (w * h), 3)
        ret = pg.evaluate(RETENTION)
        txt = pg.evaluate(RENDERED_TEXT)
        v["retention"] = ret
        v["renderedText"] = txt
        report["viewports"][name] = v
        want = "single" if h > w else "double"
        check(f"{name}: {want}-page layout", info["layout"] == want, info["layout"])
        check(f"{name}: every block paginated once, in order", ret["n"] == 0, ret)
        check(f"{name}: rendered text identical to source", txt["badCount"] == 0, f"{txt['ratio']:.5f} {txt['bad']}")
        check(f"{name}: no clipped or over-wide pages", txt["overflowCount"] == 0, txt["overflow"])
        for label, num in (("p1", 1), ("p13", 13), ("p121", 121)):
            pg.evaluate(f"jumpToBookPage({num})")
            pg.wait_for_timeout(250)
            pg.screenshot(path=str(OUT / f"{name}-{label}.png"), scale="css")
        check(f"{name}: no console errors", not errors, errors[:4])
        print(json.dumps({k: v[k] for k in v if k not in ("retention", "renderedText")}))
        ctx.close()

    # ---------------- behaviour on the primary device size
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=2, has_touch=True)
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(1200)
    pg.evaluate("setReadingMode('book')")
    wait_full(pg)
    cdp = ctx.new_cdp_session(pg)
    perf = report["perf"] = {}

    visible = """k => !!document.querySelector(`#bookSpread .book-page-flow [data-key="${k}"]`)"""
    blocks = pg.evaluate("StudyVaultBookEngine.blocks()")
    long_text = [b for b in blocks if b["type"] == "text" and b["c"] == 3 and b["n"] > 200]
    target = long_text[len(long_text) // 2] if long_text else [b for b in blocks if b["type"] == "text" and b["c"] == 3][100]
    offset = target["n"] // 2
    pg.evaluate(f"StudyVaultBookEngine.goToAnchor('{target['k']}', {offset})")
    start_page = pg.evaluate("document.getElementById('bookStatusText').textContent")
    sentence = pg.evaluate(f"document.querySelector('[data-book-key=\"{target['k']}\"]').textContent.slice({offset}, {offset + 30})")

    def anchored(label):
        a = pg.evaluate("StudyVaultBookEngine.anchor()")
        shown = pg.evaluate(f"(s => document.getElementById('bookSpread').textContent.replace(/\\s+/g,'').includes(s.replace(/\\s+/g,'').slice(0,10)))({json.dumps(sentence)})")
        check(f"position kept: {label}", a["k"] == target["k"] and pg.evaluate(visible, target["k"]) and shown,
              pg.evaluate("document.getElementById('bookStatusText').textContent"))

    steps = [
        ("font 13px", "StudyVaultSettings.update({fontSize: 13})"),
        ("font 17px", "StudyVaultSettings.update({fontSize: 17})"),
        ("font 26px", "StudyVaultSettings.update({fontSize: 26})"),
        ("font 11px", "StudyVaultSettings.update({fontSize: 11})"),
        ("font 18px", "StudyVaultSettings.update({fontSize: 18})"),
        ("handwriting focus", "StudyVaultSettings.update({hwEnabled: true, hwStyle: 'focus'})"),
        ("handwriting notebook", "StudyVaultSettings.update({hwStyle: 'notebook'})"),
        ("handwriting studygram", "StudyVaultSettings.update({hwStyle: 'studygram'})"),
        ("handwriting off", "StudyVaultSettings.update({hwEnabled: false})"),
        ("density compact", "setBookDensity('compact')"),
        ("density relaxed", "setBookDensity('relaxed')"),
        ("density balanced", "setBookDensity('balanced')"),
        ("large images", "StudyVaultSettings.update({imgSizePreset: 'large'})"),
        ("wide margins and gutter", "StudyVaultSettings.update({marginInner: 44, marginOuter: 40, gutterWidth: 48})"),
        ("headings, formulas, tables", "StudyVaultSettings.update({headingScale: 1.2, formulaScale: 1.2, tableFontScale: 1.15, paragraphSpacing: 1.3})"),
        ("headers and footers hidden", "StudyVaultSettings.update({showBookHeaders: false, showBookFooters: false})"),
    ]
    for label, js in steps:
        before = pg.evaluate("StudyVaultBookEngine.pages().length")
        ms = timed(pg, js)
        perf[label] = {"ms": ms, "composeMs": pg.evaluate("StudyVaultBookEngine.stats.composeMs"),
                       "firstSpreadMs": pg.evaluate("StudyVaultBookEngine.stats.firstSpreadMs"),
                       "pages": [before, pg.evaluate("StudyVaultBookEngine.pages().length")]}
        anchored(label)
    pg.evaluate("StudyVaultSettings.reset()")
    pg.wait_for_timeout(400)
    pg.evaluate("setReadingMode('book')")
    wait_full(pg)
    check("reset to defaults restores page position", pg.evaluate("document.getElementById('bookStatusText').textContent") == start_page,
          [start_page, pg.evaluate("document.getElementById('bookStatusText').textContent")])
    perf["theme change (no repagination)"] = {"ms": timed(pg, "toggleTheme()")}
    pg.evaluate("toggleTheme()")

    pg.set_viewport_size({"width": 800, "height": 1200})
    t = time.time(); pg.wait_for_timeout(600); wait_full(pg)
    perf["rotate to portrait"] = {"ms": round((time.time() - t) * 1000), "composeMs": pg.evaluate("StudyVaultBookEngine.stats.composeMs")}
    check("rotation to portrait gives one page", pg.evaluate("document.getElementById('bookReaderShell').dataset.layout") == "single")
    anchored("portrait")
    pg.set_viewport_size({"width": 1280, "height": 800})
    t = time.time(); pg.wait_for_timeout(600); wait_full(pg)
    perf["rotate back (cached)"] = {"ms": round((time.time() - t) * 1000), "cacheHit": pg.evaluate("StudyVaultBookEngine.stats.cacheHit")}
    anchored("landscape again")

    pg.evaluate("openLab('formulas', 3)"); pg.wait_for_timeout(300); pg.evaluate("closeLab()"); pg.wait_for_timeout(300)
    anchored("after Formula Lab")
    pg.evaluate("openLab('quizzes', 3)"); pg.wait_for_timeout(300)
    quiz = pg.evaluate("(() => { const b = document.querySelector('#labOverlay .quiz-option-btn'); if (b) b.click(); return !!b; })()")
    pg.evaluate("closeLab()"); pg.wait_for_timeout(300)
    check("quiz can be answered from Book Mode", quiz)
    anchored("after a quiz")
    pg.evaluate("openLab('search')"); pg.wait_for_timeout(200)
    pg.evaluate("runFullSearch('contribution')")
    hits = pg.evaluate("document.querySelectorAll('#labSearchResults .formula-lab-card').length")
    check("full-document search works in Book Mode", hits > 5, hits)
    pg.evaluate("document.querySelector('#labSearchResults .formula-lab-card').click()"); pg.wait_for_timeout(300)
    check("search result opens a book page", pg.evaluate("document.querySelectorAll('#bookSpread .flash-highlight').length") >= 1)
    pg.evaluate(f"StudyVaultBookEngine.goToAnchor('{target['k']}', {offset})")

    pg.evaluate("setReadingMode('scroll')"); pg.wait_for_timeout(500)
    top = pg.evaluate(f"Math.round(document.querySelector('[data-book-key=\"{target['k']}\"]').getBoundingClientRect().top)")
    check("book to scroll lands on the same paragraph", -400 < top < 200, top)
    check("scroll mode content is intact", pg.evaluate("document.querySelectorAll('.chapter-body > *').length") > 4000)
    pg.evaluate("setReadingMode('book')"); wait_full(pg)
    check("scroll to book returns to the same paragraph", pg.evaluate(visible, target["k"]))

    pg.evaluate("StudyVaultForest.open()"); pg.wait_for_timeout(500)
    began = pg.evaluate("(() => { const b = document.querySelector('.sv-forest-begin'); if (b) b.click(); return !!b; })()")
    pg.wait_for_timeout(1200); wait_full(pg)
    check("Forest Focus starts over Book Mode", began and pg.evaluate("document.documentElement.getAttribute('data-sv-focus')") == "active")
    anchored("inside Focus")
    pg.screenshot(path=str(OUT / "focus-book.png"), scale="css")
    pg.evaluate("(() => { const b=[...document.querySelectorAll('.sv-focus-hud button')].find(x=>/exit/i.test(x.textContent + x.getAttribute('aria-label'))); if(b) b.click(); })()")
    pg.wait_for_timeout(1200); wait_full(pg)
    check("Forest Focus exits", pg.evaluate("document.documentElement.getAttribute('data-sv-focus')") != "active")
    anchored("after Focus")

    # turning: keyboard, buttons, edge, touch swipe
    s0 = pg.evaluate("StudyVaultBookEngine.spread()")
    pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(650)
    check("arrow key turns forward", pg.evaluate("StudyVaultBookEngine.spread()") == s0 + 1)
    pg.keyboard.press("ArrowLeft"); pg.wait_for_timeout(650)
    check("arrow key turns back", pg.evaluate("StudyVaultBookEngine.spread()") == s0)
    pg.mouse.click(1262, 400); pg.wait_for_timeout(650)
    check("page-edge tap turns forward", pg.evaluate("StudyVaultBookEngine.spread()") == s0 + 1)

    def swipe(x0, x1, y, hold=False, mid_shot=None):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x0, "y": y}]})
        if hold:
            pg.wait_for_timeout(750)
        for i in range(1, 13):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x0 + (x1 - x0) * i / 12, "y": y}]})
            pg.wait_for_timeout(16)
            if i == 6 and mid_shot:
                pg.screenshot(path=str(OUT / mid_shot), scale="css")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        pg.wait_for_timeout(700)

    s1 = pg.evaluate("StudyVaultBookEngine.spread()")
    swipe(1050, 400, 420, mid_shot="turn-mid.png")
    check("finger swipe turns forward", pg.evaluate("StudyVaultBookEngine.spread()") == s1 + 1, pg.evaluate("StudyVaultBookEngine.spread()") - s1)
    swipe(250, 900, 420)
    check("finger swipe turns back", pg.evaluate("StudyVaultBookEngine.spread()") == s1)
    swipe(900, 850, 420)
    check("short drag falls back", pg.evaluate("StudyVaultBookEngine.spread()") == s1)
    check("no leftover turning leaf", pg.evaluate("document.querySelectorAll('.bk-leaf').length") == 0)
    pg.evaluate(f"StudyVaultBookEngine.goToAnchor('{target['k']}', 0)")
    s1 = pg.evaluate("StudyVaultBookEngine.spread()")
    sel = pg.evaluate("(() => { const p = document.querySelector('#bookSpread .book-page-flow p');const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString().length; })()")
    swipe(1050, 400, 420)
    check("swipe does not turn while text is selected", sel > 0 and pg.evaluate("StudyVaultBookEngine.spread()") == s1)
    pg.evaluate("getSelection().removeAllRanges()")
    box = pg.evaluate("(r => [r.x, r.y, r.width])(document.querySelector('#bookSpread .book-page-flow p').getBoundingClientRect())")
    pg.mouse.move(box[0] + 4, box[1] + 10); pg.mouse.down(); pg.mouse.move(box[0] + 220, box[1] + 10, steps=8); pg.mouse.up()
    pg.wait_for_timeout(300)
    check("pointer drag selects text", pg.evaluate("getSelection().toString().length") > 5 and pg.evaluate("StudyVaultBookEngine.spread()") == s1)
    pg.evaluate("getSelection().removeAllRanges()")

    t = pg.evaluate("""async () => { const out = []; for (let i = 0; i < 20; i++) { const a = performance.now(); turnPage(1);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); out.push(performance.now() - a); await new Promise(r => setTimeout(r, 480)); }
        out.sort((a, b) => a - b); return { median: out[10], max: out[19] }; }""")
    perf["turn: input to second frame ms"] = {k: round(v, 1) for k, v in t.items()}
    frames = pg.evaluate("""async () => { const gaps = []; let last = performance.now(), run = true;
        const f = n => { gaps.push(n - last); last = n; if (run) requestAnimationFrame(f); }; requestAnimationFrame(f);
        turnPage(1); await new Promise(r => setTimeout(r, 450)); run = false; gaps.shift(); gaps.sort((a, b) => a - b);
        return { frames: gaps.length, medianGap: gaps[gaps.length >> 1], worstGap: gaps[gaps.length - 1] }; }""")
    perf["turn animation frames (headless)"] = {k: round(v, 1) for k, v in frames.items()}

    # in-page controls
    def blocks_of(sel_):
        return pg.evaluate(f"[...document.querySelectorAll('.chapter-body > {sel_}')].map(e => e.dataset.bookKey)")

    vis = blocks_of(".ai-visual-card")[0]
    pg.evaluate(f"StudyVaultBookEngine.goToAnchor('{vis}', 0)"); pg.wait_for_timeout(200)
    img = f"#bookSpread [data-key='{vis}'] [role=button]"
    pg.click(img); pg.wait_for_timeout(900)
    opened = pg.evaluate(f"(() => {{ const e = document.querySelector(\"#bookSpread [data-key='{vis}'] .v-explanation\"); return !!e && !e.hidden && e.getBoundingClientRect().height > 0; }})()")
    check("tapping an AI image opens its explanation on the page", opened)
    pg.screenshot(path=str(OUT / "ai-open.png"), scale="css")
    fit = pg.evaluate("[...document.querySelectorAll('#bookSpread .book-page-flow')].every(f => f.scrollHeight <= f.clientHeight + 3 || f.classList.contains('bk-scrollable'))")
    check("page recomposes around the open explanation", fit)
    pg.click(img); pg.wait_for_timeout(900)
    check("tapping again closes it", pg.evaluate(f"document.querySelector(\"#bookSpread [data-key='{vis}'] .v-explanation\").hidden"))
    hook = blocks_of(".ai-study-hook")[0]
    pg.evaluate(f"StudyVaultBookEngine.goToAnchor('{hook}', 0)"); pg.wait_for_timeout(200)
    pg.click(f"#bookSpread [data-key='{hook}'] .ai-hook-btn"); pg.wait_for_timeout(900)
    check("Practise / Recall opens inline", pg.evaluate(f"!document.querySelector(\"#bookSpread [data-key='{hook}'] .ai-hook-body\").hidden"))
    pg.click(f"#bookSpread [data-key='{hook}'] .quiz-option-btn"); pg.wait_for_timeout(900)
    check("inline quiz answers", pg.evaluate(f"document.querySelectorAll(\"#bookSpread [data-key='{hook}'] .quiz-option-btn.correct\").length") == 1)
    pg.screenshot(path=str(OUT / "hook-open.png"), scale="css")
    pg.click(f"#bookSpread [data-key='{hook}'] .ai-hook-btn"); pg.wait_for_timeout(900)

    pg.evaluate("jumpToChapter(4)"); pg.wait_for_timeout(300)
    check("chapter jump", pg.evaluate("!!document.querySelector(\"#bookSpread [data-key='q4_header']\")"))
    pg.evaluate(f"StudyVaultBookEngine.goToAnchor('{target['k']}', {offset})")
    pg.click("#btnBookImmersive"); pg.wait_for_timeout(900); wait_full(pg)
    im = pg.evaluate("(r => [Math.round(r.width), Math.round(r.height)])(document.querySelector('#bookReaderShell .book-binding').getBoundingClientRect())")
    perf["full page binding px"] = im
    check("full-page reading enlarges the book", im[1] > 770, im)
    anchored("full-page reading")
    pg.screenshot(path=str(OUT / "immersive.png"), scale="css")
    pg.click("#btnBookImmersiveExit"); pg.wait_for_timeout(900); wait_full(pg)

    perf["dom nodes, book mode"] = pg.evaluate("document.getElementsByTagName('*').length")
    perf["dom nodes on visible pages"] = pg.evaluate("document.getElementById('bookSpread').getElementsByTagName('*').length")
    perf["js heap MB"] = pg.evaluate("performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null")
    check("no script errors during behaviour tests", not errors, errors[:4])

    # reload: persisted position and cached pagination
    here = pg.evaluate("StudyVaultBookEngine.anchor()")
    pg.reload(); t = time.time()
    pg.wait_for_function("document.documentElement.getAttribute('data-book-ready') === 'true'", timeout=60000)
    wait_full(pg)
    perf["reload into book mode"] = {"ms": round((time.time() - t) * 1000), "cacheHit": pg.evaluate("StudyVaultBookEngine.stats.cacheHit")}
    check("reading position survives reload", pg.evaluate(visible, here["k"]), here)

    # main-thread blocking during a cold composition, with the CPU throttled to approximate a mid-range tablet
    cdp = ctx.new_cdp_session(pg)
    for rate in (1, 4):
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": rate})
        r = pg.evaluate("""async () => { const tasks = []; const o = new PerformanceObserver(l => l.getEntries().forEach(e => tasks.push(e.duration)));
            o.observe({ entryTypes: ['longtask'] }); StudyVaultBookEngine.clearCache(); const a = performance.now(); scheduleBookRepaginate(0);
            await new Promise(r => setTimeout(r, 300)); let first = 0;
            while (!StudyVaultBookEngine.ready()) { await new Promise(r => setTimeout(r, 50)); }
            await new Promise(r => setTimeout(r, 100)); o.disconnect();
            return { totalMs: Math.round(performance.now() - a), previewAtReadingPositionMs: StudyVaultBookEngine.stats.previewMs, firstSpreadMs: StudyVaultBookEngine.stats.firstSpreadMs, composeMs: StudyVaultBookEngine.stats.composeMs,
                     longTasks: tasks.length, longestMs: Math.round(Math.max(0, ...tasks)) }; }""")
        perf[f"cold repagination, CPU x{rate}"] = r
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
    ctx.close()
    browser.close()

report["passed"] = sum(c["ok"] for c in report["checks"])
report["total"] = len(report["checks"])
(OUT / "results.json").write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")
print(report["passed"], "/", report["total"])
print(json.dumps(report.get("perf"), indent=1))
