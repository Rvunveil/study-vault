  // ==================== BOOK ENGINE v2 — MEASURED FRAGMENTATION PAGINATOR ====================
  // Four separate layers:
  //   1. Content     : the original chapter DOM. It is never moved or edited by Book Mode.
  //   2. Pagination  : composeChapter() measures clones in a real page box and emits page records.
  //   3. Layout/turn : renderSpread() materialises only the visible pages; BookTurn animates a leaf.
  //   4. Performance : time-sliced composition, per-settings layout cache, no off-screen page DOM.
  const ENGINE_VERSION = "be2.1";
  const OFFSET_KEY = "studyvault:anchor-offset:v1:cost-management";
  const CACHE_KEY = "studyvault:bookcache:v2:cost-management";

  let chapters = null;           // [{ c, title, blocks: [Block] }]
  const blockByKey = new Map();
  const idToBlock = new Map();
  let L = null;                  // active layout
  const layoutCache = new Map(); // signature -> finished layout (in memory)
  let anchor = null;             // { k, o } semantic reading position
  let curSpread = 0;
  let curLayout = "double";
  let jobTimer = null;
  let repagTimer = null;
  let measureHost = null;
  let assetsPromise = null;
  const imgDims = new Map();
  const stats = { composeMs: 0, firstSpreadMs: 0, lastRepagMs: 0, turnMs: 0, pages: 0, cacheHit: false };

  // ---------------------------------------------------------------- content model
  function classifyBlock(el) {
    const cl = el.classList;
    if (cl.contains("journal-cover")) return "cover";
    if (cl.contains("chapter-header")) return "header";
    if (cl.contains("chapter-footer-nav")) return "footer";
    const tag = el.tagName;
    if (tag === "HR") return "hr";
    if (/^H[1-4]$/.test(tag)) return "heading";
    if (tag === "P") {
      const t = el.textContent.trim();
      const only = el.children.length === 1 && el.children[0].tagName === "STRONG" && el.children[0].textContent.trim() === t;
      if (only && t.length < 96) return "heading";
      if (t.length <= 60 && (/[:?]$/.test(t) || el.nextElementSibling?.classList.contains("kpi-callout"))) return "leadin";
      if (el.querySelector("button, input, .katex, img, svg, table")) return "atomic";
      return "text";
    }
    if (tag === "UL" || tag === "OL") return "list";
    if (cl.contains("table-wrap") && el.querySelector("table tbody")) return "table";
    if (cl.contains("orig-figure") || cl.contains("ai-visual-card")) return "visual";
    if (cl.contains("editorial-diagram")) return "diagram";
    if (cl.contains("formula-block-group") || cl.contains("formula-panel")) return "formula";
    return "atomic";
  }

  function buildContentModel() {
    if (chapters) return;
    chapters = [];
    const add = (chap, el, key) => {
      el.dataset.bookKey = key;
      const type = classifyBlock(el);
      const b = { key, el, type, c: chap.c, i: chap.blocks.length };
      chap.blocks.push(b);
      blockByKey.set(key, b);
      if (el.id) idToBlock.set(el.id, b);
      el.querySelectorAll("[id]").forEach(n => { if (!idToBlock.has(n.id)) idToBlock.set(n.id, b); });
    };
    const cover = document.querySelector(".journal-cover");
    if (cover) {
      const ch = { c: 0, title: "The Executive Costing Journal", blocks: [] };
      add(ch, cover, "cover");
      chapters.push(ch);
    }
    document.querySelectorAll(".chapter-section").forEach(sec => {
      const q = Number(sec.dataset.q || 1);
      const header = sec.querySelector(".chapter-header");
      const body = sec.querySelector(".chapter-body");
      const footer = sec.querySelector(".chapter-footer-nav");
      const ch = { c: q, sec, title: header?.querySelector("h1")?.textContent.trim() || ("Question " + q), blocks: [] };
      if (header) add(ch, header, `q${q}_header`);
      Array.from(body ? body.children : []).forEach((el, idx) => add(ch, el, `q${q}_b${idx}`));
      if (footer) add(ch, footer, `q${q}_footer`);
      idToBlock.set(sec.id, ch.blocks[0]);
      chapters.push(ch);
    });
  }

  function unitCount(b) {
    if (b.type === "text") return b.el.textContent.length;
    if (b.type === "list") return b.el.children.length;
    if (b.type === "table") return b.el.querySelector("table tbody").rows.length;
    return 1;
  }

  // ---------------------------------------------------------------- assets
  function loadAssets() {
    const faces = [];
    // Every bundled face is loaded before measuring: pink memory tricks use handwriting
    // fonts even when Handwriting Mode is off, and KaTeX faces are otherwise lazy.
    if (document.fonts) document.fonts.forEach(f => { if (f.status !== "loaded") faces.push(f.load().catch(() => {})); });
    const imgs = Array.from(document.querySelectorAll("#journalReader img")).filter(im => !imgDims.has(im.getAttribute("src")));
    const loads = imgs.map(im => new Promise(res => {
      const src = im.getAttribute("src");
      const probe = new Image();
      probe.onload = () => { imgDims.set(src, [probe.naturalWidth, probe.naturalHeight]); res(); };
      probe.onerror = () => res();
      probe.src = src;
    }));
    const cap = new Promise(res => setTimeout(res, 4000));
    return Promise.race([Promise.all(faces.concat(loads)).then(() => document.fonts ? document.fonts.ready : null), cap]);
  }

  // ---------------------------------------------------------------- geometry & signature
  function detectBookLayout() {
    if (rPrefs.bookLayoutPref === "double") return "double";
    if (rPrefs.bookLayoutPref === "single") return "single";
    return (window.innerWidth >= 900 && window.innerWidth > window.innerHeight * 1.08) ? "double" : "single";
  }

  function shellEl() { return document.getElementById("bookReaderShell"); }

  function applyPageGeometry() {
    const shell = shellEl();
    curLayout = detectBookLayout();
    shell.setAttribute("data-layout", curLayout);
    shell.setAttribute("data-book-density", rPrefs.bookDensity);
    shell.removeAttribute("data-spread-mode");
    const g = S ? S.get() : {};
    const h = shell.clientHeight || (window.innerHeight - 90);
    const userMax = g.pageMaxWidth || 1380;
    const ratio = 0.95; // widest page (width / height) before the book gains side margins
    const natural = curLayout === "double" ? Math.round(h * ratio * 2) : Math.round(h * 0.86);
    const maxW = Math.min(natural, curLayout === "double" ? Math.max(userMax, 700) : 820);
    shell.style.setProperty("--bk-max-w", maxW + "px");
    shell.style.setProperty("--bk-gutter-pad", Math.max(-8, ((g.gutterWidth ?? 26) - 26) / 2) + "px");
    shell.style.setProperty("--bk-edge-w", Math.max(26, Math.min(44, (g.marginOuter || 24) + 4)) + "px");
  }

  function measureBox() {
    const lf = document.getElementById("bookLeftFlow");
    const rf = document.getElementById("bookRightFlow");
    let { width: w, height: h } = lf.getBoundingClientRect();
    const r = rf.getBoundingClientRect();
    if (curLayout === "double" && r.width > 0) { w = Math.min(w, r.width); h = Math.min(h, r.height); }
    // Measure one pixel narrower than the narrowest page: a fractional page width can then only
    // ever give the visible page fewer lines than were measured, never more.
    return { W: Math.floor(w) - 1, H: Math.floor(h) };
  }

  function signature(box) {
    const g = S ? S.get() : {};
    return [ENGINE_VERSION, curLayout, box.W, box.H, rPrefs.hwEnabled, rPrefs.hwStyle,   // the style also letters the pink tricks when handwriting is off
      rPrefs.fontSize, rPrefs.lineHeight, rPrefs.bookDensity, g.hwFontScale, g.headingScale, g.formulaScale,
      g.memoryHookScale, g.tableFontScale, g.captionScale, g.paragraphSpacing, g.letterSpacing, g.sectionSpacing,
      g.marginInner, g.marginOuter, g.marginTop, g.marginBottom, g.gutterWidth, g.pageMaxHeightPct,
      g.imgSizePreset, g.imgMaxHeightPct, g.imgWidthPct, g.imgSpacing, g.showCaptions, g.imgFrameStyle,
      g.formulaPadScale, g.formulaGapScale, g.tableDensity, g.tableColGapScale, g.pinkHookStyle, g.aiPanelStyle,
      g.showBookHeaders, g.showBookFooters].join("|");
  }

  function imageCap(box, nw, nh) {
    const g = S ? S.get() : {};
    const mod = Number(getComputedStyle(document.documentElement).getPropertyValue("--sv-img-max-h-mod")) || 1;
    const base = { compact: 0.27, balanced: 0.32, relaxed: 0.37 }[rPrefs.bookDensity] || 0.32;
    const ar = nw / nh;
    const f = ar <= 0.85 ? base * 1.18 : (ar >= 1.55 ? base * 0.92 : base);
    return { maxH: Math.round(Math.min(box.H * 0.66, Math.max(90, box.H * f * mod))), widthPct: (g.imgWidthPct || 100) / 100 };
  }

  // ---------------------------------------------------------------- fragment -> DOM
  function textPoint(root, off) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, acc = 0, last = null;
    while ((n = w.nextNode())) {
      if (acc + n.length >= off) return [n, off - acc];
      acc += n.length; last = n;
    }
    return last ? [last, last.length] : [root, 0];
  }

  function sliceText(el, s, e) {
    const total = el.textContent.length;
    if (e < total) {
      const r = document.createRange();
      const [n, o] = textPoint(el, e);
      r.setStart(n, o); r.setEnd(el, el.childNodes.length); r.deleteContents();
    }
    if (s > 0) {
      const r = document.createRange();
      const [n, o] = textPoint(el, s);
      r.setStart(el, 0); r.setEnd(n, o); r.deleteContents();
    }
  }

  function materialise(f, box) {
    const b = blockByKey.get(f.k);
    const el = b.el.cloneNode(true);
    el.removeAttribute("data-book-key");
    el.dataset.key = f.k;
    const strip = n => {
      if (n.id && !n.closest("svg")) { n.dataset.oid = n.id; n.removeAttribute("id"); }
    };
    strip(el);
    el.querySelectorAll("[id]").forEach(strip);
    el.classList.remove("flash-highlight");

    const total = unitCount(b);
    const partial = f.s > 0 || f.e < total;
    if (partial) {
      if (b.type === "text") sliceText(el, f.s, f.e);
      else if (b.type === "list") {
        Array.from(el.children).forEach((li, i) => { if (i < f.s || i >= f.e) li.remove(); });
        if (el.tagName === "OL") el.setAttribute("start", String((Number(b.el.getAttribute("start")) || 1) + f.s));
      } else if (b.type === "table") {
        const tb = el.querySelector("table tbody");
        Array.from(tb.rows).forEach((tr, i) => { if (i < f.s || i >= f.e) tr.remove(); });
        if (f.e < total) el.querySelector("table tfoot")?.remove();
      }
      if (f.s > 0) el.classList.add("bk-cont");
      if (f.e < total) el.classList.add("bk-more");
    }
    if (f.t) el.classList.add("bk-tight");

    el.querySelectorAll("img").forEach(im => {
      const d = imgDims.get(im.getAttribute("src"));
      im.setAttribute("loading", "eager");
      im.setAttribute("draggable", "false");
      if (!d) return;
      const [nw, nh] = d;
      const cap = imageCap(box, nw, nh);
      const maxH = f.ih ? Math.min(cap.maxH, f.ih) : cap.maxH;
      const maxW = Math.max(80, (box.W - 22) * Math.min(1, cap.widthPct));
      const k = Math.min(maxH / nh, maxW / nw, 1.35);
      im.style.cssText += `;width:${Math.floor(nw * k)}px;height:${Math.floor(nh * k)}px;max-width:100%;max-height:none;object-fit:contain;`;
    });
    if (b.type === "diagram") {
      const maxH = f.ih || Math.round(box.H * 0.5);
      el.querySelectorAll("svg").forEach(sv => {
        const vb = (sv.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
        const vw = vb[2] || Number(sv.getAttribute("width")) || 800;
        const vh = vb[3] || Number(sv.getAttribute("height")) || 300;
        const k = Math.min((box.W - 30) / vw, maxH / vh);
        sv.style.cssText += `;width:${Math.floor(vw * k)}px;height:${Math.floor(vh * k)}px;min-width:0;max-width:100%;max-height:none;`;
      });
    }
    if (f.z) el.style.zoom = String(f.z);
    return el;
  }

  // Shrinks only the over-wide formula or table inside a placed block (never clips, never scrolls sideways).
  function fitWidths(el) {
    el.querySelectorAll(".katex-display > .katex").forEach(k => {
      const holder = k.parentElement;
      const need = k.getBoundingClientRect().width, have = holder.clientWidth;
      if (have > 0 && need > have + 1) k.style.fontSize = (Math.max(0.55, (have / need)) * 1.21).toFixed(3) + "em";
    });
    el.querySelectorAll("table").forEach(t => {
      const holder = t.parentElement;
      if (holder.clientWidth > 0 && t.offsetWidth > holder.clientWidth + 1) t.style.zoom = String(Math.max(0.6, (holder.clientWidth - 1) / t.offsetWidth));
    });
  }

  // ---------------------------------------------------------------- measurement
  function ensureHost(box) {
    if (!measureHost) {
      measureHost = document.createElement("div");
      measureHost.className = "book-page-flow bk-measure";
      measureHost.setAttribute("aria-hidden", "true");
    }
    if (measureHost.parentElement !== shellEl()) shellEl().appendChild(measureHost);
    measureHost.style.width = box.W + "px";
    measureHost.textContent = "";
    return measureHost;
  }

  function bottomOf(host) {
    const last = host.lastElementChild;
    if (!last) return 0;
    return last.getBoundingClientRect().bottom - host.getBoundingClientRect().top;
  }

  function place(host, f, box) {
    const el = materialise(f, box);
    host.appendChild(el);
    fitWidths(el);
    return el;
  }

  function lineHeightOf(el) {
    const cs = getComputedStyle(el);
    return parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  }

  // Largest fragment of block b (starting at unit s) that still fits below the current content.
  function trySplit(host, b, s, box, limit) {
    const total = unitCount(b);
    if (b.type === "text") {
      const text = b.el.textContent;
      const cuts = [];
      const re = /\s+/g; let m;
      re.lastIndex = s;
      while ((m = re.exec(text))) if (m.index > s) cuts.push(m.index + m[0].length);
      if (cuts.length < 3) return null;
      const probe = place(host, { k: b.key, s, e: total }, box);
      const lh = lineHeightOf(probe);
      const fullH = probe.getBoundingClientRect().height;
      probe.remove();
      if (fullH < lh * 3.6) return null;
      let room = limit;
      for (let attempt = 0; attempt < 3; attempt++) {
        let lo = 0, hi = cuts.length - 1, best = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const el = place(host, { k: b.key, s, e: cuts[mid] }, box);
          const ok = bottomOf(host) <= room;
          el.remove();
          if (ok) { best = mid; lo = mid + 1; } else hi = mid - 1;
        }
        if (best < 0) return null;
        const f = { k: b.key, s, e: cuts[best] };
        const head = place(host, f, box);
        const headH = head.getBoundingClientRect().height;
        head.remove();
        const tail = place(host, { k: b.key, s: cuts[best], e: total }, box);
        const tailH = tail.getBoundingClientRect().height;
        tail.remove();
        if (headH < lh * 1.7) return null;        // no orphan line
        if (tailH >= lh * 1.7) return f;          // no widow line
        room -= lh;
      }
      return null;
    }
    if (b.type === "list" || b.type === "table") {
      const minHead = 2, minTail = b.type === "table" ? 2 : 1;
      const remaining = total - s;
      if (remaining < minHead + minTail || (b.type === "table" && remaining < 5)) return null;
      let lo = s + minHead, hi = total - minTail, best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const el = place(host, { k: b.key, s, e: mid }, box);
        const ok = bottomOf(host) <= limit;
        el.remove();
        if (ok) { best = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return best < 0 ? null : { k: b.key, s, e: best };
    }
    return null;
  }

  // Lets a figure, diagram or formula give up a little space rather than strand half a page.
  function trySqueeze(host, b, box, limit) {
    const full = { k: b.key, s: 0, e: 1 };
    let el = place(host, full, box);
    const over = bottomOf(host) - limit;
    const h = el.getBoundingClientRect().height;
    const media = el.querySelector(b.type === "diagram" ? "svg" : "img");
    const mediaH = media ? media.getBoundingClientRect().height : 0;
    el.remove();
    if ((b.type === "visual" || b.type === "diagram") && mediaH) {
      const target = Math.floor(mediaH - over - 2);
      if (target >= Math.max(b.type === "diagram" ? 130 : 96, mediaH * 0.58)) {
        const f = { ...full, ih: target };
        el = place(host, f, box);
        const ok = bottomOf(host) <= limit; el.remove();
        if (ok) return f;
      }
    }
    if (over <= h * 0.2) {
      const f = { ...full, t: 1 };
      el = place(host, f, box);
      const ok = bottomOf(host) <= limit; el.remove();
      if (ok) return f;
    }
    return null;
  }

  function limitFor(box) {
    const g = S ? S.get() : {};
    const d = { compact: 1, balanced: 0.99, relaxed: 0.93 }[rPrefs.bookDensity] || 0.99;
    return Math.floor(box.H * d * Math.min(1, (g.pageMaxHeightPct || 98) / 98)) - 1;
  }

  const KEEP_NEXT = t => t === "heading" || t === "leadin" || t === "header";

  function measureFrags(frags, box) {
    const host = ensureHost(box);
    frags.forEach(f => place(host, f, box));
    return bottomOf(host);
  }

  // ---------------------------------------------------------------- composer (generator, time-sliceable)
  function* composeChapter(ch, box, out, fromBlock, fromUnit) {
    const limit = limitFor(box);
    let host = ensureHost(box);
    let page = null;
    let section = ch.title;
    for (let n = 0; n < (fromBlock || 0); n++) if (ch.blocks[n].type === "heading") section = ch.blocks[n].el.textContent.trim().slice(0, 64);
    const open = () => { page = { c: ch.c, frags: [], u: 0, part: section, why: "" }; host = ensureHost(box); };
    const close = why => {
      while (page.frags.length > 1 && blockByKey.get(page.frags[page.frags.length - 1].k).type === "hr") {
        page.frags.pop(); host.lastElementChild.remove();
      }
      page.u = Math.min(1, bottomOf(host) / box.H);
      page.why = why;
      out.push(page);
    };
    open();
    let i = fromBlock || 0, s = fromUnit || 0;
    while (i < ch.blocks.length) {
      if (measureHost.childElementCount !== page.frags.length) {      // host was borrowed between slices
        host = ensureHost(box); page.frags.forEach(f => place(host, f, box));
      }
      const b = ch.blocks[i];
      const total = unitCount(b);
      if (b.type === "hr" && !page.frags.length) { i++; continue; }
      if (b.type === "heading") section = b.el.textContent.trim().slice(0, 64);
      if (!page.frags.length) page.part = section;
      const f = { k: b.key, s, e: total };
      const el = place(host, f, box);
      if (bottomOf(host) <= limit) {
        page.frags.push(f); i++; s = 0;
        yield;
        continue;
      }
      el.remove();

      // 1) fragment text, lists and tables across the page boundary
      const part = trySplit(host, b, s, box, limit);
      if (part) {
        page.frags.push(part); place(host, part, box);
        close("continues: " + b.type);
        s = part.e; open();
        yield; continue;
      }
      // 2) squeeze figures / formulas that almost fit
      if (s === 0 && page.frags.length && /visual|diagram|formula|atomic|cover|footer/.test(b.type)) {
        const sq = trySqueeze(host, b, box, limit);
        if (sq) { page.frags.push(sq); place(host, sq, box); i++; yield; continue; }
      }
      // 3) nothing on the page yet: the block is taller than a page by itself
      if (!page.frags.length) {
        const probe = place(host, f, box);
        const z = Math.max(0.6, Math.floor((limit / bottomOf(host)) * 97) / 100);
        probe.remove();
        const zf = { ...f, z };
        page.frags.push(zf); place(host, zf, box);
        i++; s = 0;
        close("oversize block fitted");
        open(); yield; continue;
      }
      // 4) break here, carrying headings and lead-ins with the content they introduce
      let carry = 0;
      for (let n = page.frags.length - 1; n >= 0; n--) {
        const t = blockByKey.get(page.frags[n].k).type;
        if (KEEP_NEXT(t) || t === "hr") carry++; else break;
      }
      if (carry && carry < page.frags.length) {
        for (let n = 0; n < carry; n++) {
          const back = page.frags.pop(); host.lastElementChild.remove();
          i = blockByKey.get(back.k).i; s = back.s;
        }
        section = page.part;
        for (let n = 0; n < page.frags.length; n++) {
          const pb = blockByKey.get(page.frags[n].k);
          if (pb.type === "heading") section = pb.el.textContent.trim().slice(0, 64);
        }
        close("kept heading with next block");
      } else if (carry) {
        // the page holds only headings: force the block underneath, fitted, instead of orphaning them
        const probe = place(host, f, box);
        const h = probe.getBoundingClientRect().height;
        const over = bottomOf(host) - limit;
        probe.remove();
        const zf = { ...f, z: Math.max(0.6, Math.floor(((h - over) / h) * 97) / 100) };
        page.frags.push(zf); place(host, zf, box); i++; s = 0;
        close("fitted under heading");
      } else {
        close(`next ${b.type} did not fit and cannot split`);
      }
      open();
      yield;
    }
    if (page.frags.length) close("chapter end");
    balanceTail(out, box, limit);
  }

  // The last page of a chapter borrows from its neighbour so a chapter never ends on a stranded line.
  function balanceTail(pages, box, limit) {
    if (pages.length < 2) return;
    const last = pages[pages.length - 1], prev = pages[pages.length - 2];
    let guard = 0;
    while (last.u < 0.34 && prev.frags.length > 2 && guard++ < 12) {
      let n = 1;
      while (n < prev.frags.length - 1 && KEEP_NEXT(blockByKey.get(prev.frags[prev.frags.length - n - 1].k).type)) n++;
      const moved = prev.frags.slice(-n), rest = prev.frags.slice(0, -n);
      if (!rest.length) break;
      const joined = moved.slice();
      const head = last.frags.slice();
      const tailEnd = joined[joined.length - 1];
      if (head.length && tailEnd.k === head[0].k && tailEnd.e === head[0].s) {
        joined[joined.length - 1] = { ...tailEnd, e: head[0].e }; head.shift();
      }
      const nextFrags = joined.concat(head);
      const hNext = measureFrags(nextFrags, box);
      const hPrev = measureFrags(rest, box);
      if (hNext > limit || hPrev / box.H < 0.52 || hPrev < hNext - box.H * 0.16) break;
      prev.frags = rest; prev.u = hPrev / box.H; prev.why = "balanced chapter ending";
      last.frags = nextFrags; last.u = hNext / box.H;
    }
  }

  // ---------------------------------------------------------------- layout object & scheduler
  function newLayout(sig, box) {
    return { sig, box, byChap: chapters.map(() => null), next: 0, gen: null, partial: null, done: false, started: performance.now(), busyMs: 0 };
  }

  function allPages() {
    const arr = [];
    if (!L) return arr;
    for (let c = 0; c < L.byChap.length; c++) {
      if (!L.byChap[c]) { if (L.partial && c === L.next) arr.push(...L.partial); break; }
      arr.push(...L.byChap[c]);
    }
    return arr;
  }

  function stepLayout(budgetMs) {
    const t0 = performance.now();
    while (!L.done && performance.now() - t0 < budgetMs) {
      if (!L.gen) { L.partial = []; L.gen = composeChapter(chapters[L.next], L.box, L.partial); }
      if (L.gen.next().done) {
        L.byChap[L.next] = L.partial; L.partial = null; L.gen = null; L.next++;
        if (L.next >= chapters.length) L.done = true;
      }
    }
    L.busyMs += performance.now() - t0;
    if (L.done && !L.reported) {
      L.reported = true;
      stats.composeMs = Math.round(L.busyMs);
      stats.pages = allPages().length;
      layoutCache.set(L.sig, L);
      if (layoutCache.size > 6) layoutCache.delete(layoutCache.keys().next().value);
      persistLayout();
      measureHost?.remove();
    }
  }

  function finishLayoutNow() { while (L && !L.done) stepLayout(1e9); }

  function persistLayout() {
    if (L.dirty) return;
    try {
      const store = JSON.parse(localStorage.getItem(CACHE_KEY) || "[]").filter(x => x.sig !== L.sig && x.v === contentVersion());
      store.unshift({ v: contentVersion(), sig: L.sig, byChap: L.byChap });
      localStorage.setItem(CACHE_KEY, JSON.stringify(store.slice(0, 3)));
    } catch (e) { try { localStorage.removeItem(CACHE_KEY); } catch (x) {} }
  }

  let versionMemo = null;
  function contentVersion() {
    if (!versionMemo) versionMemo = ENGINE_VERSION + ":" + chapters.reduce((a, c) => a + c.blocks.reduce((x, b) => x + b.el.textContent.length, 0), 0);
    return versionMemo;
  }

  function restorePersisted(sig, box) {
    try {
      const hit = JSON.parse(localStorage.getItem(CACHE_KEY) || "[]").find(x => x.sig === sig && x.v === contentVersion());
      if (!hit) return null;
      const lay = newLayout(sig, box);
      lay.byChap = hit.byChap; lay.next = chapters.length; lay.done = true; lay.reported = true;
      return lay;
    } catch (e) { return null; }
  }

  // ---------------------------------------------------------------- anchors
  function loadAnchor() {
    if (anchor) return anchor;
    try {
      const a = JSON.parse(localStorage.getItem(OFFSET_KEY) || "null");
      const key = localStorage.getItem(SUBJECT_ANCHOR_KEY);
      if (a && (!key || key === a.k)) return (anchor = a);
      if (key) return (anchor = { k: key.replace(/_part\d+$/, ""), o: 0 });
    } catch (e) {}
    return (anchor = { k: "cover", o: 0 });
  }

  function setAnchor(k, o) {
    anchor = { k, o: o || 0 };
    rPrefs.lastAnchor = { key: k, chap: blockByKey.get(k)?.c || 1 };
    try {
      localStorage.setItem(SUBJECT_ANCHOR_KEY, k);
      localStorage.setItem(OFFSET_KEY, JSON.stringify(anchor));
      localStorage.setItem(READING_PREFS_KEY, JSON.stringify(rPrefs));
    } catch (e) {}
  }

  function pageOfAnchor(pages, a) {
    const b = blockByKey.get(a.k);
    if (!b) return 0;
    let fallback = -1;
    for (let p = 0; p < pages.length; p++) {
      for (const f of pages[p].frags) {
        if (f.k === a.k) {
          if (a.o >= f.s && a.o < f.e) return p;
          fallback = p;
        } else if (fallback < 0) {
          const fb = blockByKey.get(f.k);
          if (fb.c === b.c && fb.i > b.i) return p;   // dropped rule at a page break
        }
      }
    }
    return fallback;
  }

  const perSpread = () => (curLayout === "double" ? 2 : 1);

  function anchorFromSpread() {
    const pages = allPages();
    const pg = pages[curSpread * perSpread()];
    const f = pg?.frags[0];
    if (f) setAnchor(f.k, f.s);
  }

  // ---------------------------------------------------------------- rendering
  function headText(page, side) {
    if (!page) return ["THE EXECUTIVE COSTING JOURNAL", ""];
    const q = page.c ? `QUESTION 0${page.c}` : "CONTENTS";
    const title = chapters.find(c => c.c === page.c)?.title || "";
    if (curLayout === "single") return [`COST & MANAGEMENT · ${q}`, (page.part || title).toUpperCase()];
    return side === 0 ? [`COST & MANAGEMENT · ${q}`, page.c ? title.toUpperCase() : ""] : ["", (page.part || title).toUpperCase()];
  }

  function fillFlow(flow, page, box) {
    flow.textContent = "";
    flow.scrollTop = 0;
    if (!page) {
      const d = document.createElement("div");
      d.className = "book-verso-break";
      d.innerHTML = '<div class="verso-ornament">❦</div><div>End of Study Journal</div>';
      flow.appendChild(d);
      return;
    }
    const frag = document.createDocumentFragment();
    page.frags.forEach(f => frag.appendChild(materialise(f, box)));
    flow.appendChild(frag);
    Array.from(flow.children).forEach(fitWidths);
    flow.classList.toggle("bk-scrollable", flow.scrollHeight > flow.clientHeight + 4);
  }

  function slotRefs(side) {
    const S_ = side === 0 ? "Left" : "Right";
    return {
      slot: document.getElementById(`book${S_}Slot`), flow: document.getElementById(`book${S_}Flow`),
      h1: document.getElementById(`book${S_}HeadLeft`), h2: document.getElementById(`book${S_}HeadRight`),
      num: document.getElementById(`book${S_}PageNum`)
    };
  }

  function paintSide(side, pages, idx) {
    const r = slotRefs(side), page = pages[idx] || null;
    const [a, b] = headText(page, side);
    r.h1.textContent = a; r.h2.textContent = b;
    r.num.textContent = page ? String(idx + 1).padStart(2, "0") : "";
    fillFlow(r.flow, page, L.box);
    r.slot.dataset.page = page ? String(idx + 1) : "";
  }

  function renderSpread() {
    const t0 = performance.now();
    const pages = allPages();
    const n = perSpread();
    const max = Math.max(0, Math.ceil(pages.length / n) - 1);
    curSpread = Math.min(max, Math.max(0, curSpread));
    const first = curSpread * n;
    paintSide(0, pages, first);
    if (n === 2) paintSide(1, pages, first + 1);
    updateChrome(pages);
    stats.turnMs = Math.round((performance.now() - t0) * 10) / 10;
  }

  function updateChrome(pages) {
    const n = perSpread(), first = curSpread * n, total = pages.length;
    const max = Math.max(0, Math.ceil(total / n) - 1);
    const more = L && !L.done ? "+" : "";
    const status = document.getElementById("bookStatusText");
    if (status) {
      status.textContent = n === 2 && pages[first + 1]
        ? `Pages ${first + 1}–${first + 2} of ${total}${more}`
        : `Page ${first + 1} of ${total}${more}`;
    }
    const tf = document.getElementById("bookSingleTotalFoot");
    if (tf) { tf.style.display = n === 1 ? "inline" : "none"; tf.textContent = `of ${total}${more}`; }
    const prev = document.getElementById("btnBookPrev"), next = document.getElementById("btnBookNext");
    if (prev) prev.disabled = curSpread <= 0;
    if (next) next.disabled = curSpread >= max;
    const inp = document.getElementById("bookPageJumpInput");
    if (inp && document.activeElement !== inp) { inp.max = String(total); inp.value = String(first + 1); }
    const pf = document.getElementById("progressFill");
    if (pf) pf.style.width = (max ? (curSpread / max) * 100 : 100).toFixed(1) + "%";
    const pg = pages[first];
    if (pg) {
      const q = Math.max(1, pg.c);
      document.querySelectorAll(".chap-nav-btn").forEach(b => {
        const bq = Number(b.dataset.q);
        b.classList.toggle("active", bq === q);
        const toc = document.getElementById("toc-q" + bq);
        if (toc) toc.style.display = bq === q ? "block" : "none";
      });
    }
  }

  function setBusy(msg) {
    let el = document.getElementById("bkBusy");
    if (!msg) { el?.remove(); return; }
    if (!el) {
      el = document.createElement("div");
      el.id = "bkBusy"; el.className = "bk-busy"; el.setAttribute("role", "status");
      shellEl().appendChild(el);
    }
    el.textContent = msg;
  }

  // ---------------------------------------------------------------- build / repaginate
  let buildToken = 0;
  async function openBook(opts) {
    opts = opts || {};
    if (rPrefs.readingMode !== "book") return;
    const token = ++buildToken;
    const t0 = performance.now();
    buildContentModel();
    clearTimeout(jobTimer);
    BookTurn.cancel();
    applyPageGeometry();
    await loadAssets();
    if (token !== buildToken || rPrefs.readingMode !== "book") return;
    applyPageGeometry();
    const box = measureBox();
    if (box.W < 120 || box.H < 160) return;
    const sig = signature(box);
    const a = loadAnchor();
    let hit = !opts.force && ((L && L.sig === sig && L) || layoutCache.get(sig) || restorePersisted(sig, box));
    stats.cacheHit = !!hit;
    L = hit || newLayout(sig, box);

    const ready = () => {
      const pages = allPages();
      const p = pageOfAnchor(pages, a);
      if (p < 0) return L.done ? 0 : -1;
      const need = Math.floor(p / perSpread()) * perSpread() + perSpread();
      return (L.done || pages.length > need) ? p : -1;
    };
    const finish = () => {
      if (token !== buildToken) return;
      stepLayout(rendered ? 14 : 40);
      if (rendered) { updateChrome(allPages()); }
      else {
        const p = ready();
        if (p >= 0) show(p);
        else setBusy(`Numbering pages… ${Math.round((L.next / chapters.length) * 100)}%`);
      }
      // before the first real spread: yield only long enough to paint; afterwards: stay out of the way
      if (!L.done) { if (rendered) jobTimer = setTimeout(finish, 0); else nextSlice(finish); }
      else updateChrome(allPages());
    };
    let rendered = false;
    const show = p => {
      rendered = true;
      curSpread = Math.floor(p / perSpread());
      setBusy("");
      renderSpread();
      stats.firstSpreadMs = Math.round(performance.now() - t0);
      stats.lastRepagMs = stats.firstSpreadMs;
      document.documentElement.setAttribute("data-book-ready", "true");
    };
    document.documentElement.removeAttribute("data-book-ready");
    if (L.done) return show(Math.max(0, pageOfAnchor(allPages(), a)));
    preview(a, box);
    stats.previewMs = Math.round(performance.now() - t0);
    jobTimer = setTimeout(finish, 30);
  }

  // Instant feedback: the pages that begin exactly at the reading position, composed on their own
  // while the full pagination (which fixes global page numbers and spread pairing) catches up.
  function preview(a, box) {
    const b = blockByKey.get(a.k);
    if (!b) return;
    const ch = chapters.find(c => c.c === b.c);
    const out = [];
    const gen = composeChapter(ch, box, out, b.i, a.o > 0 && a.o < unitCount(b) ? a.o : 0);
    while (out.length < perSpread() && !gen.next().done) {}
    for (let side = 0; side < perSpread(); side++) {
      const r = slotRefs(side);
      const [x, y] = headText(out[side], side);
      r.h1.textContent = x; r.h2.textContent = y; r.num.textContent = "·"; r.slot.dataset.page = "";
      fillFlow(r.flow, out[side], box);
    }
    measureHost.textContent = "";
    setBusy("Numbering pages…");
  }

  // setTimeout is clamped to 4ms+ between slices; a message channel is not.
  const slicer = new MessageChannel();
  let sliceTask = null;
  slicer.port1.onmessage = () => { const f = sliceTask; sliceTask = null; f?.(); };
  function nextSlice(f) { sliceTask = f; slicer.port2.postMessage(0); }

  function scheduleBookRepaginate(delay) {
    if (rPrefs.readingMode !== "book") return;
    clearTimeout(repagTimer);
    repagTimer = setTimeout(() => {
      if (rPrefs.readingMode !== "book" || !shellEl()) return;
      buildContentModel();
      if (L) {
        applyPageGeometry();
        if (L.sig === signature(measureBox())) return;   // nothing that affects layout changed
      }
      openBook();
    }, typeof delay === "number" ? delay : 140);
  }
  window.scheduleBookRepaginate = scheduleBookRepaginate;

  // Recompose one chapter after an in-page control changed its content (AI explanation, quiz, hook).
  function recomposeChapterOf(key) {
    finishLayoutNow();
    const b = blockByKey.get(key);
    const ci = chapters.findIndex(c => c.c === b.c);
    const out = [];
    const gen = composeChapter(chapters[ci], L.box, out);
    while (!gen.next().done) {}
    L.byChap[ci] = out; L.dirty = true;
    layoutCache.delete(L.sig);
    measureHost?.remove();
    const pages = allPages();
    const visible = pages.slice(curSpread * perSpread(), curSpread * perSpread() + perSpread()).some(p => p.frags.some(f => f.k === key));
    if (!visible) curSpread = Math.floor(Math.max(0, pageOfAnchor(pages, { k: key, o: 0 })) / perSpread());
    renderSpread();
  }

  // ---------------------------------------------------------------- navigation & page turn
  const BookTurn = (function () {
    let leaf = null, anim = null, state = null;
    const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function snapshot(side) {
      const c = slotRefs(side).slot.cloneNode(true);
      c.querySelectorAll("[id]").forEach(n => { if (!n.closest("svg")) n.removeAttribute("id"); });
      c.removeAttribute("id");
      return c;
    }

    function begin(dir) {
      cancel();
      const n = perSpread(), pages = allPages();
      const max = Math.max(0, Math.ceil(pages.length / n) - 1);
      const target = curSpread + dir;
      if (target < 0 || target > max) return null;
      const from = curSpread;
      const spread = document.getElementById("bookSpread");
      const mode = reduced() ? "none" : (rPrefs.pageAnim === "slide" ? "slide" : (n === 2 ? "leaf" : "fold"));
      state = { dir, from, target, mode, p: 0 };
      if (mode === "none") return state;
      leaf = document.createElement("div");
      leaf.className = `bk-leaf bk-${mode} ${dir > 0 ? "bk-fwd" : "bk-back"}`;
      leaf.setAttribute("aria-hidden", "true");
      const front = document.createElement("div"); front.className = "bk-face bk-front";
      const back = document.createElement("div"); back.className = "bk-face bk-rear";
      const shade = document.createElement("div"); shade.className = "bk-shade";
      if (mode === "leaf") {
        const lift = dir > 0 ? 1 : 0;
        front.appendChild(snapshot(lift));
        curSpread = target; renderSpread();
        back.appendChild(snapshot(1 - lift));
        // the page that stays put must keep showing the old content until the leaf covers it
        const stay = dir > 0 ? 0 : 1;
        paintSide(stay, pages, from * n + stay);
      } else {
        if (dir > 0 || mode === "slide") { front.appendChild(snapshot(0)); curSpread = target; renderSpread(); }
        else { curSpread = target; renderSpread(); front.appendChild(snapshot(0)); curSpread = from; renderSpread(); }
      }
      front.appendChild(shade);
      leaf.appendChild(front);
      if (mode === "leaf") leaf.appendChild(back);
      spread.appendChild(leaf);
      draw(0);
      return state;
    }

    function draw(p) {
      if (!state) return;
      state.p = p;
      if (!leaf) return;
      const d = state.dir, curl = Math.sin(Math.PI * p);
      const shade = leaf.querySelector(".bk-shade");
      if (state.mode === "leaf") {
        leaf.style.transform = `rotateY(${-d * 180 * p}deg) skewY(${-d * curl * 1.1}deg)`;
        leaf.style.boxShadow = `${-d * 18 * curl}px 0 ${36 * curl}px rgba(20,16,12,${0.3 * curl})`;
        leaf.querySelector(".bk-rear").style.filter = `brightness(${1 - 0.14 * curl})`;
        leaf.querySelector(".bk-front").style.filter = `brightness(${1 - 0.1 * curl})`;
      } else if (state.mode === "fold") {
        const q = d > 0 ? p : 1 - p;
        leaf.style.transform = `rotateY(${-100 * q}deg)`;
        leaf.style.boxShadow = `14px 0 30px rgba(20,16,12,${0.28 * curl})`;
      } else {
        leaf.style.transform = `translateX(${-d * 26 * p}px)`;
        leaf.style.opacity = String(1 - p);
      }
      if (shade) shade.style.opacity = String(curl);
    }

    function settle(commit, velocity) {
      if (!state) return;
      const st = state, from = st.p, to = commit ? 1 : 0;
      const base = st.mode === "leaf" ? 430 : (st.mode === "fold" ? 300 : 170);
      const dur = st.mode === "none" ? 0 : Math.max(110, base * Math.abs(to - from) / Math.max(1, Math.abs(velocity || 0) * 1.4));
      const t0 = performance.now();
      const done = () => {
        if (state !== st) return;
        curSpread = commit ? st.target : st.from;
        leaf?.remove(); leaf = null; state = null; anim = null;
        renderSpread();
        if (commit) anchorFromSpread();
      };
      if (!dur) return done();
      st.commit = commit;
      st.finish = done;
      const tick = now => {
        if (state !== st) return;
        const t = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - t, 2.4);
        draw(from + (to - from) * e);
        if (t < 1) anim = requestAnimationFrame(tick); else done();
      };
      anim = requestAnimationFrame(tick);
    }

    function cancel() {
      if (anim) cancelAnimationFrame(anim);
      if (state) curSpread = state.commit === false ? state.from : state.target;
      const had = !!state;
      leaf?.remove(); leaf = null; state = null; anim = null;
      if (had && L) { renderSpread(); anchorFromSpread(); }
    }

    return { begin, draw, settle, cancel, get active() { return !!state; } };
  })();

  window.turnPage = function (delta) {
    if (rPrefs.readingMode !== "book" || !L) return;
    if (document.documentElement.getAttribute("data-book-ready") !== "true") return;   // still numbering pages
    const dir = delta > 0 ? 1 : -1;
    if (!BookTurn.begin(dir)) return;
    BookTurn.settle(true);
  };

  function goToPage(idx) {
    BookTurn.cancel();
    curSpread = Math.floor(Math.max(0, idx) / perSpread());
    renderSpread();
    anchorFromSpread();
  }

  window.jumpToBookPage = function (num) {
    if (rPrefs.readingMode !== "book" || !L) return;
    finishLayoutNow();
    goToPage(Math.min(allPages().length, Math.max(1, Math.round(Number(num) || 1))) - 1);
  };

  function goToBlock(b, oid) {
    finishLayoutNow();
    const p = pageOfAnchor(allPages(), { k: b.key, o: 0 });
    if (p < 0) return;
    BookTurn.cancel();
    curSpread = Math.floor(p / perSpread());
    renderSpread();
    setAnchor(b.key, 0);
    const hit = document.querySelector(`#bookSpread [data-oid="${oid}"]`) || document.querySelector(`#bookSpread [data-key="${b.key}"]`);
    hit?.classList.add("flash-highlight");
  }

  const origJumpToChapter = window.jumpToChapter;
  window.jumpToChapter = function (qNum) {
    if (rPrefs.readingMode !== "book") return origJumpToChapter?.(qNum);
    buildContentModel();
    const b = blockByKey.get(`q${qNum}_header`);
    if (b && L) goToBlock(b, "chapter-" + qNum);
    document.body.classList.remove("sidebar-open-mobile", "book-sidebar-peek");
  };

  const origJumpToSection = window.jumpToSection;
  window.jumpToSection = function (secId) {
    if (rPrefs.readingMode !== "book") return origJumpToSection?.(secId);
    buildContentModel();
    const b = idToBlock.get(secId);
    if (b && L) goToBlock(b, secId);
    document.body.classList.remove("sidebar-open-mobile", "book-sidebar-peek");
  };

  window.jumpFromSearch = function (id) {
    const overlay = document.getElementById("labOverlay");
    if (overlay) { overlay.classList.remove("open"); overlay.setAttribute("aria-hidden", "true"); }
    document.documentElement.style.overflow = "";
    window.jumpToSection(id);
  };

  // ---------------------------------------------------------------- scroll <-> book position
  function getScrollAnchor() {
    buildContentModel();
    const line = 82;
    for (const ch of chapters) {
      for (const b of ch.blocks) {
        const r = b.el.getBoundingClientRect();
        if (!r.height || r.bottom <= line + 4) continue;
        let o = 0;
        if (r.top < line) {
          if (b.type === "text") {
            let lo = 0, hi = b.el.textContent.length - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              const rg = document.createRange();
              const [n, off] = textPoint(b.el, mid);
              rg.setStart(n, off); rg.setEnd(n, Math.min(n.length, off + 1));
              if (rg.getBoundingClientRect().bottom <= line + 4) lo = mid + 1; else hi = mid;
            }
            o = lo;
          } else if (b.type === "list" || b.type === "table") {
            const items = b.type === "list" ? Array.from(b.el.children) : Array.from(b.el.querySelector("tbody").rows);
            o = Math.max(0, items.findIndex(x => x.getBoundingClientRect().bottom > line + 4));
          }
        }
        return { k: b.key, o };
      }
    }
    return { k: "cover", o: 0 };
  }

  function scrollToAnchor(a) {
    const b = blockByKey.get(a.k);
    if (!b) return;
    let top = b.el.getBoundingClientRect().top;
    if (a.o > 0) {
      if (b.type === "text") {
        const rg = document.createRange();
        const [n, off] = textPoint(b.el, a.o);
        rg.setStart(n, off); rg.setEnd(n, Math.min(n.length, off + 1));
        top = rg.getBoundingClientRect().top || top;
      } else if (b.type === "list") top = b.el.children[a.o]?.getBoundingClientRect().top ?? top;
      else if (b.type === "table") top = b.el.querySelector("tbody").rows[a.o]?.getBoundingClientRect().top ?? top;
    }
    window.scrollTo({ top: Math.max(0, top + window.scrollY - 84), behavior: "instant" });
  }

  let scrollModeEntry = null; // { anchor, scrollY } used for an exact round trip

  window.setReadingMode = function (mode) {
    if (mode !== "scroll" && mode !== "book") return;
    const active = document.body.classList.contains("book-mode-active");
    if (mode === rPrefs.readingMode && (mode === "scroll" || active)) return;
    if (mode === "book") {
      const a = getScrollAnchor();
      scrollModeEntry = { a, y: window.scrollY };
      rPrefs.readingMode = "book";
      document.body.classList.add("book-mode-active");
      setAnchor(a.k, a.o);
      applyTypographyAndDensity();
      syncDefaultPageRule();
      saveReadingPrefs();
      openBook();
    } else {
      BookTurn.cancel();
      buildContentModel();
      const a = loadAnchor();
      rPrefs.readingMode = "scroll";
      clearTimeout(jobTimer); buildToken++;
      document.body.classList.remove("book-mode-active", "bk-immersive");
      measureHost?.remove();
      if (L && !L.done) L = null;
      applyTypographyAndDensity();
      syncDefaultPageRule();
      saveReadingPrefs();
      requestAnimationFrame(() => {
        if (scrollModeEntry && scrollModeEntry.a.k === a.k && scrollModeEntry.a.o === a.o) window.scrollTo({ top: scrollModeEntry.y, behavior: "instant" });
        else scrollToAnchor(a);
      });
    }
  };

  // ---------------------------------------------------------------- input: controls, taps, swipe, pen, keys
  function originalTwin(target) {
    const root = target.closest("[data-key]");
    if (!root) return null;
    const path = [];
    for (let n = target; n !== root; n = n.parentElement) path.unshift(Array.prototype.indexOf.call(n.parentElement.children, n));
    let o = blockByKey.get(root.dataset.key).el;
    for (const i of path) o = o?.children[i];
    return o ? { key: root.dataset.key, el: o } : null;
  }

  let swallowClickUntil = 0;
  function onSpreadActivate(ev) {
    if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
    if (ev.type === "click" && performance.now() < swallowClickUntil) { ev.preventDefault(); ev.stopPropagation(); return; }
    const flow = ev.target.closest?.(".book-page-flow");
    if (!flow) return;
    const ctl = ev.target.closest("[onclick], button, [role=button]");
    if (!ctl || !flow.contains(ctl)) {
      if (ev.type !== "click" || ev.target.closest("a, input, select, textarea, label, summary")) return;
      if (window.getSelection().toString().trim()) return;
      const root = ev.target.closest("[data-key]");
      if (root) {                                  // tapping a passage pins it as the reading position
        const page = allPages()[Number(flow.parentElement.dataset.page) - 1];
        const f = page?.frags.find(x => x.k === root.dataset.key);
        if (f) setAnchor(f.k, f.s);
      }
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    const twin = originalTwin(ctl);
    if (!twin) return;
    const blockEl = blockByKey.get(twin.key).el;
    const before = blockEl.innerHTML;
    setAnchor(twin.key, 0);
    twin.el.click();
    if (rPrefs.readingMode === "book" && blockEl.innerHTML !== before) {
      recomposeChapterOf(twin.key);
      document.querySelector(`#bookSpread [data-key="${twin.key}"] [aria-controls], #bookSpread [data-key="${twin.key}"] button`)?.focus({ preventScroll: true });
    }
  }

  function bindBookInput() {
    const spread = document.getElementById("bookSpread");
    spread.addEventListener("click", onSpreadActivate, true);
    spread.addEventListener("keydown", onSpreadActivate, true);
    let g = null;
    spread.addEventListener("pointerdown", e => {
      if (!e.isPrimary || e.pointerType === "mouse") return;
      if (e.target.closest("button:not(.book-edge-zone), input, select, textarea, a")) return;
      // The S Pen over text belongs to selection; pen page turns start in the margins.
      if (e.pointerType === "pen" && e.target.closest(".book-page-flow [data-key]")) return;
      if (window.getSelection().toString()) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lastX: e.clientX, lastT: performance.now(), v: 0, drag: false };
    });
    spread.addEventListener("pointermove", e => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y, now = performance.now();
      if (!g.drag) {
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { g = null; return; }
        if (Math.abs(dx) < 16 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        if (now - g.t > 600 || window.getSelection().toString()) { g = null; return; }  // long press = selecting
        if (!BookTurn.begin(dx < 0 ? 1 : -1)) { g = null; return; }
        g.drag = true; g.dir = dx < 0 ? 1 : -1;
        try { spread.setPointerCapture(e.pointerId); } catch (x) {}
      }
      g.v = (e.clientX - g.lastX) / Math.max(1, now - g.lastT);
      g.lastX = e.clientX; g.lastT = now;
      const span = spread.clientWidth * (perSpread() === 2 ? 0.72 : 0.9);
      BookTurn.draw(Math.max(0, Math.min(0.995, (-dx * g.dir) / span)));
    });
    const end = (e, cancelled) => {
      if (!g || e.pointerId !== g.id) return;
      if (g.drag) {
        const dx = (e.clientX - g.x) * -g.dir;
        const v = -g.v * g.dir;
        const commit = !cancelled && (v > 0.35 || (dx > spread.clientWidth * 0.14 && v > -0.2));
        swallowClickUntil = performance.now() + 350;
        BookTurn.settle(commit, v);
      }
      g = null;
    };
    spread.addEventListener("pointerup", e => end(e, false));
    spread.addEventListener("pointercancel", e => end(e, true));

    // Tapping the blank outer margin of a page turns it.
    spread.addEventListener("click", e => {
      if (performance.now() < swallowClickUntil) return;
      const slot = e.target.closest(".book-page-slot");
      if (!slot || e.target.closest(".book-page-flow [data-key], button, a") || window.getSelection().toString()) return;
      const r = spread.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
      if (x < 0.09) window.turnPage(-1); else if (x > 0.91) window.turnPage(1);
    });
  }

  document.addEventListener("keydown", function (e) {
    const overlay = document.getElementById("labOverlay");
    const labOpen = overlay && overlay.classList.contains("open");
    if (e.key === "Escape") {
      if (labOpen) return;
      const pPop = document.getElementById("printChoicePopover");
      if (pPop && !pPop.hasAttribute("hidden")) return window.closePrintPopover();
      const pop = document.getElementById("readingStudioPopover");
      if (pop && !pop.hasAttribute("hidden")) return window.closeReadingPopover();
      if (document.body.classList.contains("bk-immersive")) return setImmersive(false);
      if (document.body.getAttribute("data-focus") === "true") window.toggleFocusMode();
      return;
    }
    if (rPrefs.readingMode !== "book" || labOpen || e.altKey || e.ctrlKey || e.metaKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.shiftKey) return;
    if (document.querySelector(".sv-s-overlay:not([hidden]), .sv-forest-backdrop:not([hidden])")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); window.turnPage(1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); window.turnPage(-1); }
    else if (e.key === "Home") { e.preventDefault(); window.jumpToBookPage(1); }
    else if (e.key === "End") { e.preventDefault(); finishLayoutNow(); window.jumpToBookPage(allPages().length); }
  });

  // ---------------------------------------------------------------- immersive reading, theme, sidebar, focus
  function setImmersive(on) {
    document.body.classList.toggle("bk-immersive", on);
    try {
      if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      else if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch (e) {}
    scheduleBookRepaginate(220);
  }
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && document.body.classList.contains("bk-immersive")) setImmersive(false);
  });

  function addImmersiveControls() {
    const bar = document.querySelector("#bookBottomBar .book-bar-group:last-child");
    if (!bar || document.getElementById("btnBookImmersive")) return;
    const b = document.createElement("button");
    b.type = "button"; b.id = "btnBookImmersive"; b.className = "book-nav-btn";
    b.textContent = "⛶ Full page"; b.setAttribute("aria-label", "Read full screen");
    b.onclick = () => setImmersive(true);
    bar.insertBefore(b, bar.firstChild);
    const x = document.createElement("button");
    x.type = "button"; x.id = "btnBookImmersiveExit"; x.className = "bk-exit";
    x.textContent = "⛶"; x.setAttribute("aria-label", "Exit full screen reading");
    x.onclick = () => setImmersive(false);
    document.body.appendChild(x);
    document.getElementById("bookStatusText")?.setAttribute("aria-live", "polite");
  }

  const origToggleTheme = window.toggleTheme;
  window.toggleTheme = function () {
    if (origToggleTheme) origToggleTheme();
    const t = document.documentElement.getAttribute("data-theme") === "evening" ? "evening" : "day";
    if (S) S.update({ theme: t }, { silent: true });
    applyTypographyAndDensity();
  };

  let focusHintTimer = null;
  function revealFocusExitBriefly(ms) {
    const pill = document.getElementById("focusExitHint");
    if (!pill || document.body.getAttribute("data-focus") !== "true") return;
    pill.classList.add("visible");
    clearTimeout(focusHintTimer);
    focusHintTimer = setTimeout(() => pill.classList.remove("visible"), ms || 2800);
  }

  let enteredFullscreenWithFocus = false;
  const origToggleFocus = window.toggleFocusMode;
  window.toggleFocusMode = function () {
    if (window.StudyVaultForest) { window.StudyVaultForest.open(); return; }
    const keepScrollY = window.scrollY;
    if (origToggleFocus) origToggleFocus();
    const on = document.body.getAttribute("data-focus") === "true";
    window.closeReadingPopover();
    applyTypographyAndDensity();
    if (on) {
      revealFocusExitBriefly(2600);
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        try { document.documentElement.requestFullscreen().then(() => { enteredFullscreenWithFocus = true; }).catch(() => {}); } catch (e) {}
      }
    } else {
      clearTimeout(focusHintTimer);
      document.getElementById("focusExitHint")?.classList.remove("visible");
      if (document.fullscreenElement && document.exitFullscreen) {
        enteredFullscreenWithFocus = false;
        try { document.exitFullscreen().catch(() => {}); } catch (e) {}
      }
    }
    if (rPrefs.readingMode === "book") scheduleBookRepaginate(220);
    else if (keepScrollY > 0) requestAnimationFrame(() => window.scrollTo({ top: keepScrollY, behavior: "instant" }));
  };
  document.addEventListener("fullscreenchange", function () {
    if (!document.fullscreenElement && enteredFullscreenWithFocus && document.body.getAttribute("data-focus") === "true") {
      enteredFullscreenWithFocus = false;
      window.toggleFocusMode();
    }
  });
  document.addEventListener("click", function (ev) {
    if (document.body.getAttribute("data-focus") !== "true") return;
    if (ev.target.closest("a, button, input, select, textarea, .book-edge-zone, .focus-exit-pill, .lab-overlay")) return;
    if (window.getSelection && window.getSelection().toString().trim().length > 0) return;
    revealFocusExitBriefly(2800);
  });
  const origToggleSidebar = window.toggleSidebar;
  window.toggleSidebar = function () {
    if (rPrefs.readingMode === "book" && window.innerWidth > 1120) { document.body.classList.toggle("book-sidebar-peek"); return; }
    if (origToggleSidebar) origToggleSidebar();
  };

  // ---------------------------------------------------------------- printing
  let pendingPrintMode = null;
  let activePrintCleanup = null;

  function syncDefaultPageRule(overrideMode) {
    const rule = document.getElementById("bookProofDynamicPageRule");
    if (!rule) return;
    const useBook = overrideMode ? overrideMode === "book" : rPrefs.readingMode === "book";
    rule.textContent = useBook ? "@page { size: A4 landscape; margin: 4mm; }" : "@page { size: A4 portrait; margin: 14mm 12mm; }";
  }

  function proofSlot(side, page, idx, total) {
    const slot = document.createElement("section");
    slot.className = "book-page-slot " + (side ? "book-page-right" : "book-page-left");
    const [a, b] = headText(page, side);
    slot.innerHTML = '<div class="book-running-head"><span></span><span></span></div><div class="book-page-flow"></div><div class="book-running-foot"><span></span></div>';
    const head = slot.querySelectorAll(".book-running-head span");
    head[0].textContent = a; head[1].textContent = b;
    slot.querySelector(".book-running-foot span").textContent = page ? String(idx + 1).padStart(2, "0") : "";
    if (page) page.frags.forEach(f => slot.querySelector(".book-page-flow").appendChild(materialise(f, L.box)));
    else slot.querySelector(".book-page-flow").innerHTML = '<div class="book-verso-break"><div class="verso-ornament">❦</div><div>End of Study Journal</div></div>';
    void total;
    return slot;
  }

  function prepareStandardPrintDom() {
    if (activePrintCleanup) activePrintCleanup();
    syncDefaultPageRule("standard");
    document.documentElement.classList.remove("printing-book-proof");
    document.body.classList.remove("printing-book-proof");
    const wasBook = rPrefs.readingMode === "book";
    if (wasBook) document.body.classList.remove("book-mode-active");
    activePrintCleanup = function () {
      activePrintCleanup = null; pendingPrintMode = null;
      if (wasBook) { document.body.classList.add("book-mode-active"); renderSpread(); }
      syncDefaultPageRule();
    };
  }

  function prepareBookProofDom(range) {
    if (activePrintCleanup) activePrintCleanup();
    const wasBook = rPrefs.readingMode === "book";
    const savedY = window.scrollY;
    buildContentModel();
    if (!wasBook) { document.body.classList.add("book-mode-active"); applyPageGeometry(); }
    const box = (wasBook && L) ? L.box : measureBox();
    const sig = signature(box);
    if (!L || L.sig !== sig) L = layoutCache.get(sig) || newLayout(sig, box);
    finishLayoutNow();
    const pages = allPages(), n = perSpread();
    const shell = shellEl();
    const rect = shell.querySelector(".book-binding").getBoundingClientRect();
    const W = Math.round(rect.width), H = Math.round(rect.height);
    const root = document.getElementById("bookProofPrintRoot");
    root.textContent = "";
    root.style.setProperty("--proof-w", W + "px");
    root.style.setProperty("--proof-h", H + "px");
    root.style.setProperty("--proof-zoom", Math.min(1.2, 1088 / W, 748 / H).toFixed(4));
    const frag = document.createDocumentFragment();
    const spreads = Math.ceil(pages.length / n);
    const [a, z] = range || [0, spreads];
    for (let s = a; s < Math.min(spreads, z); s++) {
      const sheet = document.createElement("div"); sheet.className = "book-proof-sheet";
      sheet.innerHTML = '<div class="book-proof-stage"><div class="book-proof-frame"><div class="book-reader-shell book-proof-shell"><div class="book-binding"><div class="book-spread"></div></div></div></div></div>';
      const ps = sheet.querySelector(".book-proof-shell");
      ps.setAttribute("data-layout", curLayout);
      ps.setAttribute("data-book-density", rPrefs.bookDensity);
      ps.style.cssText = shell.style.cssText;
      const sp = sheet.querySelector(".book-spread");
      for (let side = 0; side < n; side++) sp.appendChild(proofSlot(side, pages[s * n + side] || null, s * n + side, pages.length));
      frag.appendChild(sheet);
    }
    root.appendChild(frag);
    syncDefaultPageRule("book");
    document.documentElement.classList.add("printing-book-proof");
    document.body.classList.add("printing-book-proof");
    root.querySelectorAll(".book-page-flow > *").forEach(fitWidths);
    activePrintCleanup = function () {
      activePrintCleanup = null; pendingPrintMode = null;
      document.documentElement.classList.remove("printing-book-proof");
      document.body.classList.remove("printing-book-proof");
      root.textContent = "";
      measureHost?.remove();
      if (!wasBook) {
        document.body.classList.remove("book-mode-active");
        requestAnimationFrame(() => window.scrollTo({ top: savedY, behavior: "instant" }));
      } else renderSpread();
      syncDefaultPageRule();
    };
  }

  window.printStandardStudyPdf = function () {
    window.closePrintPopover?.(); pendingPrintMode = "standard"; prepareStandardPrintDom(); window.print();
  };
  window.printBookModeProofPdf = async function () {
    window.closePrintPopover?.(); pendingPrintMode = "book";
    buildContentModel(); await loadAssets();
    prepareBookProofDom(); window.print();
  };
  window.addEventListener("beforeprint", function () {
    if (activePrintCleanup) return;
    const mode = pendingPrintMode || (rPrefs.readingMode === "book" ? "book" : "standard");
    if (mode === "book") prepareBookProofDom(); else prepareStandardPrintDom();
  });
  window.addEventListener("afterprint", () => activePrintCleanup?.());

  // ---------------------------------------------------------------- settings, viewport, boot
  if (S) {
    S.subscribe(function (g) {
      const changedMode = g.readingMode !== rPrefs.readingMode;
      Object.assign(rPrefs, {
        hwEnabled: g.hwEnabled, hwStyle: g.hwStyle, fontSize: g.fontSize, lineHeight: g.lineHeight,
        bookDensity: g.bookDensity, bookLayoutPref: g.bookLayoutPref || "auto", pageAnim: g.pageAnim
      });
      applyTypographyAndDensity();
      document.documentElement.setAttribute("data-sv-paper", g.paperTone || "ivory");
      if (changedMode && document.readyState !== "loading") window.setReadingMode(g.readingMode);
      else scheduleBookRepaginate();
    });
  }

  let lastViewport = "";
  function onViewportChange() {
    updateResponsiveImageTokens();
    if (rPrefs.readingMode !== "book" || document.documentElement.classList.contains("printing-book-proof")) return;
    if (window.visualViewport && window.visualViewport.scale > 1.05) return;           // pinch zoom must not reflow
    if (document.activeElement?.matches?.("input[type=number], input[type=search], textarea")) return; // soft keyboard
    const v = window.innerWidth + "x" + window.innerHeight;
    if (v === lastViewport) return;
    lastViewport = v;
    scheduleBookRepaginate(180);
  }
  window.addEventListener("resize", onViewportChange);
  window.visualViewport?.addEventListener("resize", onViewportChange);

  window.StudyVaultBookEngine = {
    stats,
    ready: () => document.documentElement.getAttribute("data-book-ready") === "true" && !!L && L.done,
    pages: () => allPages().map(p => ({ c: p.c, u: p.u, why: p.why, part: p.part, frags: p.frags })),
    box: () => L && L.box,
    anchor: () => ({ ...loadAnchor() }),
    spread: () => curSpread,
    goToAnchor: (k, o) => { finishLayoutNow(); setAnchor(k, o); goToPage(Math.max(0, pageOfAnchor(allPages(), anchor))); setAnchor(k, o); },
    blocks: () => { buildContentModel(); return chapters.flatMap(c => c.blocks.map(b => ({ k: b.key, c: b.c, type: b.type, n: unitCount(b), len: b.el.textContent.length }))); },
    prepareProof: async range => { buildContentModel(); await loadAssets(); pendingPrintMode = "book"; prepareBookProofDom(range); },
    endProof: () => activePrintCleanup?.(),
    clearCache: () => { layoutCache.clear(); L = null; try { localStorage.removeItem(CACHE_KEY); } catch (e) {} }
  };

  document.addEventListener("DOMContentLoaded", function () {
    setTimeout(function () {
      classifyImages();
      applyTypographyAndDensity();
      document.documentElement.setAttribute("data-sv-paper", (S && S.get().paperTone) || "ivory");
      syncDefaultPageRule();
      bindBookInput();
      addImmersiveControls();
      if (rPrefs.readingMode === "book") {
        document.body.classList.add("book-mode-active");
        openBook();
      }
    }, 20);
  });
})();
