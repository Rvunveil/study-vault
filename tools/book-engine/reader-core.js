/* Study Vault Reader core: one Book Mode for every subject.
   Layers kept apart:
     1. Content     : the subject's own chapter DOM. Book Mode never moves or edits it.
     2. Pagination  : composeChapter() measures clones in a real page box and emits page records.
     3. Layout/turn : only the visible spread is built; StudyVaultTurn animates one leaf.
     4. Performance : time-sliced composition and a per-settings page cache.
   A subject supplies a small adapter (selectors plus optional hooks). See StudyVaultReader.create(). */
(function (global) {
  'use strict';
  if (global.StudyVaultReader) return;

  const ENGINE_VERSION = 'be3.1';
  const doc = document;

  function create(A) {
    const S = global.StudyVaultSettings;
    const subjectId = A.subjectId;
    const ANCHOR_KEY = 'studyvault:anchor:v1:' + subjectId;
    const OFFSET_KEY = 'studyvault:anchor-offset:v1:' + subjectId;
    const CACHE_KEY = 'studyvault:bookcache:v3:' + subjectId;

    const prefs = () => Object.assign({ fontSize: 18, lineHeight: 1.66, bookDensity: 'balanced', bookLayoutPref: 'auto', pageAnim: '3d', readingMode: 'scroll', hwEnabled: false, hwStyle: 'notebook', pageZoom: 1.0 },
      S ? S.get() : {}, A.prefs ? A.prefs() : {});

    let pageZoom = 1.0, panX = 0, panY = 0;

    let chapters = null;
    const blockByKey = new Map();
    const idToBlock = new Map();
    const keyOwner = new WeakMap();
    let extraKeys = 0;
    let L = null;
    const layoutCache = new Map();
    let anchor = null;
    let curSpread = 0;
    let curLayout = 'double';
    let jobTimer = null, repagTimer = null, buildToken = 0;
    let measureHost = null;
    let isBook = false;
    let scrollEntry = null;
    const imgDims = new Map();
    const stats = { composeMs: 0, firstSpreadMs: 0, previewMs: 0, pages: 0, turnMs: 0, cacheHit: false };
    const $ = id => doc.getElementById(id);

    // ------------------------------------------------------------ content model
    function classify(el) {
      const cl = el.classList, tag = el.tagName, name = el.getAttribute('class') || '';
      if (cl.contains('journal-cover')) return 'cover';
      if (A.headerSelector && el.matches(A.headerSelector)) return 'header';
      if (A.footerSelector && el.matches(A.footerSelector)) return 'footer';
      if (tag === 'HR') return 'hr';
      if (/^H[1-5]$/.test(tag) || cl.contains('part-heading')) return 'heading';
      if (tag === 'P') {
        const t = el.textContent.trim();
        const only = el.children.length === 1 && el.children[0].tagName === 'STRONG' && el.children[0].textContent.trim() === t;
        if (only && t.length < 96) return 'heading';
        if (el.querySelector('button, input, select, textarea, .katex, img, svg, table')) return 'atomic';
        if (t.length <= 60 && (/[:?]$/.test(t) || el.nextElementSibling?.classList.contains('kpi-callout'))) return 'leadin';
        return 'text';
      }
      if (tag === 'UL' || tag === 'OL') return 'list';
      if (cl.contains('table-wrap') && el.querySelector('table tbody')) return 'table';
      if (/diagram/.test(name) && el.querySelector('svg')) return 'diagram';
      if (cl.contains('orig-figure') || cl.contains('ai-visual-card') || tag === 'FIGURE') return el.querySelector('img') ? 'visual' : (el.querySelector('svg') ? 'diagram' : 'atomic');
      if (/formula-|math-block/.test(name) && !/memory-lab/.test(name)) return 'formula';
      if (/^(DIV|SECTION|ASIDE|ARTICLE|BLOCKQUOTE)$/.test(tag) && el.children.length >= 3 &&
          !Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) return 'group';
      if (/^(DIV|SECTION|ASIDE)$/.test(tag) && innerList(el) >= 0) return 'group';
      return 'atomic';
    }

    // A box whose bulk is one long child (a titled checklist, a titled card grid) splits along that child.
    function innerList(el) {
      if (el.children.length > 3) return -1;
      return Array.from(el.children).findIndex(c => /^(UL|OL|DIV|DL)$/.test(c.tagName) && c.children.length >= 6 &&
        !Array.from(c.childNodes).some(n => n.nodeType === 3 && n.textContent.trim()));
    }
    const unitsOf = (b, el) => (b.inner >= 0 ? (el || b.el).children[b.inner] : (el || b.el));

    // The ordered chapter list, read from the subject's own DOM.
    function sources() {
      const out = [];
      const canvas = doc.querySelector(A.canvasSelector);
      if (!canvas) return out;
      const chapterEls = Array.from(doc.querySelectorAll(A.chapterSelector));
      // material before the first chapter and after the last one keeps its own place in the book
      const front = [], back = [];
      Array.from(canvas.children).forEach(el => {
        if (chapterEls.includes(el) || el.matches('script, style, nav, footer, template') || chapterEls.some(c => el.contains(c) || c.contains(el)) || !el.textContent.trim()) return;
        const after = chapterEls.length && (chapterEls[chapterEls.length - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
        (after ? back : front).push(el);
      });
      if (front.length) out.push({ c: 0, root: canvas, title: A.frontTitle || doc.title.split('—')[0].trim() || 'Contents', items: front.map((el, i) => ({ el, key: i ? 'front_' + i : 'cover' })) });
      chapterEls.forEach((sec, idx) => {
        const c = A.chapterNumber ? A.chapterNumber(sec, idx) : idx + 1;
        const header = A.headerSelector ? sec.querySelector(A.headerSelector) : null;
        const body = A.bodySelector ? sec.querySelector(A.bodySelector) : sec;
        const footer = A.footerSelector ? sec.querySelector(A.footerSelector) : null;
        const items = [];
        if (header) items.push({ el: header, key: A.headerKey ? A.headerKey(c) : `c${c}_hdr` });
        let i = 0;
        Array.from(body ? body.children : []).forEach(el => {
          if (el === header || el === footer || el.matches('script, style, template')) return;
          items.push({ el, key: `${A.keyPrefix || 'c'}${c}_b${i++}` });
        });
        if (footer && !footer.hidden) items.push({ el: footer, key: `${A.keyPrefix || 'c'}${c}_footer` });
        const title = sec.getAttribute('data-q-title') || (header?.querySelector('h1, h2')?.textContent || '').trim() || ('Chapter ' + c);
        out.push({ c, root: sec, title, items });
      });
      if (back.length) out.push({ c: 99, root: canvas, title: A.backTitle || 'Closing', items: back.map((el, i) => ({ el, key: 'back_' + i })) });
      return out;
    }

    function register(ch, src) {
      ch.blocks = [];
      src.items.forEach(({ el, key }) => {
        let k = keyOwner.get(el);
        if (!k) {
          k = blockByKey.has(key) && blockByKey.get(key).el !== el ? `${key}_x${++extraKeys}` : key;
          keyOwner.set(el, k);
        }
        el.dataset.bookKey = k;
        const b = { key: k, el, type: classify(el), c: ch.c, i: ch.blocks.length };
        b.inner = b.type === 'group' && el.children.length <= 3 ? innerList(el) : -1;
        if (b.type === 'formula' && el.nextElementSibling?.matches('.pink-memory-hook, .pink-memory-trick')) b.keep = true;
        ch.blocks.push(b);
        blockByKey.set(k, b);
        if (el.id) idToBlock.set(el.id, b);
        el.querySelectorAll('[id]').forEach(n => idToBlock.set(n.id, b));
      });
      if (src.root.id) idToBlock.set(src.root.id, ch.blocks[0]);
    }

    function buildContentModel() {
      if (chapters) return;
      A.prepareContent?.();
      chapters = sources().map(src => { const ch = { c: src.c, title: src.title, root: src.root }; register(ch, src); return ch; });
      watchContent();
    }

    // Subject scripts may add or reveal things inside a chapter (labs, quizzes, explanations).
    let observer = null;
    const dirty = new Set();
    let dirtyTimer = null;
    function watchContent() {
      if (observer) return;
      observer = new MutationObserver(list => {
        if (!isBook || !chapters) return;
        list.forEach(m => {
          const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          const ci = chapters.findIndex(ch => (ch.c && ch.c !== 99) ? ch.root.contains(node) : ch.blocks.some(b => b.el.contains(node)));
          if (ci >= 0) dirty.add(ci);
        });
        if (!dirty.size) return;
        clearTimeout(dirtyTimer);
        dirtyTimer = setTimeout(refreshDirty, 40);
      });
      const canvas = doc.querySelector(A.canvasSelector);
      if (canvas) observer.observe(canvas, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'open', 'aria-expanded', 'disabled'] });
    }

    function refreshDirty() {
      if (!isBook || !L || !dirty.size) return;
      if (doc.activeElement?.closest?.('#svReaderRoot') && doc.activeElement.matches('input:not([type=checkbox]):not([type=radio]), textarea')) {
        dirtyTimer = setTimeout(refreshDirty, 600);   // never rebuild a page under someone's typing
        return;
      }
      finishLayoutNow();
      const src = sources();
      const keys = [];
      dirty.forEach(ci => {
        const ch = chapters[ci], s = src.find(x => x.c === ch.c);
        if (!s) return;
        register(ch, s);
        const out = [];
        const gen = composeChapter(ch, L.box, out);
        while (!gen.next().done) {}
        L.byChap[ci] = out; L.dirty = true;
        keys.push(ci);
      });
      dirty.clear();
      if (!keys.length) return;
      layoutCache.delete(L.sig);
      measureHost?.remove();
      const focusKey = doc.activeElement?.closest?.('[data-key]')?.dataset.key;
      const pages = allPages(), n = perSpread();
      const a = pendingFocus || anchor;
      const visible = a && pages.slice(curSpread * n, curSpread * n + n).some(p => p.frags.some(f => f.k === a.k));
      if (a && !visible) curSpread = Math.floor(Math.max(0, pageOfAnchor(pages, a)) / n);
      pendingFocus = null;
      renderSpread();
      if (focusKey) doc.querySelector(`#bookSpread [data-key="${focusKey}"] [aria-controls], #bookSpread [data-key="${focusKey}"] button`)?.focus({ preventScroll: true });
    }

    function unitCount(b) {
      if (b.type === 'text') return b.el.textContent.length;
      if (b.type === 'list' || b.type === 'group') return Math.max(1, unitsOf(b).children.length);
      if (b.type === 'table') return b.el.querySelector('table tbody').rows.length;
      return 1;
    }

    // ------------------------------------------------------------ assets
    function loadAssets() {
      const faces = [];
      if (doc.fonts) doc.fonts.forEach(f => { if (f.status !== 'loaded') faces.push(f.load().catch(() => {})); });
      const canvas = doc.querySelector(A.canvasSelector);
      const imgs = Array.from(canvas ? canvas.querySelectorAll('img') : []).filter(im => !imgDims.has(im.getAttribute('src')));
      const loads = imgs.map(im => new Promise(res => {
        const src = im.getAttribute('src');
        const probe = new Image();
        probe.onload = () => { imgDims.set(src, [probe.naturalWidth, probe.naturalHeight]); res(); };
        probe.onerror = () => res();
        probe.src = src;
      }));
      return Promise.race([Promise.all(faces.concat(loads)).then(() => (doc.fonts ? doc.fonts.ready : null)), new Promise(res => setTimeout(res, 6000))]);
    }

    // ------------------------------------------------------------ reader DOM
    function ensureDom() {
      if ($('svReaderRoot')) return;
      const root = doc.createElement('div');
      root.id = 'svReaderRoot';
      root.className = 'sv-reader';
      const slot = (side, cls) => `<section class="book-page-slot book-page-${cls}" id="book${side}Slot" aria-label="${side} page">
        <div class="book-running-head"><span id="book${side}HeadLeft"></span><span id="book${side}HeadRight"></span></div>
        <div class="book-page-flow ${A.flowClass || ''}" id="book${side}Flow"></div>
        <div class="book-running-foot"><span id="book${side}PageNum"></span>${side === 'Left' ? '<span id="bookSingleTotalFoot" style="display:none"></span>' : ''}</div></section>`;
      root.innerHTML = `
        <div class="sv-stage">
          <div class="sv-zoom-viewport" id="svZoomViewport">
            <div class="book-reader-shell" id="bookReaderShell" data-layout="double" aria-label="Book reading mode">
              <div class="book-binding"><div class="book-spread" id="bookSpread">
                <button type="button" class="book-edge-zone book-edge-prev" aria-label="Previous page"></button>
                <div class="book-thumb-zone book-thumb-left" id="bookThumbZoneLeft" role="button" tabindex="0" aria-label="Left-hand previous page gesture zone"><span class="book-thumb-grip" aria-hidden="true"></span></div>
                ${slot('Left', 'left')}${slot('Right', 'right')}
                <div class="book-thumb-zone book-thumb-right" id="bookThumbZone" role="button" tabindex="0" aria-label="Right-hand page turn gesture zone"><span class="book-thumb-grip" aria-hidden="true"></span><span class="book-thumb-br-cue" aria-hidden="true"></span></div>
                <button type="button" class="book-edge-zone book-edge-next" aria-label="Next page"></button>
              </div></div>
            </div>
            <div class="sv-zoom-reset-pill" id="svZoomResetPill" hidden><span id="svZoomFloatingVal">100%</span><button type="button" id="svBtnZoomResetFloating">Reset 100%</button></div>
          </div>
        </div>
        <div class="book-bottom-bar book-chrome" id="bookBottomBar">
          <div class="book-bar-group"><button type="button" class="book-nav-btn" id="btnBookPrev">‹ Prev</button><button type="button" class="book-nav-btn" id="btnBookScroll">Scroll</button></div>
          <div class="book-bar-group"><span class="book-page-status" id="bookStatusText" aria-live="polite"></span>
            <input type="number" class="book-page-jump" id="bookPageJumpInput" min="1" value="1" aria-label="Jump to page number">
            <span class="sv-density" role="group" aria-label="Page density">${['relaxed', 'balanced', 'compact'].map(d => `<button type="button" class="seg-opt" data-bar-density="${d}">${d[0].toUpperCase() + d.slice(1)}</button>`).join('')}</span>
            <span class="sv-zoom-ctrl" role="group" aria-label="Page zoom"><button type="button" id="svZoomOutBtn" aria-label="Zoom out page">−</button><span class="sv-zoom-val" id="svZoomVal" role="button" tabindex="0" title="Tap to reset zoom to 100%">100%</span><button type="button" id="svZoomInBtn" aria-label="Zoom in page">+</button></span></div>
          <div class="book-bar-group"><button type="button" class="book-nav-btn" id="btnBookImmersive" aria-label="Read full screen">⛶ Full page</button><button type="button" class="book-nav-btn book-proof-btn" id="btnBookProofPdf">Print Book PDF</button><button type="button" class="book-nav-btn" id="btnBookNext">Next ›</button></div>
        </div>
        <button type="button" class="bk-exit" id="btnBookImmersiveExit" aria-label="Exit full screen reading">⛶</button>`;
      doc.body.appendChild(root);
      if (!$('bookProofPrintRoot')) { const pr = doc.createElement('div'); pr.className = 'book-proof-print-root'; pr.id = 'bookProofPrintRoot'; pr.setAttribute('aria-hidden', 'true'); doc.body.appendChild(pr); }
      if (!$('bookProofDynamicPageRule')) { const st = doc.createElement('style'); st.id = 'bookProofDynamicPageRule'; doc.head.appendChild(st); }
      root.querySelector('.book-edge-prev').addEventListener('click', () => { if (performance.now() < swallowUntil || performance.now() < edgeSwallowUntil) return; turnPage(-1); });
      root.querySelector('.book-edge-next').addEventListener('click', () => { if (performance.now() < swallowUntil || performance.now() < edgeSwallowUntil) return; turnPage(1); });
      $('btnBookPrev').addEventListener('click', () => turnPage(-1));
      $('btnBookNext').addEventListener('click', () => turnPage(1));
      $('svZoomOutBtn').addEventListener('click', () => setPageZoom(pageZoom - 0.15, undefined, undefined, true));
      $('svZoomInBtn').addEventListener('click', () => setPageZoom(pageZoom + 0.15, undefined, undefined, true));
      $('svZoomVal').addEventListener('click', () => resetPageZoom());
      $('svBtnZoomResetFloating').addEventListener('click', () => resetPageZoom());
      $('btnBookScroll').addEventListener('click', () => api.setMode('scroll'));
      $('btnBookImmersive').addEventListener('click', () => setImmersive(true));
      $('btnBookImmersiveExit').addEventListener('click', () => setImmersive(false));
      $('btnBookProofPdf').addEventListener('click', () => printProof());
      $('bookPageJumpInput').addEventListener('change', e => jumpToPage(e.target.value));
      if (global.ResizeObserver) new ResizeObserver(() => { if (isBook && !doc.documentElement.classList.contains('printing-book-proof')) schedule(160); }).observe(root.querySelector('#svZoomViewport'));
      root.querySelectorAll('[data-bar-density]').forEach(b => b.addEventListener('click', () => (A.setDensity ? A.setDensity(b.dataset.barDensity) : S?.update({ bookDensity: b.dataset.barDensity }))));
      bindInput();
    }

    const shellEl = () => $('bookReaderShell');

    function detectLayout() {
      const p = prefs();
      if (p.bookLayoutPref === 'double') return 'double';
      if (p.bookLayoutPref === 'single') return 'single';
      return (global.innerWidth >= 900 && global.innerWidth > global.innerHeight * 1.08) ? 'double' : 'single';
    }

    const focusing = () => doc.documentElement.getAttribute('data-sv-focus') === 'active';

    function applyGeometry() {
      const root = $('svReaderRoot'), shell = shellEl(), p = prefs();
      const bar = doc.querySelector(A.topbarSelector || 'header.topbar, .topbar');
      let top = 0;
      if (bar && !focusing() && !doc.body.classList.contains('bk-immersive')) {
        bar.setAttribute('data-sv-topbar', '');
        top = Math.max(0, Math.round(bar.getBoundingClientRect().bottom));
      }
      root.style.top = Math.min(top, global.innerHeight * 0.3) + 'px';
      curLayout = detectLayout();
      shell.setAttribute('data-layout', curLayout);
      shell.setAttribute('data-book-density', p.bookDensity);
      root.querySelectorAll('[data-bar-density]').forEach(b => b.classList.toggle('active', b.dataset.barDensity === p.bookDensity));
      const h = shell.clientHeight || (global.innerHeight - 40);
      const natural = curLayout === 'double' ? Math.round(h * 0.965 * 2) : Math.round(h * 0.86);
      const userMax = p.pageMaxWidth >= 1380 ? 4000 : (p.pageMaxWidth || 4000);
      shell.style.setProperty('--bk-max-w', Math.min(natural, curLayout === 'double' ? Math.max(userMax, 700) : Math.min(userMax, 900)) + 'px');
      shell.style.setProperty('--bk-gutter-pad', Math.max(-8, ((p.gutterWidth ?? 26) - 26) / 2) + 'px');
      shell.style.setProperty('--bk-edge-w', Math.max(20, Math.min(46, (p.marginOuter || 24) - 1)) + 'px');
      shell.style.setProperty('--sv-g-left-w', Math.max(8, Math.min(34, Number(p.gestureLeftWidthPct) || 20)) + '%');
      shell.style.setProperty('--sv-g-right-w', Math.max(8, Math.min(34, Number(p.gestureRightWidthPct) || 20)) + '%');
    }

    function clampPan(z, x, y) {
      const vp = $('svZoomViewport'), sh = shellEl();
      if (!vp || !sh || z <= 1.01) return { x: 0, y: 0 };
      const vw = vp.clientWidth || 1, vh = vp.clientHeight || 1;
      const maxX = Math.max(0, (vw * z - vw) / 2 + 24);
      const maxY = Math.max(0, (vh * z - vh) / 2 + 24);
      return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
    }

    function applyPageZoomDom(z, x, y, persist) {
      const clamped = Math.min(2.5, Math.max(0.75, Number(z) || 1));
      const cleanZ = Math.abs(clamped - 1) <= 0.015 ? 1 : Number(clamped.toFixed(3));
      const pt = clampPan(cleanZ, x ?? panX, y ?? panY);
      pageZoom = cleanZ; panX = pt.x; panY = pt.y;
      const sh = shellEl();
      if (sh) {
        sh.style.transform = cleanZ === 1 && panX === 0 && panY === 0 ? '' : `translate3d(${panX.toFixed(1)}px,${panY.toFixed(1)}px,0) scale(${cleanZ})`;
        sh.classList.toggle('is-page-zoomed', cleanZ > 1.03);
      }
      const pct = Math.round(cleanZ * 100) + '%';
      const zv = $('svZoomVal'), fv = $('svZoomFloatingVal'), rp = $('svZoomResetPill');
      if (zv) zv.textContent = pct;
      if (fv) fv.textContent = pct;
      if (rp) rp.hidden = cleanZ === 1;
      if (persist && S && Math.abs((S.get().pageZoom || 1) - cleanZ) > 0.01) S.update({ pageZoom: Number(cleanZ.toFixed(2)) }, { silent: true });
    }

    function setPageZoom(z, cx, cy, persist) {
      const vp = $('svZoomViewport');
      const prevZ = pageZoom;
      const nextZ = Math.min(2.5, Math.max(0.75, Number(z) || 1));
      if (vp && cx !== undefined && cy !== undefined) {
        const r = vp.getBoundingClientRect();
        const dx = cx - (r.left + r.width / 2);
        const dy = cy - (r.top + r.height / 2);
        const f = nextZ / prevZ;
        applyPageZoomDom(nextZ, dx - (dx - panX) * f, dy - (dy - panY) * f, persist);
      } else {
        applyPageZoomDom(nextZ, panX, panY, persist);
      }
    }

    function resetPageZoom() { applyPageZoomDom(1, 0, 0, true); }

    function measureBox() {
      const lf = $('bookLeftFlow'), rf = $('bookRightFlow');
      const pz = Math.abs(pageZoom - 1) > 0.01 ? pageZoom : 1;
      let { width: w, height: h } = lf.getBoundingClientRect();
      const r = rf.getBoundingClientRect();
      if (curLayout === 'double' && r.width > 0) { w = Math.min(w, r.width); h = Math.min(h, r.height); }
      w /= pz; h /= pz;
      // one pixel narrower than the narrowest page, so a fractional width can never add a line
      return { W: Math.floor(w) - 1, H: Math.floor(h) };
    }

    function imgPrefsSig() {
      const V = global.StudyVaultViewer;
      if (!V || !V.exportImagePrefs) return '';
      try {
        const p = JSON.parse(V.exportImagePrefs()).imagePrefs || {};
        return Object.keys(p).sort().map(k => k + ':' + p[k].scalePct + p[k].align[0]).join(',');
      } catch (e) { return ''; }
    }

    function signature(box) {
      const g = prefs();
      return [ENGINE_VERSION, curLayout, box.W, box.H, g.hwEnabled, g.hwStyle, g.fontSize, g.lineHeight, g.bookDensity, g.hwFontScale, g.headingScale, g.formulaScale,
        g.memoryHookScale, g.tableFontScale, g.captionScale, g.paragraphSpacing, g.letterSpacing, g.sectionSpacing, g.marginInner, g.marginOuter, g.marginTop, g.marginBottom, g.gutterWidth, g.pageMaxHeightPct,
        g.imgSizePreset, g.imgMaxHeightPct, g.imgWidthPct, g.imgSpacing, g.showCaptions, g.imgFrameStyle, g.formulaPadScale, g.formulaGapScale, g.tableDensity, g.tableColGapScale, g.pinkHookStyle, g.aiPanelStyle,
        g.showBookHeaders, g.showBookFooters, imgPrefsSig()].join('|');
    }

    function imageCap(box, nw, nh) {
      const g = prefs();
      const mod = Number(getComputedStyle(doc.documentElement).getPropertyValue('--sv-img-max-h-mod')) || 1;
      const baseF = { compact: 0.27, balanced: 0.32, relaxed: 0.37 }[g.bookDensity] || 0.32;
      const ar = nw / nh;
      const f = ar <= 0.85 ? baseF * 1.18 : (ar >= 1.55 ? baseF * 0.92 : baseF);
      return { maxH: Math.round(Math.min(box.H * 0.66, Math.max(90, box.H * f * mod))), widthPct: (g.imgWidthPct || 100) / 100 };
    }

    // ------------------------------------------------------------ fragment -> DOM
    function textPoint(root, off) {
      const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n, acc = 0, last = null;
      while ((n = w.nextNode())) {
        if (acc + n.length >= off) return [n, off - acc];
        acc += n.length; last = n;
      }
      return last ? [last, last.length] : [root, 0];
    }

    function sliceText(el, s, e) {
      if (e < el.textContent.length) { const r = doc.createRange(); const [n, o] = textPoint(el, e); r.setStart(n, o); r.setEnd(el, el.childNodes.length); r.deleteContents(); }
      if (s > 0) { const r = doc.createRange(); const [n, o] = textPoint(el, s); r.setStart(el, 0); r.setEnd(n, o); r.deleteContents(); }
    }

    function materialise(f, box) {
      const b = blockByKey.get(f.k);
      const el = b.el.cloneNode(true);
      el.removeAttribute('data-book-key');
      el.dataset.key = f.k;
      const fields = b.el.matches('input, select, textarea') ? [b.el] : b.el.querySelectorAll('input, select, textarea');
      if (fields.length) {
        const copies = el.querySelectorAll('input, select, textarea');
        fields.forEach((src, i) => { if (copies[i]) { if (src.type === 'checkbox' || src.type === 'radio') copies[i].checked = src.checked; else if (src.type !== 'file') copies[i].value = src.value; } });
      }
      const strip = n => { if (n.id && !n.closest('svg')) { n.dataset.oid = n.id; n.removeAttribute('id'); } };
      strip(el);
      el.querySelectorAll('[id]').forEach(strip);
      el.querySelectorAll('label[for]').forEach(l => l.removeAttribute('for'));
      el.querySelectorAll('input[type=radio][name]').forEach(r => { r.name = 'bk_' + r.name; });
      el.classList.remove('flash-highlight');

      const total = unitCount(b);
      if (f.s > 0 || f.e < total) {
        if (b.type === 'text') sliceText(el, f.s, f.e);
        else if (b.type === 'list' || b.type === 'group') {
          const host = unitsOf(b, el);
          Array.from(host.children).forEach((li, i) => { if (i < f.s || i >= f.e) li.remove(); });
          if (el.tagName === 'OL') el.setAttribute('start', String((Number(b.el.getAttribute('start')) || 1) + f.s));
          if (b.inner >= 0) Array.from(el.children).forEach((c, i) => { if ((i < b.inner && f.s > 0) || (i > b.inner && f.e < total)) c.remove(); });
        } else if (b.type === 'table') {
          Array.from(el.querySelector('table tbody').rows).forEach((tr, i) => { if (i < f.s || i >= f.e) tr.remove(); });
          if (f.e < total) el.querySelector('table tfoot')?.remove();
        }
        if (f.s > 0) el.classList.add('bk-cont');
        if (f.e < total) el.classList.add('bk-more');
      }
      if (f.t) el.classList.add('bk-tight');

      const images = el.tagName === 'IMG' ? [el] : el.querySelectorAll('img');
      images.forEach(im => {
        const d = imgDims.get(im.getAttribute('src'));
        im.setAttribute('loading', 'eager');
        im.setAttribute('draggable', 'false');
        const custom = global.StudyVaultViewer?.getImagePref?.(im);
        const scaleF = custom ? (custom.scalePct / 100) : 1;
        if (!d || d[0] < 64) return;
        const [nw, nh] = d;
        const cap = imageCap(box, nw, nh);
        const baseMaxH = f.ih ? Math.min(cap.maxH, f.ih) : cap.maxH;
        const baseMaxW = Math.max(60, (box.W - 26) * Math.min(1, cap.widthPct));
        const baseK = Math.min(baseMaxH / nh, baseMaxW / nw, 1.35);
        const k = scaleF === 1 ? baseK : Math.min(baseK * scaleF, (box.W - 26) / nw, (box.H * 0.82) / nh);
        const alignCss = custom && custom.align === 'left' ? 'margin-left:0 !important;margin-right:auto !important;'
          : (custom && custom.align === 'right' ? 'margin-left:auto !important;margin-right:0 !important;' : '');
        const maxWClip = scaleF < 1 ? `${Math.round(scaleF * 100)}%` : '100%';
        const hCss = scaleF < 1 ? `height:auto !important;aspect-ratio:${nw}/${nh};` : `height:${Math.floor(nh * k)}px !important;`;
        im.style.cssText += `;width:${Math.floor(nw * k)}px !important;${hCss}max-width:${maxWClip} !important;max-height:none !important;min-height:0 !important;object-fit:contain;${alignCss}`;
      });
      if (b.type === 'diagram') {
        const maxHBase = f.ih || Math.round(box.H * 0.5);
        el.querySelectorAll('svg').forEach(sv => {
          if (sv.closest('.katex, button') || sv.parentElement.closest('svg')) return;
          const vb = (sv.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
          const vw = vb[2] || Number(sv.getAttribute('width')) || 800, vh = vb[3] || Number(sv.getAttribute('height')) || 300;
          if (vw < 64) return;
          const custom = global.StudyVaultViewer?.getImagePref?.(sv);
          const scaleF = custom ? (custom.scalePct / 100) : 1;
          const baseK = Math.min((box.W - 34) / vw, maxHBase / vh);
          const k = scaleF === 1 ? baseK : Math.min(baseK * scaleF, (box.W - 34) / vw, (box.H * 0.82) / vh);
          sv.style.cssText += `;width:${Math.floor(vw * k)}px !important;height:${Math.floor(vh * k)}px !important;min-width:0 !important;max-width:100% !important;max-height:none !important;`;
        });
      }
      if (f.z) el.style.zoom = String(f.z);
      return el;
    }

    // Shrinks only the over-wide formula or table inside a placed block (never clips, never scrolls sideways).
    function fitWidths(el) {
      el.querySelectorAll('.katex-display > .katex').forEach(k => {
        const holder = k.parentElement, need = k.getBoundingClientRect().width, have = holder.clientWidth;
        if (have > 0 && need > have + 1) k.style.fontSize = (Math.max(0.45, have / need) * 1.2).toFixed(3) + 'em';
      });
      el.querySelectorAll('table').forEach(t => {
        const holder = t.parentElement;
        if (holder.clientWidth > 0 && t.offsetWidth > holder.clientWidth + 1) t.style.zoom = String(Math.max(0.45, (holder.clientWidth - 1) / t.offsetWidth));
      });
      const own = el.parentElement;
      if (own) {
        const need = Math.max(el.getBoundingClientRect().width, el.scrollWidth), have = own.clientWidth;
        if (have > 0 && need > have + 3 && !el.style.zoom) el.style.zoom = String(Math.max(0.55, have / need));
      }
    }

    // ------------------------------------------------------------ measurement
    function ensureHost(box) {
      if (!measureHost) {
        measureHost = doc.createElement('div');
        measureHost.className = 'book-page-flow bk-measure ' + (A.flowClass || '');
        measureHost.setAttribute('aria-hidden', 'true');
      }
      if (measureHost.parentElement !== shellEl()) shellEl().appendChild(measureHost);
      measureHost.style.width = box.W + 'px';
      measureHost.textContent = '';
      return measureHost;
    }

    function bottomOf(host) {
      const last = host.lastElementChild;
      return last ? last.getBoundingClientRect().bottom - host.getBoundingClientRect().top : 0;
    }

    function place(host, f, box) { const el = materialise(f, box); host.appendChild(el); fitWidths(el); return el; }
    const lineHeightOf = el => { const cs = getComputedStyle(el); return parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5; };

    // Largest fragment of block b (starting at unit s) that still fits below the current content.
    function trySplit(host, b, s, box, limit) {
      const total = unitCount(b);
      if (b.type === 'text') {
        const text = b.el.textContent, cuts = [];
        const re = /\s+/g; let m;
        re.lastIndex = s;
        while ((m = re.exec(text))) if (m.index > s) cuts.push(m.index + m[0].length);
        if (cuts.length < 3) return null;
        const probe = place(host, { k: b.key, s, e: total }, box);
        const lh = lineHeightOf(probe), fullH = probe.getBoundingClientRect().height;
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
          const head = place(host, f, box); const headH = head.getBoundingClientRect().height; head.remove();
          const tail = place(host, { k: b.key, s: cuts[best], e: total }, box); const tailH = tail.getBoundingClientRect().height; tail.remove();
          if (headH < lh * 1.7) return null;
          if (tailH >= lh * 1.7) return f;
          room -= lh;
        }
        return null;
      }
      if (b.type === 'list' || b.type === 'table' || b.type === 'group') {
        const minHead = b.type === 'group' ? (s === 0 ? 2 : 1) : 2, minTail = b.type === 'table' ? 2 : 1;
        const remaining = total - s;
        if (remaining < minHead + minTail || (b.type === 'table' && remaining < 5)) return null;
        if (b.type === 'group') {
          const probe = place(host, { k: b.key, s, e: total }, box); const h = probe.getBoundingClientRect().height; probe.remove();
          if (h < box.H * 0.45) return null;
        }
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
      const full = { k: b.key, s: 0, e: unitCount(b) };
      let el = place(host, full, box);
      const over = bottomOf(host) - limit, h = el.getBoundingClientRect().height;
      const media = el.querySelector(b.type === 'diagram' ? 'svg' : 'img');
      const mediaH = media ? media.getBoundingClientRect().height : 0;
      el.remove();
      if ((b.type === 'visual' || b.type === 'diagram') && mediaH) {
        const target = Math.floor(mediaH - over - 2);
        if (target >= Math.max(b.type === 'diagram' ? 130 : 96, mediaH * 0.58)) {
          const f = { ...full, ih: target };
          el = place(host, f, box); const ok = bottomOf(host) <= limit; el.remove();
          if (ok) return f;
        }
      }
      if (over <= h * 0.2) {
        const f = { ...full, t: 1 };
        el = place(host, f, box); const ok = bottomOf(host) <= limit; el.remove();
        if (ok) return f;
      }
      return null;
    }

    function limitFor(box) {
      const g = prefs();
      const d = { compact: 1, balanced: 0.99, relaxed: 0.93 }[g.bookDensity] || 0.99;
      return Math.floor(box.H * d * Math.min(1, (g.pageMaxHeightPct || 98) / 98)) - 1;
    }

    const keepsNext = b => b.type === 'heading' || b.type === 'leadin' || b.type === 'header' || b.keep;

    function measureFrags(frags, box) { const host = ensureHost(box); frags.forEach(f => place(host, f, box)); return bottomOf(host); }

    // ------------------------------------------------------------ composer (generator, time-sliceable)
    function* composeChapter(ch, box, out, fromBlock, fromUnit) {
      const limit = limitFor(box);
      let host = ensureHost(box), page = null, section = ch.title;
      const headingText = b => b.el.textContent.replace(/\s+/g, ' ').trim().slice(0, 64);
      for (let n = 0; n < (fromBlock || 0); n++) if (ch.blocks[n].type === 'heading') section = headingText(ch.blocks[n]);
      const open = () => { page = { c: ch.c, frags: [], u: 0, part: section, why: '' }; host = ensureHost(box); };
      const close = why => {
        while (page.frags.length > 1 && blockByKey.get(page.frags[page.frags.length - 1].k).type === 'hr') { page.frags.pop(); host.lastElementChild.remove(); }
        page.u = Math.min(1, bottomOf(host) / box.H);
        page.why = why;
        out.push(page);
      };
      open();
      let i = fromBlock || 0, s = fromUnit || 0;
      while (i < ch.blocks.length) {
        if (measureHost.childElementCount !== page.frags.length) { host = ensureHost(box); page.frags.forEach(f => place(host, f, box)); }
        const b = ch.blocks[i], total = unitCount(b);
        if (b.type === 'hr' && !page.frags.length) { i++; continue; }
        if (b.type === 'heading') section = headingText(b);
        if (!page.frags.length) page.part = section;
        const f = { k: b.key, s, e: total };
        const el = place(host, f, box);
        if (bottomOf(host) <= limit) { page.frags.push(f); i++; s = 0; yield; continue; }
        el.remove();
        const part = trySplit(host, b, s, box, limit);
        if (part) { page.frags.push(part); place(host, part, box); close('continues: ' + b.type); s = part.e; open(); yield; continue; }
        if (s === 0 && page.frags.length && /visual|diagram|formula|atomic|cover|footer|group/.test(b.type)) {
          const sq = trySqueeze(host, b, box, limit);
          if (sq) { page.frags.push(sq); place(host, sq, box); i++; yield; continue; }
        }
        if (!page.frags.length) {                        // taller than a page by itself
          const probe = place(host, f, box);
          const z = Math.max(0.6, Math.floor((limit / bottomOf(host)) * 97) / 100);
          probe.remove();
          const zf = { ...f, z };
          page.frags.push(zf); place(host, zf, box); i++; s = 0;
          close('oversize block fitted');
          open(); yield; continue;
        }
        let carry = 0;
        for (let n = page.frags.length - 1; n >= 0; n--) {
          const pb = blockByKey.get(page.frags[n].k);
          if (keepsNext(pb) || pb.type === 'hr') carry++; else break;
        }
        if (carry && carry < page.frags.length) {
          for (let n = 0; n < carry; n++) { const back = page.frags.pop(); host.lastElementChild.remove(); i = blockByKey.get(back.k).i; s = back.s; }
          section = page.part;
          page.frags.forEach(fr => { const pb = blockByKey.get(fr.k); if (pb.type === 'heading') section = headingText(pb); });
          close('kept heading with next block');
        } else if (carry) {
          const probe = place(host, f, box);
          const h = probe.getBoundingClientRect().height, over = bottomOf(host) - limit;
          probe.remove();
          const z = Math.floor(((h - over) / h) * 97) / 100;
          if (z >= 0.6) { const zf = { ...f, z }; page.frags.push(zf); place(host, zf, box); i++; s = 0; close('fitted under heading'); }
          else close(`next ${b.type} too tall to join its heading`);
        } else close(`next ${b.type} did not fit and cannot split`);
        open();
        yield;
      }
      if (page.frags.length) close('chapter end');
      balanceTail(out, box, limit);
    }

    // The last page of a chapter borrows from its neighbour so a chapter never ends on a stranded line.
    function balanceTail(pages, box, limit) {
      if (pages.length < 2) return;
      const last = pages[pages.length - 1], prev = pages[pages.length - 2];
      let guard = 0;
      while (last.u < 0.34 && prev.frags.length > 2 && guard++ < 12) {
        let n = 1;
        while (n < prev.frags.length - 1 && keepsNext(blockByKey.get(prev.frags[prev.frags.length - n - 1].k))) n++;
        const joined = prev.frags.slice(-n), rest = prev.frags.slice(0, -n);
        if (!rest.length) break;
        const head = last.frags.slice(), end = joined[joined.length - 1];
        if (head.length && end.k === head[0].k && end.e === head[0].s) { joined[joined.length - 1] = { ...end, e: head[0].e }; head.shift(); }
        const nextFrags = joined.concat(head);
        const hNext = measureFrags(nextFrags, box), hPrev = measureFrags(rest, box);
        if (hNext > limit || hPrev / box.H < 0.52 || hPrev < hNext - box.H * 0.16) break;
        prev.frags = rest; prev.u = hPrev / box.H; prev.why = 'balanced chapter ending';
        last.frags = nextFrags; last.u = hNext / box.H;
      }
    }

    // ------------------------------------------------------------ layout & scheduler
    function newLayout(sig, box) { return { sig, box, byChap: chapters.map(() => null), next: 0, gen: null, partial: null, done: false, busyMs: 0 }; }

    function allPages() {
      const arr = [];
      if (!L) return arr;
      for (let c = 0; c < L.byChap.length; c++) {
        if (!L.byChap[c]) { if (L.partial && c === L.next) arr.push(...L.partial); break; }
        arr.push(...L.byChap[c]);
      }
      return arr;
    }

    function stepLayout(budget) {
      const t0 = performance.now();
      while (!L.done && performance.now() - t0 < budget) {
        if (!L.gen) { L.partial = []; L.gen = composeChapter(chapters[L.next], L.box, L.partial); }
        if (L.gen.next().done) { L.byChap[L.next] = L.partial; L.partial = null; L.gen = null; L.next++; if (L.next >= chapters.length) L.done = true; }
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

    let versionMemo = null;
    function contentVersion() {
      if (!versionMemo) versionMemo = ENGINE_VERSION + ':' + chapters.reduce((a, c) => a + c.blocks.reduce((x, b) => x + b.el.textContent.length, c.blocks.length), 0);
      return versionMemo;
    }
    function persistLayout() {
      if (L.dirty) return;
      try {
        const store = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]').filter(x => x.sig !== L.sig && x.v === contentVersion());
        store.unshift({ v: contentVersion(), sig: L.sig, byChap: L.byChap });
        localStorage.setItem(CACHE_KEY, JSON.stringify(store.slice(0, 2)));
      } catch (e) { try { localStorage.removeItem(CACHE_KEY); } catch (x) {} }
    }
    function restorePersisted(sig, box) {
      try {
        const hit = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]').find(x => x.sig === sig && x.v === contentVersion());
        if (!hit || !hit.byChap.every(c => c.every(p => p.frags.every(f => blockByKey.has(f.k))))) return null;
        const lay = newLayout(sig, box);
        lay.byChap = hit.byChap; lay.next = chapters.length; lay.done = true; lay.reported = true;
        return lay;
      } catch (e) { return null; }
    }

    // ------------------------------------------------------------ anchors
    function loadAnchor() {
      if (anchor) return anchor;
      try {
        const a = JSON.parse(localStorage.getItem(OFFSET_KEY) || 'null'), key = localStorage.getItem(ANCHOR_KEY);
        if (a && (!key || key === a.k)) return (anchor = a);
        if (key) return (anchor = { k: key.replace(/_part\d+$/, ''), o: 0 });
      } catch (e) {}
      return (anchor = { k: 'cover', o: 0 });
    }
    function setAnchor(k, o) {
      anchor = { k, o: o || 0 };
      try { localStorage.setItem(ANCHOR_KEY, k); localStorage.setItem(OFFSET_KEY, JSON.stringify(anchor)); } catch (e) {}
      A.onAnchor?.(k, blockByKey.get(k)?.c || 0);
    }
    function pageOfAnchor(pages, a) {
      const b = blockByKey.get(a.k);
      if (!b) return 0;
      let fallback = -1;
      for (let p = 0; p < pages.length; p++) {
        for (const f of pages[p].frags) {
          if (f.k === a.k) { if (a.o >= f.s && a.o < f.e) return p; fallback = p; }
          else if (fallback < 0) { const fb = blockByKey.get(f.k); if (fb && fb.c === b.c && fb.i > b.i) return p; }
        }
      }
      return fallback;
    }
    const perSpread = () => (curLayout === 'double' ? 2 : 1);
    function anchorFromSpread() { const f = allPages()[curSpread * perSpread()]?.frags[0]; if (f) setAnchor(f.k, f.s); }

    // ------------------------------------------------------------ rendering
    function headText(page, side) {
      if (!page) return [A.label, ''];
      const ch = chapters.find(c => c.c === page.c);
      const q = page.c === 99 ? 'CLOSING' : (page.c ? (A.chapterLabel ? A.chapterLabel(page.c, ch) : `CHAPTER ${page.c}`) : 'CONTENTS');
      const title = ch?.title || '';
      if (curLayout === 'single') return [`${A.label} · ${q}`, (page.part || title).toUpperCase()];
      return side === 0 ? [`${A.label} · ${q}`, page.c ? title.toUpperCase() : ''] : ['', (page.part || title).toUpperCase()];
    }

    function fillFlow(flow, page, box) {
      flow.textContent = '';
      flow.scrollTop = 0;
      if (!page) { flow.innerHTML = '<div class="book-verso-break"><div class="verso-ornament">❦</div><div>End of Study Journal</div></div>'; return; }
      const frag = doc.createDocumentFragment();
      page.frags.forEach(f => frag.appendChild(materialise(f, box)));
      flow.appendChild(frag);
      Array.from(flow.children).forEach(fitWidths);
      flow.classList.toggle('bk-scrollable', flow.scrollHeight > flow.clientHeight + 4);
    }

    function slotRefs(side) {
      const n = side === 0 ? 'Left' : 'Right';
      return { slot: $(`book${n}Slot`), flow: $(`book${n}Flow`), h1: $(`book${n}HeadLeft`), h2: $(`book${n}HeadRight`), num: $(`book${n}PageNum`) };
    }

    function paintSide(side, pages, idx) {
      const r = slotRefs(side), page = pages[idx] || null, [a, b] = headText(page, side);
      r.h1.textContent = a; r.h2.textContent = b;
      r.num.textContent = page ? String(idx + 1).padStart(2, '0') : '';
      fillFlow(r.flow, page, L.box);
      r.slot.dataset.page = page ? String(idx + 1) : '';
    }

    function renderSpread() {
      if (!L) return;
      const t0 = performance.now(), pages = allPages(), n = perSpread();
      const max = Math.max(0, Math.ceil(pages.length / n) - 1);
      curSpread = Math.min(max, Math.max(0, curSpread));
      paintSide(0, pages, curSpread * n);
      if (n === 2) paintSide(1, pages, curSpread * n + 1);
      updateChrome(pages);
      stats.turnMs = Math.round((performance.now() - t0) * 10) / 10;
      global.StudyVaultHighlights?.refresh?.();
    }

    function updateChrome(pages) {
      const n = perSpread(), first = curSpread * n, total = pages.length;
      const max = Math.max(0, Math.ceil(total / n) - 1), more = L && !L.done ? '+' : '';
      $('bookStatusText').textContent = n === 2 && pages[first + 1] ? `Pages ${first + 1}–${first + 2} of ${total}${more}` : `Page ${first + 1} of ${total}${more}`;
      const tf = $('bookSingleTotalFoot');
      tf.style.display = n === 1 ? 'inline' : 'none'; tf.textContent = `of ${total}${more}`;
      $('btnBookPrev').disabled = curSpread <= 0;
      $('btnBookNext').disabled = curSpread >= max;
      const inp = $('bookPageJumpInput');
      if (doc.activeElement !== inp) { inp.max = String(total); inp.value = String(first + 1); }
      const pf = $('progressFill');
      if (pf) pf.style.width = (max ? (curSpread / max) * 100 : 100).toFixed(1) + '%';
      if (pages[first]) A.onPage?.(pages[first].c);
    }

    function setBusy(msg) {
      let el = $('bkBusy');
      if (!msg) { el?.remove(); return; }
      if (!el) { el = doc.createElement('div'); el.id = 'bkBusy'; el.className = 'bk-busy'; el.setAttribute('role', 'status'); shellEl().appendChild(el); }
      el.textContent = msg;
    }

    const slicer = new MessageChannel();
    let sliceTask = null;
    slicer.port1.onmessage = () => { const f = sliceTask; sliceTask = null; f?.(); };
    const nextSlice = f => { sliceTask = f; slicer.port2.postMessage(0); };

    const markReady = on => { if (on) doc.documentElement.setAttribute('data-book-ready', 'true'); else doc.documentElement.removeAttribute('data-book-ready'); };

    async function openBook() {
      if (!isBook) return;
      const token = ++buildToken, t0 = performance.now();
      ensureDom();
      buildContentModel();
      clearTimeout(jobTimer);
      turner.cancel();
      markReady(false);
      applyGeometry();
      await loadAssets();
      if (token !== buildToken || !isBook) return;
      applyGeometry();
      const box = measureBox();
      if (box.W < 120 || box.H < 160) return;
      const sig = signature(box), a = loadAnchor();
      const hit = (L && L.sig === sig && L) || layoutCache.get(sig) || restorePersisted(sig, box);
      stats.cacheHit = !!hit;
      L = hit || newLayout(sig, box);
      let rendered = false;
      const show = p => { rendered = true; curSpread = Math.floor(p / perSpread()); setBusy(''); renderSpread(); noteFocusSpread(); stats.firstSpreadMs = Math.round(performance.now() - t0); markReady(true); };
      if (L.done) return show(Math.max(0, pageOfAnchor(allPages(), a)));
      preview(a, box);
      stats.previewMs = Math.round(performance.now() - t0);
      const finish = () => {
        if (token !== buildToken) return;
        stepLayout(rendered ? 14 : 40);
        if (rendered) updateChrome(allPages());
        else {
          const pages = allPages(), p = pageOfAnchor(pages, a);
          if (L.done) show(Math.max(0, p));
          else if (p >= 0 && pages.length >= Math.floor(p / perSpread()) * perSpread() + perSpread()) show(p);
          else setBusy(`Numbering pages… ${Math.round((L.next / chapters.length) * 100)}%`);
        }
        if (!L.done) { if (rendered) jobTimer = setTimeout(finish, 0); else nextSlice(finish); } else updateChrome(allPages());
      };
      jobTimer = setTimeout(finish, 30);
    }

    // The pages that begin exactly at the reading position, composed on their own while numbering catches up.
    function preview(a, box) {
      const b = blockByKey.get(a.k);
      if (!b) return;
      const out = [];
      const gen = composeChapter(chapters.find(c => c.c === b.c), box, out, b.i, a.o > 0 && a.o < unitCount(b) ? a.o : 0);
      while (out.length < perSpread() && !gen.next().done) {}
      for (let side = 0; side < perSpread(); side++) {
        const r = slotRefs(side), [x, y] = headText(out[side], side);
        r.h1.textContent = x; r.h2.textContent = y; r.num.textContent = '·'; r.slot.dataset.page = '';
        fillFlow(r.flow, out[side], box);
      }
      measureHost.textContent = '';
      setBusy('Numbering pages…');
    }

    function schedule(delay) {
      if (!isBook) return;
      clearTimeout(repagTimer);
      repagTimer = setTimeout(() => {
        if (!isBook) return;
        if (L) { applyGeometry(); if (L.sig === signature(measureBox())) return; }
        openBook();
      }, typeof delay === 'number' ? delay : 140);
    }

    // ------------------------------------------------------------ navigation
    const turner = global.StudyVaultTurn.create({
      perSpread, getSpread: () => curSpread, setSpread: v => { curSpread = v; }, render: renderSpread,
      chrome: () => updateChrome(allPages()),
      maxSpread: () => Math.max(0, Math.ceil(allPages().length / perSpread()) - 1),
      spreadEl: () => $('bookSpread'), animStyle: () => prefs().pageAnim,
      paint: (side, spread) => paintSide(side, allPages(), spread * perSpread() + side),
      buildSlot: (side, spread) => {
        const idx = spread * perSpread() + side, pages = allPages(), page = pages[idx] || null;
        const [a, b] = headText(page, side), n = side === 0 ? 'Left' : 'Right';
        const clone = slotRefs(side).slot.cloneNode(true);
        clone.removeAttribute('id');
        clone.querySelectorAll('[id]').forEach(el => { if (!el.closest('svg')) el.removeAttribute('id'); });
        const spans = clone.querySelectorAll('.book-running-head span');
        if (spans[0]) spans[0].textContent = a;
        if (spans[1]) spans[1].textContent = b;
        const fspan = clone.querySelector('.book-running-foot span');
        if (fspan) fspan.textContent = page ? String(idx + 1).padStart(2, '0') : '';
        const fl = clone.querySelector('.book-page-flow');
        if (fl) fillFlow(fl, page, L.box);
        clone.dataset.page = page ? String(idx + 1) : '';
        clone.dataset.svSlot = n;
        return clone;
      },
      fitWrap: wrap => wrap.querySelectorAll('.book-page-flow').forEach(fl => Array.from(fl.children).forEach(fitWidths)),
      snapshot: (side) => {
        const c = slotRefs(side).slot.cloneNode(true);
        c.removeAttribute('id');
        c.querySelectorAll('[id]').forEach(n => { if (!n.closest('svg')) n.removeAttribute('id'); });
        return c;
      },
      committed: () => { anchorFromSpread(); global.StudyVaultHighlights?.refresh?.(); }
    });

    const ready = () => doc.documentElement.getAttribute('data-book-ready') === 'true';

    function turnPage(delta) {
      if (!isBook || !L || !ready()) return;
      const dir = delta > 0 ? 1 : -1;
      const rapid = turner.active;
      if (rapid) turner.cancel();
      if (turner.begin(dir, undefined, rapid)) turner.settle(true);
    }
    function goToPage(idx) { turner.cancel(); curSpread = Math.floor(Math.max(0, idx) / perSpread()); renderSpread(); anchorFromSpread(); }
    function jumpToPage(num) { if (!isBook || !L) return; finishLayoutNow(); goToPage(Math.min(allPages().length, Math.max(1, Math.round(Number(num) || 1))) - 1); }

    function goToBlock(b, oid) {
      if (!b || !L) return;
      finishLayoutNow();
      const p = pageOfAnchor(allPages(), { k: b.key, o: 0 });
      if (p < 0) return;
      turner.cancel();
      doc.body.classList.remove('sv-peek', 'sidebar-open-mobile', 'book-sidebar-peek');
      curSpread = Math.floor(p / perSpread());
      renderSpread();
      setAnchor(b.key, 0);
      const hit = (oid && doc.querySelector(`#bookSpread [data-oid="${CSS.escape(oid)}"]`)) || doc.querySelector(`#bookSpread [data-key="${b.key}"]`);
      hit?.classList.add('flash-highlight');
      markReady(true);
    }
    function blockOf(node) {
      if (!chapters) return null;
      if (node.id && idToBlock.has(node.id)) return idToBlock.get(node.id);
      const owner = node.closest?.('[data-book-key]');
      return owner ? blockByKey.get(owner.dataset.bookKey) : null;
    }

    // Subject scripts (contents lists, search results, "back to line") navigate with anchors or scrollIntoView.
    const nativeScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (...args) {
      if (isBook && !this.closest('#svReaderRoot')) { const b = blockOf(this); if (b) return goToBlock(b, this.id); }
      return nativeScrollIntoView.apply(this, args);
    };
    doc.addEventListener('click', e => {
      if (!isBook) return;
      const link = e.target.closest?.('a[href^="#"]');
      if (!link || link.getAttribute('href').length < 2) return;
      let id; try { id = decodeURIComponent(link.getAttribute('href').slice(1)); } catch (x) { return; }
      buildContentModel();
      const b = idToBlock.get(id);
      if (!b) return;
      e.preventDefault();
      doc.body.classList.remove('sidebar-open-mobile', 'book-sidebar-peek');
      setTimeout(() => goToBlock(b, id), 0);
    }, true);

    // ------------------------------------------------------------ scroll <-> book position
    function scrollLine() {
      if (focusing()) return 6;
      const bar = doc.querySelector(A.topbarSelector || 'header.topbar, .topbar');
      return bar ? Math.max(6, Math.min(global.innerHeight * 0.3, bar.getBoundingClientRect().bottom + 8)) : 82;
    }
    function getScrollAnchor() {
      buildContentModel();
      const line = scrollLine();
      for (const ch of chapters) {
        for (const b of ch.blocks) {
          const r = b.el.getBoundingClientRect();
          if (!r.height || r.bottom <= line + 4) continue;
          let o = 0;
          if (r.top < line) {
            if (b.type === 'text') {
              let lo = 0, hi = b.el.textContent.length - 1;
              while (lo < hi) {
                const mid = (lo + hi) >> 1, rg = doc.createRange(), [n, off] = textPoint(b.el, mid);
                rg.setStart(n, off); rg.setEnd(n, Math.min(n.length, off + 1));
                if (rg.getBoundingClientRect().bottom <= line + 4) lo = mid + 1; else hi = mid;
              }
              o = lo;
            } else if (b.type === 'list' || b.type === 'table' || b.type === 'group') {
              const items = b.type === 'table' ? Array.from(b.el.querySelector('tbody').rows) : Array.from(unitsOf(b).children);
              o = Math.max(0, items.findIndex(x => x.getBoundingClientRect().bottom > line + 4));
            }
          }
          return { k: b.key, o, d: Math.round(r.top - line) };
        }
      }
      return { k: 'cover', o: 0, d: 0 };
    }
    function scrollToAnchor(a) {
      const b = blockByKey.get(a.k);
      if (!b) return;
      const line = scrollLine();
      let top = b.el.getBoundingClientRect().top, offset = 0;
      if (a.o > 0) {
        if (b.type === 'text') { const rg = doc.createRange(), [n, off] = textPoint(b.el, a.o); rg.setStart(n, off); rg.setEnd(n, Math.min(n.length, off + 1)); top = rg.getBoundingClientRect().top || top; }
        else if (b.type === 'table') top = b.el.querySelector('tbody').rows[a.o]?.getBoundingClientRect().top ?? top;
        else if (b.type === 'list' || b.type === 'group') top = unitsOf(b).children[a.o]?.getBoundingClientRect().top ?? top;
      } else offset = Math.max(-400, Math.min(40, a.d || 0));
      global.scrollTo({ top: Math.max(0, top + global.scrollY - line - offset), behavior: 'instant' });
    }

    function setMode(mode, boot) {
      if (mode !== 'scroll' && mode !== 'book') return;
      if (!boot && (mode === 'book') === isBook) return;
      ensureDom();
      if (mode === 'book') {
        buildContentModel();
        if (!boot) { const a = getScrollAnchor(); scrollEntry = { a, y: global.scrollY }; setAnchor(a.k, a.o); }
        isBook = true;
        doc.body.classList.add('book-mode-active');
        doc.querySelector(A.canvasSelector)?.setAttribute('data-sv-canvas', '');
        global.scrollTo(0, 0);
        A.onMode?.('book');
        applyPageZoomDom(prefs().pageZoom || 1, 0, 0, false);
        openBook();
      } else {
        if (!isBook) return;
        turner.cancel();
        const a = loadAnchor();
        isBook = false;
        clearTimeout(jobTimer); buildToken++;
        doc.body.classList.remove('book-mode-active', 'bk-immersive', 'sv-peek');
        measureHost?.remove();
        if (L && !L.done) L = null;
        A.onMode?.('scroll');
        requestAnimationFrame(() => {
          if (scrollEntry && scrollEntry.a.k === a.k && scrollEntry.a.o === a.o) global.scrollTo({ top: scrollEntry.y, behavior: 'instant' });
          else scrollToAnchor(a);
          global.StudyVaultHighlights?.refresh?.();
        });
      }
    }

    // ------------------------------------------------------------ input
    function originalTwin(target) {
      const root = target.closest('[data-key]');
      if (!root) return null;
      const path = [];
      for (let n = target; n !== root; n = n.parentElement) path.unshift(Array.prototype.indexOf.call(n.parentElement.children, n));
      const b = blockByKey.get(root.dataset.key);
      let o = b.el;
      // fragments drop leading children, so shift the first step by the fragment start
      const frag = allPages().flatMap(p => p.frags).find(f => f.k === b.key && f.s > 0 && root.classList.contains('bk-cont'));
      if (path.length && frag && (b.type === 'list' || b.type === 'group')) {
        if (b.inner >= 0) { path[0] += b.inner; if (path[0] === b.inner && path.length > 1) path[1] += frag.s; }
        else path[0] += frag.s;
      }
      for (const i of path) o = o?.children[i];
      return o ? { key: b.key, el: o } : null;
    }

    let swallowUntil = 0, edgeSwallowUntil = 0, pendingFocus = null;
    const CONTROLS = 'button, [role=button], summary, input, select, textarea, label, [onclick], [data-sv-click]';

    function onActivate(ev) {
      if (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ') return;
      if (ev.type === 'click' && performance.now() < swallowUntil) { ev.preventDefault(); ev.stopImmediatePropagation(); return; }
      const flow = ev.target.closest?.('.book-page-flow');
      if (!flow) return;
      const ctl = ev.target.closest(CONTROLS);
      if (!ctl || !flow.contains(ctl)) {
        if (ev.type !== 'click' || ev.target.closest('a')) return;
        if (String(global.getSelection()).trim()) return;
        const root = ev.target.closest('[data-key]');
        if (root) {
          const f = allPages()[Number(flow.parentElement.dataset.page) - 1]?.frags.find(x => x.k === root.dataset.key);
          if (f) setAnchor(f.k, f.s);
        }
        return;
      }
      if (ctl.matches('input, select, textarea')) return;       // handled by input/change below
      if (ev.type === 'keydown' && ctl.matches('button, summary, [data-sv-click]')) return;  // these raise a click themselves
      if (ctl.tagName === 'LABEL' && ctl.querySelector('input')) return;
      ev.preventDefault();
      ev.stopPropagation();
      const twin = originalTwin(ctl);
      if (!twin) return;
      pendingFocus = { k: twin.key, o: 0 };
      setAnchor(twin.key, 0);
      twin.el.click();
      setTimeout(() => { if (!dirty.size) pendingFocus = null; }, 80);
    }

    function onField(ev) {
      const field = ev.target;
      if (!field.closest?.('.book-page-flow')) return;
      const twin = originalTwin(field);
      if (!twin) return;
      if (field.type === 'checkbox' || field.type === 'radio') twin.el.checked = field.checked; else twin.el.value = field.value;
      pendingFocus = { k: twin.key, o: 0 };
      setAnchor(twin.key, 0);
      twin.el.dispatchEvent(new Event(ev.type, { bubbles: true }));
    }

    function resolveGestureCfg(r) {
      const p = prefs();
      const leftPct = Math.max(8, Math.min(34, Number(p.gestureLeftWidthPct) || 20));
      const rightPct = Math.max(8, Math.min(34, Number(p.gestureRightWidthPct) || 20));
      const brPct = Math.max(16, Math.min(42, Number(p.gestureBrAreaPct) || 30));
      const leftZoneW = Math.min(r.width * 0.38, Math.max(64, r.width * (leftPct / 100)));
      const rightZoneW = Math.min(r.width * 0.38, Math.max(64, r.width * (rightPct / 100)));
      const brW = Math.min(r.width * 0.46, Math.max(rightZoneW, r.width * (brPct / 100)));
      const brH = Math.min(r.height * 0.46, Math.max(112, r.height * (brPct / 100)));
      const bottomTapH = Math.min(156, Math.max(64, r.height * 0.14));
      const dblTapMs = Math.max(200, Math.min(480, Number(p.gestureDblTapMs) || 320));
      const sens = Math.max(0.6, Math.min(1.4, Number(p.gestureSwipeSens) || 1.0));
      const minDist = Math.max(18, Math.min(64, Number(p.gestureMinDistPx) || 28));
      const strength = Math.max(0.7, Math.min(1.3, (Number(p.gestureStrengthPct) || 85) / 100));
      const initSlop = Math.max(7, Math.min(16, Math.round(9 / sens)));
      const maxDiagRatio = Math.max(0.55, Math.min(1.75, 1.35 * sens));
      return {
        leftZoneW, rightZoneW, brW, brH, bottomTapH,
        dblTapMs, sens, minDist, strength, initSlop, maxDiagRatio,
        preset: p.gesturePreset || 'easy'
      };
    }

    function classifyGestureRegion(x, y, r, cfg) {
      const dxL = x - r.left;
      const dxR = r.right - x;
      const dyB = r.bottom - y;
      const inBottomEdge = dyB >= -10 && dyB <= cfg.bottomTapH;
      if (dxL >= -12 && dxL <= cfg.leftZoneW) return { zone: 'left', inBottomEdge };
      if (dxR >= -12 && dxR <= cfg.brW && dyB >= -10 && dyB <= cfg.brH) return { zone: 'bottom-right', inBottomEdge };
      if (dxR >= -12 && dxR <= cfg.rightZoneW) return { zone: 'right', inBottomEdge };
      return { zone: 'body', inBottomEdge };
    }

    function bindInput() {
      const spread = $('bookSpread');
      const thumbRight = $('bookThumbZone');
      const thumbLeft = $('bookThumbZoneLeft');
      const zoomVp = $('svZoomViewport');
      spread.addEventListener('click', onActivate, true);
      spread.addEventListener('keydown', onActivate, true);
      spread.addEventListener('input', onField, true);
      spread.addEventListener('change', onField, true);
      spread.addEventListener('dragstart', e => e.preventDefault());

      thumbRight?.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); turnPage(1); }
      });
      thumbLeft?.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); turnPage(-1); }
      });

      // Strict interaction priority:
      // 1. Open Image Viewer / Menu -> ignore page gestures
      // 2. S Pen text selection & instant highlighting
      // 3. Interactive buttons, panels, quiz controls & links
      // 4. Whole-page 2-finger pinch-to-zoom & 1-finger pan while zoomed
      // 5. Intentional navigation gestures (Right L->R = Next, Bottom-Right R->L = Prev,
      //    Left = Prev only, Bottom-Edge Double-Tap = Prev, Outer-Edge Single-Tap = Next/Prev)
      // 6. Normal reading & vertical scrolling
      let g = null, pinch = null, lastBottomTap = null, pendingTapTimer = null;
      const pts = new Map();
      const pinchMetrics = () => {
        const [a, b] = [...pts.values()];
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
      };
      const sideOf = x => { const r = spread.getBoundingClientRect(); return (x - r.left) / Math.max(1, r.width); };
      const clearThumbTouch = () => {
        thumbRight?.classList.remove('is-touching', 'is-corner-touching');
        thumbLeft?.classList.remove('is-touching');
      };
      // Blank outer margins outside the columns of readable text.
      const inMargin = x => {
        const l = $('bookLeftFlow').getBoundingClientRect(), r = (perSpread() === 2 ? $('bookRightFlow') : $('bookLeftFlow')).getBoundingClientRect();
        return x < l.left - 1 || x > r.right + 1;
      };
      const cancelPendingTap = () => {
        if (pendingTapTimer) { clearTimeout(pendingTapTimer); pendingTapTimer = null; }
      };

      zoomVp.addEventListener('wheel', e => {
        if (!isBook || !e.ctrlKey || global.StudyVaultViewer?.isOpen()) return;
        e.preventDefault();
        setPageZoom(pageZoom * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY, true);
      }, { passive: false });

      spread.addEventListener('pointerdown', e => {
        if (!ready() || global.StudyVaultViewer?.isOpen() || global.StudyVaultViewer?.isMenuOpen?.()) return;
        const now = performance.now();
        if (e.isPrimary) {
          for (const [pid, pInfo] of pts) {
            if (now - pInfo.t > 8000) pts.delete(pid);
          }
        }
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: now });

        // Priority 4: 2-finger whole-page pinch-to-zoom takes priority over swipes/taps
        if (pts.size === 2 && e.pointerType !== 'pen') {
          cancelPendingTap();
          lastBottomTap = null;
          if (g) { if (g.drag && !g.pan) turner.settle(false); g = null; clearThumbTouch(); }
          const m = pinchMetrics();
          pinch = { startD: m.d, startZ: pageZoom, startPanX: panX, startPanY: panY, mx: m.x, my: m.y, active: false };
          return;
        }
        if (pts.size > 2 || !e.isPrimary || e.button > 0) {
          if (g) { if (g.drag && !g.pan) turner.settle(false); g = null; clearThumbTouch(); }
          return;
        }
        // Priority 3: Interactive buttons, panels, quiz/memory controls & inline links
        if (e.target.closest('button:not(.book-edge-zone), input, select, textarea, a:not(.toc-card), label, summary, [data-open-lab], [role=button]:not(.book-thumb-zone):not(.ai-visual-img-wrap)')) return;
        if (String(global.getSelection()).trim()) return;

        // Priority 2: S Pen owns text selection & instant highlighting
        if (e.pointerType === 'pen') {
          if (global.StudyVaultHighlights?.isPenMode?.()) return;
          const hitEls = doc.elementsFromPoint ? doc.elementsFromPoint(e.clientX, e.clientY) : [e.target];
          const textHit = e.target.closest('.book-page-flow [data-key]') || hitEls.find(el => el.matches?.('.book-page-flow [data-key]'));
          if (!inMargin(e.clientX) && textHit && !e.target.closest('img, figure, hr')) return;
        }

        // Priority 4b: 1-finger pan while page is zoomed in
        if (pageZoom > 1.03 && !e.target.closest('.book-edge-zone') && !inMargin(e.clientX)) {
          cancelPendingTap();
          g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, lt: performance.now(), v: 0, drag: false, pan: true, ox: panX, oy: panY };
          return;
        }

        // Mouse only navigates from blank outer margins (never accidentally while dragging text)
        if (e.pointerType === 'mouse' && !inMargin(e.clientX)) return;

        const r = spread.getBoundingClientRect();
        const cfg = resolveGestureCfg(r);
        const reg = classifyGestureRegion(e.clientX, e.clientY, r, cfg);

        // If Tap 2 is starting in the bottom double-tap zone, cancel any delayed single-tap immediately
        if (lastBottomTap && reg.inBottomEdge && (now - lastBottomTap.t) <= cfg.dblTapMs && Math.hypot(e.clientX - lastBottomTap.x, e.clientY - lastBottomTap.y) <= 84) {
          cancelPendingTap();
        }

        if (turner.active) turner.cancel();
        if (e.pointerType === 'touch') {
          if (reg.zone === 'left') thumbLeft?.classList.add('is-touching');
          else if (reg.zone === 'bottom-right') thumbRight?.classList.add('is-touching', 'is-corner-touching');
          else if (reg.zone === 'right') thumbRight?.classList.add('is-touching');
        }

        g = {
          id: e.pointerId,
          eType: e.pointerType,
          x: e.clientX,
          y: e.clientY,
          t: now,
          lx: e.clientX,
          lt: now,
          v: 0,
          drag: false,
          locked: false,
          disqualified: false,
          zone: reg.zone,
          inBottomEdge: reg.inBottomEdge,
          onImg: !!e.target.closest('img, figure img') || !!e.target.closest('a'),
          fx: sideOf(e.clientX),
          rect: r,
          cfg,
          maxTravel: 0,
          endTravel: 0
        };
        if (reg.zone !== 'body' && e.pointerType !== 'touch') e.preventDefault();
      });

      const onMove = e => {
        if (pts.has(e.pointerId)) {
          const prevPt = pts.get(e.pointerId);
          pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: prevPt ? prevPt.t : performance.now() });
        }

        if (pinch && pts.size >= 2) {
          const m = pinchMetrics();
          if (!pinch.active && Math.abs(m.d - pinch.startD) >= 12) pinch.active = true;
          if (pinch.active) {
            e.preventDefault();
            const vp = $('svZoomViewport');
            const vr = vp.getBoundingClientRect();
            const nextZ = Math.min(2.5, Math.max(0.75, pinch.startZ * (m.d / Math.max(20, pinch.startD))));
            const ratio = nextZ / pinch.startZ;
            const dx = m.x - (vr.left + vr.width / 2);
            const dy = m.y - (vr.top + vr.height / 2);
            applyPageZoomDom(nextZ, dx - (pinch.mx - (vr.left + vr.width / 2) - pinch.startPanX) * ratio, dy - (pinch.my - (vr.top + vr.height / 2) - pinch.startPanY) * ratio, false);
          }
          return;
        }

        if (!g || e.pointerId !== g.id || g.disqualified) return;
        const dx = e.clientX - g.x, dy = e.clientY - g.y, now = performance.now();

        if (g.pan) {
          if (!g.drag && Math.hypot(dx, dy) >= 8) {
            g.drag = true;
            try { spread.setPointerCapture(e.pointerId); } catch (_) {}
          }
          if (g.drag) {
            e.preventDefault();
            applyPageZoomDom(pageZoom, g.ox + dx, g.oy + dy, false);
          }
          return;
        }

        if (!g.drag) {
          const cfg = g.cfg;
          const isZone = g.zone !== 'body';
          const slop = isZone ? cfg.initSlop : Math.max(16, cfg.initSlop * 1.75);
          const diag = Math.hypot(dx, dy);
          if (diag < slop) return;

          // Step 4: Classify horizontal vs vertical movement cleanly (forgiving diagonal arcs in thumb zones)
          if (isZone) {
            if (Math.abs(dy) > Math.max(16, Math.abs(dx) * cfg.maxDiagRatio)) {
              g.disqualified = true; clearThumbTouch(); cancelPendingTap(); return;
            }
            if (Math.abs(dx) < Math.max(6, slop * 0.7)) return;
          } else {
            if (Math.abs(dy) > Math.abs(dx) * 0.72 || (now - g.t > 550) || String(global.getSelection()).trim()) {
              g.disqualified = true; return;
            }
            if (Math.abs(dx) < slop) return;
          }

          // Step 5: Apply exact gesture map for the classified starting region
          let dir = 0, travelDir = 0;
          if (g.zone === 'right') {
            if (dx > 0) { dir = 1; travelDir = 1; }
            else { g.disqualified = true; clearThumbTouch(); return; } // No accidental PREVIOUS in right upper/middle
          } else if (g.zone === 'bottom-right') {
            if (dx > 0) { dir = 1; travelDir = 1; }
            else { dir = -1; travelDir = -1; }
          } else if (g.zone === 'left') {
            dir = -1; // Left side is dedicated PREVIOUS-only (L->R and R->L both go PREVIOUS)
            travelDir = dx >= 0 ? 1 : -1;
          } else {
            if (g.fx >= 0.5 && dx < 0) { dir = 1; travelDir = -1; }
            else if (g.fx < 0.5 && dx > 0) { dir = -1; travelDir = 1; }
            else { g.disqualified = true; return; }
          }

          cancelPendingTap();
          lastBottomTap = null;
          // Capture pointer on live spread BEFORE turner.begin() repaints/detaches child DOM nodes!
          try { spread.setPointerCapture(e.pointerId); } catch (_) {}
          if (!turner.begin(dir, g.y)) {
            try { if (spread.hasPointerCapture?.(e.pointerId)) spread.releasePointerCapture(e.pointerId); } catch (_) {}
            g.disqualified = true; clearThumbTouch(); return;
          }
          g.drag = true;
          g.locked = true;
          g.dir = dir;
          g.travelDir = travelDir;
          global.getSelection().removeAllRanges();
        }

        const dt = now - g.lt;
        if (dt >= 4) {
          const instV = (e.clientX - g.lx) / dt;
          g.v = g.v * 0.42 + instV * 0.58;
          g.lx = e.clientX; g.lt = now;
        }
        const travel = dx * g.travelDir;
        g.endTravel = travel;
        g.maxTravel = Math.max(g.maxTravel, travel);
        e.preventDefault();
        turner.drag(dx, g.travelDir);
      };

      const end = (e, cancelled) => {
        pts.delete(e.pointerId);
        if (pinch && pts.size < 2) {
          if (pinch.active) {
            swallowUntil = performance.now() + 360;
            applyPageZoomDom(pageZoom, panX, panY, true);
          }
          pinch = null;
        }
        if (!g || e.pointerId !== g.id) return;
        const cur = g;
        g = null;
        clearThumbTouch();

        if (cur.pan) {
          if (cur.drag) {
            swallowUntil = performance.now() + 260;
            applyPageZoomDom(pageZoom, panX, panY, true);
          }
          return;
        }

        const now = performance.now();
        if (cur.disqualified) return;

        // Step 6 & 7: Trigger at most one navigation action & lock out duplicates until end
        if (cur.drag) {
          lastBottomTap = null;
          const cfg = cur.cfg;
          const endTravel = cancelled ? cur.endTravel : ((e.clientX - cur.x) * cur.travelDir);
          const stale = now - cur.lt > 140;
          const v = stale ? 0 : cur.v * cur.travelDir;
          const minDist = cur.zone === 'body' ? Math.max(46, cfg.minDist * 1.4) : cfg.minDist * cfg.strength;
          const minVel = (cur.zone === 'body' ? 0.34 : 0.21) * cfg.strength;
          const minProg = (cur.zone === 'body' ? 0.20 : 0.13) * cfg.strength;
          // Distinguishes pull-back cancellations from valid shorter thumb swipes
          const pulledBack = cur.maxTravel >= 54 && endTravel < Math.min(minDist * 0.9, cur.maxTravel * 0.42);
          const distOrVelCommit = (v > minVel && endTravel >= 16) || ((endTravel >= minDist || turner.progress > minProg) && v > -0.25);
          const allowOnCancel = cancelled && endTravel >= minDist * 1.25 && v > -0.1;
          const commit = (!cancelled || allowOnCancel) && !pulledBack && distOrVelCommit;
          swallowUntil = now + 380;
          turner.settle(commit, v);
          return;
        }

        // Handle intentional taps (outside active drags, text selections, images, or S Pen resting)
        const moveDist = Math.hypot(e.clientX - cur.x, e.clientY - cur.y);
        const heldMs = now - cur.t;
        if (cancelled || moveDist >= 12 || heldMs >= 420 || cur.onImg || cur.eType === 'pen' || String(global.getSelection()).trim()) return;

        const cfg = cur.cfg;
        const marginSide = inMargin(cur.x) ? (cur.x < cur.rect.left + cur.rect.width / 2 ? -1 : 1) : 0;

        if (cur.inBottomEdge) {
          // Priority C: Bottom-edge double-tap -> PREVIOUS spread (covers bottom-left, bottom-center, bottom-right)
          if (lastBottomTap && (now - lastBottomTap.t) <= cfg.dblTapMs && Math.hypot(cur.x - lastBottomTap.x, cur.y - lastBottomTap.y) <= 84) {
            cancelPendingTap();
            lastBottomTap = null;
            swallowUntil = now + 420;
            edgeSwallowUntil = now + 420;
            turnPage(-1);
          } else {
            // Tap 1 in bottom zone: delay any outer-edge single-tap turn so Tap 2 isn't hijacked by a forward turn
            lastBottomTap = { t: now, x: cur.x, y: cur.y };
            edgeSwallowUntil = now + cfg.dblTapMs + 140;
            if (marginSide !== 0) {
              cancelPendingTap();
              const tapSpread = curSpread;
              pendingTapTimer = setTimeout(() => {
                pendingTapTimer = null;
                lastBottomTap = null;
                if (isBook && ready() && curSpread === tapSpread && !turner.active) turnPage(marginSide);
              }, cfg.dblTapMs + 24);
            }
          }
          return;
        }

        // Priority D: Standard single-tap on upper/middle outer margin edge -> NEXT (right) / PREVIOUS (left)
        if (marginSide !== 0) {
          lastBottomTap = null;
          swallowUntil = now + 380;
          edgeSwallowUntil = now + 380;
          turnPage(marginSide);
        }
      };

      global.addEventListener('pointermove', onMove);
      global.addEventListener('pointerup', e => end(e, false));
      global.addEventListener('pointercancel', e => end(e, true));
      spread.addEventListener('lostpointercapture', e => { if (e.target === spread && g && g.drag && e.pointerId === g.id) end(e, false); });
      global.addEventListener('blur', () => {
        pts.clear(); pinch = null; clearThumbTouch();
        if (g) { if (g.drag && !g.pan) turner.settle(false); g = null; }
      });
      spread.addEventListener('touchmove', e => { if ((pinch?.active || (g && g.drag)) && e.cancelable) e.preventDefault(); }, { passive: false });

      // Fallback outer-margin click handler (when not already swallowed by pointer pipeline / double-tap wait)
      spread.addEventListener('click', e => {
        if (performance.now() < swallowUntil || performance.now() < edgeSwallowUntil) return;
        const slot = e.target.closest('.book-page-slot');
        if (!slot || e.target.closest('button, a, input, label, img, figure, [role=button], .book-thumb-zone') || String(global.getSelection()).trim()) return;
        if (!inMargin(e.clientX)) return;
        const r = spread.getBoundingClientRect();
        turnPage(e.clientX < r.left + r.width / 2 ? -1 : 1);
      });
    }

    doc.addEventListener('keydown', e => {
      if (global.StudyVaultViewer?.isOpen()) return;
      if (e.key === 'Escape' && doc.body.classList.contains('bk-immersive')) return setImmersive(false);
      if (!isBook || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = doc.activeElement?.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
      if (doc.querySelector('.lab-overlay.open, .memory-lab-overlay.open, .memory-lab-overlay.is-open, .sv-s-overlay:not([hidden]), .sv-forest-backdrop:not([hidden])')) return;
      const lab = doc.querySelector('.memory-lab-overlay');
      if (lab && lab.getClientRects().length && getComputedStyle(lab).visibility !== 'hidden' && getComputedStyle(lab).opacity !== '0') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); e.stopPropagation(); turnPage(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); e.stopPropagation(); turnPage(-1); }
      else if (e.key === 'Home') { e.preventDefault(); jumpToPage(1); }
      else if (e.key === 'End') { e.preventDefault(); finishLayoutNow(); jumpToPage(allPages().length); }
    }, true);

    function setImmersive(on) {
      doc.body.classList.toggle('bk-immersive', on);
      try {
        if (on && doc.documentElement.requestFullscreen && !doc.fullscreenElement) doc.documentElement.requestFullscreen().catch(() => {});
        else if (!on && doc.fullscreenElement) doc.exitFullscreen().catch(() => {});
      } catch (e) {}
      schedule(220);
    }
    doc.addEventListener('fullscreenchange', () => { if (!doc.fullscreenElement && doc.body.classList.contains('bk-immersive')) setImmersive(false); schedule(200); });

    // ------------------------------------------------------------ focus mode round trip
    let focusReturn = null, bookEntry = null;
    const noteFocusSpread = () => { if (focusing() && bookEntry && bookEntry.spread === undefined) bookEntry.spread = curSpread; };
    global.addEventListener('studyvault:focus', e => {
      const phase = e.detail.phase;
      if (phase === 'before-enter') { buildContentModel(); focusReturn = isBook ? null : { a: getScrollAnchor(), y: global.scrollY }; bookEntry = isBook ? { a: { ...loadAnchor() } } : null; }
      else if (phase === 'after-enter') { if (isBook) schedule(120); else requestAnimationFrame(() => { scrollToAnchor(focusReturn.a); focusReturn.inside = global.scrollY; }); }
      else if (phase === 'before-exit') {
        // no net page turns during the session: go back to the exact passage held before it
        if (isBook && bookEntry && bookEntry.spread === curSpread) setAnchor(bookEntry.a.k, bookEntry.a.o);
        if (!isBook && focusReturn) focusReturn.leaving = Math.abs(global.scrollY - (focusReturn.inside ?? global.scrollY)) > 4 ? getScrollAnchor() : null;
      }
      else if (phase === 'after-exit') {
        if (isBook) schedule(120);
        else if (focusReturn) { const f = focusReturn; setTimeout(() => (f.leaving ? scrollToAnchor(f.leaving) : global.scrollTo({ top: f.y, behavior: 'instant' })), 90); }
      }
    });

    // ------------------------------------------------------------ printing the proof
    let printCleanup = null;
    function proofSlot(side, page, idx) {
      const slot = doc.createElement('section');
      slot.className = 'book-page-slot ' + (side ? 'book-page-right' : 'book-page-left');
      slot.innerHTML = `<div class="book-running-head"><span></span><span></span></div><div class="book-page-flow ${A.flowClass || ''}"></div><div class="book-running-foot"><span></span></div>`;
      const head = slot.querySelectorAll('.book-running-head span'), [a, b] = headText(page, side);
      head[0].textContent = a; head[1].textContent = b;
      slot.querySelector('.book-running-foot span').textContent = page ? String(idx + 1).padStart(2, '0') : '';
      const flow = slot.querySelector('.book-page-flow');
      if (page) page.frags.forEach(f => flow.appendChild(materialise(f, L.box)));
      else flow.innerHTML = '<div class="book-verso-break"><div class="verso-ornament">❦</div><div>End of Study Journal</div></div>';
      return slot;
    }
    const pageRule = on => { const r = $('bookProofDynamicPageRule'); if (r) r.textContent = on ? '@page { size: A4 landscape; margin: 4mm; }' : (A.pageRule || ''); };

    function prepareProofNow(range) {
      printCleanup?.();
      ensureDom(); buildContentModel();
      const was = isBook, y = global.scrollY;
      if (!was) { isBook = true; doc.body.classList.add('book-mode-active'); doc.querySelector(A.canvasSelector)?.setAttribute('data-sv-canvas', ''); applyGeometry(); }
      const box = was && L ? L.box : measureBox(), sig = signature(box);
      if (!L || L.sig !== sig) L = layoutCache.get(sig) || newLayout(sig, box);
      finishLayoutNow();
      const pages = allPages(), n = perSpread(), shell = shellEl();
      const rect = shell.querySelector('.book-binding').getBoundingClientRect();
      const W = Math.round(rect.width), H = Math.round(rect.height);
      const root = $('bookProofPrintRoot');
      root.textContent = '';
      root.style.setProperty('--proof-w', W + 'px');
      root.style.setProperty('--proof-h', H + 'px');
      root.style.setProperty('--proof-zoom', Math.min(1.2, 1088 / W, 748 / H).toFixed(4));
      const frag = doc.createDocumentFragment(), spreads = Math.ceil(pages.length / n), [a, z] = range || [0, spreads];
      for (let s = a; s < Math.min(spreads, z); s++) {
        const sheet = doc.createElement('div'); sheet.className = 'book-proof-sheet';
        sheet.innerHTML = '<div class="book-proof-stage"><div class="book-proof-frame"><div class="book-reader-shell book-proof-shell"><div class="book-binding"><div class="book-spread"></div></div></div></div></div>';
        const ps = sheet.querySelector('.book-proof-shell');
        ps.setAttribute('data-layout', curLayout); ps.setAttribute('data-book-density', prefs().bookDensity); ps.style.cssText = shell.style.cssText;
        const sp = sheet.querySelector('.book-spread');
        for (let side = 0; side < n; side++) sp.appendChild(proofSlot(side, pages[s * n + side] || null, s * n + side));
        frag.appendChild(sheet);
      }
      root.appendChild(frag);
      pageRule(true);
      doc.documentElement.classList.add('printing-book-proof'); doc.body.classList.add('printing-book-proof');
      root.querySelectorAll('.book-page-flow > *').forEach(fitWidths);
      printCleanup = () => {
        printCleanup = null;
        doc.documentElement.classList.remove('printing-book-proof'); doc.body.classList.remove('printing-book-proof');
        root.textContent = ''; measureHost?.remove();
        if (!was) { isBook = false; doc.body.classList.remove('book-mode-active'); requestAnimationFrame(() => global.scrollTo({ top: y, behavior: 'instant' })); }
        else { markReady(true); renderSpread(); }
        pageRule(false);
      };
    }
    async function printProof() { buildContentModel(); await loadAssets(); prepareProofNow(); global.print(); }
    let printingStandard = false;
    global.addEventListener('beforeprint', () => {
      if (printCleanup) return;
      if (isBook && !printingStandard) prepareProofNow();
    });
    global.addEventListener('afterprint', () => { printCleanup?.(); });
    function standardPrint(fn) {
      const was = isBook; printingStandard = true;
      if (was) doc.body.classList.remove('book-mode-active');
      const done = () => { global.removeEventListener('afterprint', done); printingStandard = false; if (was) { doc.body.classList.add('book-mode-active'); renderSpread(); } };
      global.addEventListener('afterprint', done);
      fn();
    }

    // ------------------------------------------------------------ settings, viewport, boot
    let lastViewport = '';
    function onViewport() {
      if (!isBook || doc.documentElement.classList.contains('printing-book-proof')) return;
      if (global.visualViewport && global.visualViewport.scale > 1.05) return;
      if (doc.activeElement?.matches?.('input[type=number], input[type=text], input[type=search], textarea')) return;
      const v = global.innerWidth + 'x' + global.innerHeight;
      if (v === lastViewport) return;
      lastViewport = v;
      turner.cancel();
      schedule(180);
    }
    global.addEventListener('resize', onViewport);
    global.visualViewport?.addEventListener('resize', onViewport);

    // A small "i" on pictures whose explanation used to open by tapping the picture itself.
    function addInfoButtons() {
      doc.querySelectorAll(`${A.canvasSelector} [role=button][aria-controls]`).forEach(wrap => {
        if (!wrap.querySelector('img') || wrap.querySelector('.sv-info')) return;
        const b = doc.createElement('button');
        b.type = 'button'; b.className = 'sv-info'; b.textContent = 'i';
        b.setAttribute('aria-label', 'Show or hide the explanation for this picture');
        wrap.appendChild(b);
      });
    }

    // In Book Mode a subject's contents rail stays out of the way until its own button asks for it.
    function bindSidebar() {
      if (!A.sidebarSelector) return;
      doc.querySelector(A.sidebarSelector)?.setAttribute('data-sv-sidebar', '');
      doc.addEventListener('click', e => {
        if (!isBook) return;
        if (A.sidebarToggle && e.target.closest?.(A.sidebarToggle)) { e.preventDefault(); e.stopImmediatePropagation(); doc.body.classList.toggle('sv-peek'); }
        else if (doc.body.classList.contains('sv-peek') && !e.target.closest?.('[data-sv-sidebar]')) doc.body.classList.remove('sv-peek');
      }, true);
    }

    function boot() {
      ensureDom();
      addInfoButtons();
      bindSidebar();
      doc.documentElement.setAttribute('data-sv-subject', subjectId);
      global.StudyVaultHighlights?.init?.({
        subjectId,
        canvasSelector: A.canvasSelector || 'main',
        isBook: () => isBook,
        element: k => blockByKey.get(k)?.el
      });
      if (S) {
        doc.documentElement.setAttribute('data-sv-paper', S.get().paperTone || 'ivory');
        applyPageZoomDom(S.get().pageZoom || 1, 0, 0, false);
        S.subscribe(g => {
          A.onSettings?.(g);
          doc.documentElement.setAttribute('data-sv-paper', g.paperTone || 'ivory');
          const sh = shellEl();
          if (sh) {
            sh.style.setProperty('--sv-g-left-w', Math.max(8, Math.min(34, Number(g.gestureLeftWidthPct) || 20)) + '%');
            sh.style.setProperty('--sv-g-right-w', Math.max(8, Math.min(34, Number(g.gestureRightWidthPct) || 20)) + '%');
          }
          if (Math.abs((g.pageZoom || 1) - pageZoom) > 0.015) applyPageZoomDom(g.pageZoom || 1, panX, panY, false);
          const want = prefs().readingMode;
          if ((want === 'book') !== isBook) setMode(want); else schedule();
        });
      }
      if (prefs().readingMode === 'book') setMode('book', true);
    }

    const api = {
      adapter: A, stats, setMode, schedule, boot, turnPage, jumpToPage, printProof, standardPrint, setImmersive,
      setPageZoom: (z, persist = true) => setPageZoom(z, undefined, undefined, persist),
      resetPageZoom,
      getPageZoom: () => pageZoom,
      isBook: () => isBook,
      goToId: id => { buildContentModel(); goToBlock(idToBlock.get(id), id); },
      goToKey: key => { buildContentModel(); goToBlock(blockByKey.get(key)); },
      ready: () => ready() && !!L && L.done,
      pages: () => allPages().map(p => ({ c: p.c, u: p.u, why: p.why, part: p.part, frags: p.frags })),
      box: () => L && L.box,
      anchor: () => ({ ...loadAnchor() }),
      spread: () => curSpread,
      gestureConfig: () => { const sp = $('bookSpread'); return sp ? resolveGestureCfg(sp.getBoundingClientRect()) : null; },
      goToAnchor: (k, o) => { finishLayoutNow(); setAnchor(k, o); goToPage(Math.max(0, pageOfAnchor(allPages(), anchor))); setAnchor(k, o); },
      blocks: () => { buildContentModel(); return chapters.flatMap(c => c.blocks.map(b => ({ k: b.key, c: b.c, type: b.type, n: unitCount(b), len: b.el.textContent.length }))); },
      element: k => blockByKey.get(k)?.el,
      prepareProof: async range => { buildContentModel(); await loadAssets(); prepareProofNow(range); },
      endProof: () => printCleanup?.(),
      clearCache: () => { layoutCache.clear(); L = null; try { localStorage.removeItem(CACHE_KEY); } catch (e) {} }
    };
    global.StudyVaultBook = api;
    return api;
  }

  global.StudyVaultReader = { create, version: ENGINE_VERSION };
})(window);
