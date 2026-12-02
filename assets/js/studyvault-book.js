/* Shared Modular Content-Aware Two-Page Book Engine for Study Vault Subjects (OM, Macroeconomics & Future Subjects)
   Uses virtualized active-spread DOM mounting + balanced textbook pagination (70-85% target fill) + landscape Proof PDF. */
(function (global) {
  'use strict';

  const S = global.StudyVaultSettings;

  function createEngine(cfg) {
    let initialized = false;
    let chaptersMeta = [];
    let splitCleanups = [];
    let pages = [];
    let spreads = [];
    let currentSpread = 0;
    let currentLayout = 'double';
    let repagTimer = null;
    let lastAnchorKey = 'cover';

    let shellEl = null;
    let bottomEl = null;
    let proofRootEl = null;
    let pageRuleEl = null;

    const anchorKeyStore = 'studyvault:anchor:v1:' + cfg.subjectId;
    try {
      lastAnchorKey = localStorage.getItem(anchorKeyStore) || 'cover';
    } catch (e) {}

    function detectLayout() {
      const p = S ? S.get() : {};
      if (p.bookLayoutPref === 'double') return 'double';
      if (p.bookLayoutPref === 'single') return 'single';
      return (window.innerWidth >= 1024 && window.innerWidth > window.innerHeight) ? 'double' : 'single';
    }

    function ensureShellDom() {
      if (shellEl) return;
      const host = document.querySelector(cfg.mainSelector);
      if (!host) return;

      shellEl = document.createElement('div');
      shellEl.className = 'sv-book-shell';
      shellEl.id = 'svBookShell';
      shellEl.innerHTML = `
        <div class="sv-book-binding" id="svBookBinding">
          <div class="sv-book-spread">
            <button type="button" class="sv-book-edge sv-book-prev" aria-label="Previous spread">‹</button>
            <section class="sv-page-slot sv-page-left" aria-label="Left page">
              <div class="sv-rhead"><span id="svHL1">${cfg.shortTitle || 'STUDY VAULT'}</span><span id="svHR1">CONTENTS</span></div>
              <div class="sv-book-flow" id="svBookLeftFlow"></div>
              <div class="sv-rfoot"><span id="svFL1">01</span><span id="svFTot" style="display:none;"></span></div>
            </section>
            <section class="sv-page-slot sv-page-right" aria-label="Right page">
              <div class="sv-rhead"><span id="svHL2">${cfg.shortTitle || 'STUDY VAULT'}</span><span id="svHR2">CHAPTER</span></div>
              <div class="sv-book-flow" id="svBookRightFlow"></div>
              <div class="sv-rfoot"><span id="svFR2">02</span></div>
            </section>
            <button type="button" class="sv-book-edge sv-book-next" aria-label="Next spread">›</button>
          </div>
        </div>
        <div class="sv-book-measure sv-book-flow" id="svBookMeasure"></div>
        <div class="sv-book-pool" id="svBookPool"></div>
      `;
      host.appendChild(shellEl);

      bottomEl = document.createElement('div');
      bottomEl.className = 'sv-book-bottom';
      bottomEl.id = 'svBookBottom';
      bottomEl.innerHTML = `
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="sv-bbar-btn" id="svBPrev">‹ Prev</button>
          <button type="button" class="sv-bbar-btn" id="svBToScroll">Scroll</button>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="sv-bbar-status" id="svBookStatusText">Spread 1/1</span>
          <button type="button" class="sv-bbar-btn" id="svBDensityCompact" data-sv-dens="compact">Compact</button>
          <button type="button" class="sv-bbar-btn" id="svBDensityBalanced" data-sv-dens="balanced">Balanced</button>
          <button type="button" class="sv-bbar-btn" id="svBDensityRelaxed" data-sv-dens="relaxed">Relaxed</button>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="sv-bbar-btn" id="svBProofPdf">Print Book PDF</button>
          <button type="button" class="sv-bbar-btn" id="svBNext">Next ›</button>
        </div>
      `;
      document.body.appendChild(bottomEl);

      proofRootEl = document.createElement('div');
      proofRootEl.className = 'sv-proof-root';
      proofRootEl.id = 'svBookProofRoot';
      document.body.appendChild(proofRootEl);

      pageRuleEl = document.createElement('style');
      pageRuleEl.id = 'svDynamicPageRule';
      document.head.appendChild(pageRuleEl);

      shellEl.querySelector('.sv-book-prev').addEventListener('click', () => turn(-1));
      shellEl.querySelector('.sv-book-next').addEventListener('click', () => turn(1));
      bottomEl.querySelector('#svBPrev').addEventListener('click', () => turn(-1));
      bottomEl.querySelector('#svBNext').addEventListener('click', () => turn(1));
      bottomEl.querySelector('#svBToScroll').addEventListener('click', () => {
        if (S) S.update({ readingMode: 'scroll' });
      });
      bottomEl.querySelector('#svBProofPdf').addEventListener('click', printBookProof);
      bottomEl.querySelectorAll('[data-sv-dens]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (S) S.update({ bookDensity: btn.dataset.svDens });
        });
      });

      document.addEventListener('keydown', (e) => {
        if (!document.body.classList.contains('sv-book-active')) return;
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); turn(1); }
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turn(-1); }
      });
    }

    function snapshotOriginalOnce() {
      if (initialized) return;
      initialized = true;
      const canvas = document.querySelector(cfg.canvasSelector);
      const cover = document.querySelector(cfg.coverSelector);
      if (cover && canvas) {
        cover.dataset.svKey = 'cover';
        chaptersMeta.push({ chap: 0, title: 'Contents', parent: canvas, cover });
      }
      document.querySelectorAll(cfg.chapterSelector).forEach((sec, idx) => {
        const q = idx + 1;
        const header = cfg.headerSelector ? sec.querySelector(cfg.headerSelector) : null;
        const body = cfg.bodySelector ? sec.querySelector(cfg.bodySelector) : sec;
        const title = header?.querySelector('h1,h2')?.textContent?.trim() || `Chapter ${q}`;
        if (header) header.dataset.svKey = `c${q}_hdr`;
        const children = Array.from(body ? body.children : []).filter(el => {
          if (header && el === header) return false;
          if (cfg.ignoreSelector && el.matches(cfg.ignoreSelector)) return false;
          return true;
        });
        children.forEach((el, bi) => { el.dataset.svKey = `c${q}_b${bi}`; });
        chaptersMeta.push({ chap: q, title, sec, header, body, nodes: children });
      });
    }

    function restoreSplitFragments() {
      for (let i = splitCleanups.length - 1; i >= 0; i--) splitCleanups[i]();
      splitCleanups = [];
    }

    function restoreScrollDom() {
      restoreSplitFragments();
      const canvas = document.querySelector(cfg.canvasSelector);
      const firstSec = document.querySelector(cfg.chapterSelector);
      chaptersMeta.forEach(entry => {
        if (entry.chap === 0 && entry.cover && canvas) {
          canvas.insertBefore(entry.cover, firstSec || canvas.firstChild);
          return;
        }
        if (entry.header && entry.sec && entry.body !== entry.sec) {
          entry.sec.insertBefore(entry.header, entry.body || entry.sec.firstChild);
        }
        if (entry.body) {
          entry.nodes.forEach(el => entry.body.appendChild(el));
        }
      });
    }

    function collectBlocksForChapter(entry, chapTitle) {
      const out = [];
      function pushEl(el, partTitle) {
        if (!el || el.nodeType !== 1) return;
        if (el.matches?.('script, style')) return;
        out.push({ chap: entry.chap, chapTitle, partTitle, el });
      }
      if (entry.header) pushEl(entry.header, chapTitle);
      entry.nodes.forEach(el => {
        // Unwrap generic layout wrappers with many children so pages flow naturally without giant gaps
        const tag = el.tagName;
        if ((tag === 'SECTION' || tag === 'DIV') && !el.className && el.children.length > 1) {
          Array.from(el.children).forEach(ch => pushEl(ch, null));
        } else {
          pushEl(el, null);
        }
      });
      return out;
    }

    function buildPages(targetKey) {
      ensureShellDom();
      snapshotOriginalOnce();
      restoreSplitFragments();
      if (!shellEl) return;

      const prefs = S ? S.get() : { bookDensity: 'balanced', pageMaxHeightPct: 98, imgMaxHeightPct: 100 };
      currentLayout = detectLayout();
      shellEl.setAttribute('data-layout', currentLayout);
      shellEl.setAttribute('data-book-density', prefs.bookDensity || 'balanced');
      shellEl.removeAttribute('data-spread-mode');

      const leftFlow = document.getElementById('svBookLeftFlow');
      const measureCol = document.getElementById('svBookMeasure');
      const pool = document.getElementById('svBookPool');
      if (!leftFlow || !measureCol || !pool) return;

      const rect = leftFlow.getBoundingClientRect();
      const flowW = Math.max(280, Math.floor(rect.width - 4));
      const flowH = Math.max(320, Math.floor(rect.height - 4));
      const densMult = prefs.bookDensity === 'compact' ? 0.96 : (prefs.bookDensity === 'relaxed' ? 0.80 : 0.89);
      const softCapH = Math.floor(flowH * densMult * ((prefs.pageMaxHeightPct || 98) / 100));

      const imgMod = Number(getComputedStyle(document.documentElement).getPropertyValue('--sv-img-max-h-mod') || 1) || 1;
      document.documentElement.style.setProperty('--sv-book-img-h', Math.round(Math.min(270, Math.max(125, flowH * 0.34)) * imgMod) + 'px');

      measureCol.style.width = flowW + 'px';
      measureCol.innerHTML = '';

      const raw = [];
      chaptersMeta.forEach(entry => {
        if (entry.chap === 0 && entry.cover) {
          measureCol.appendChild(entry.cover);
          raw.push({ chap: 0, chapTitle: cfg.shortTitle || 'Contents', el: entry.cover, isChapStart: false });
          return;
        }
        const items = collectBlocksForChapter(entry, entry.title);
        items.forEach((it, idx) => {
          measureCol.appendChild(it.el);
          raw.push({ chap: entry.chap, chapTitle: entry.title, el: it.el, isChapStart: idx === 0 });
        });
      });

      const measured = raw.map(item => {
        const r = item.el.getBoundingClientRect();
        const cs = getComputedStyle(item.el);
        const tbl = item.el.matches?.('table') ? item.el : item.el.querySelector?.(':scope > table');
        return {
          ...item,
          h: Math.ceil(r.height),
          mb: Math.ceil(parseFloat(cs.marginBottom) || 0),
          isHeading: /^H[1-4]$/.test(item.el.tagName),
          tbl: tbl && tbl.querySelector('tbody') ? tbl : null,
          isList: (item.el.tagName === 'UL' || item.el.tagName === 'OL') && item.el.children.length >= 2
        };
      });

      // Row/item measurements in pure read phase
      const splitMeta = new Map();
      measured.forEach(m => {
        if (m.tbl && m.h > flowH * 0.35) {
          const tbody = m.tbl.querySelector('tbody');
          const thead = m.tbl.querySelector('thead');
          const rows = Array.from(tbody.rows);
          if (rows.length > 2) {
            splitMeta.set(m.el, {
              kind: 'table',
              tbl: m.tbl,
              thead,
              tbody,
              thH: thead ? Math.ceil(thead.getBoundingClientRect().height) : 0,
              rows,
              rHs: rows.map(tr => Math.max(20, Math.ceil(tr.getBoundingClientRect().height)))
            });
          }
        } else if (m.isList && m.h > flowH * 0.32) {
          const items = Array.from(m.el.children);
          splitMeta.set(m.el, {
            kind: 'list',
            items,
            iHs: items.map(li => Math.max(18, Math.ceil(li.getBoundingClientRect().height + 4)))
          });
        }
      });

      // Helper: split any oversized table/list chunk cleanly
      const finalBlocks = [];
      const chunkMax = Math.max(220, Math.floor(softCapH * 0.88));
      measured.forEach(m => {
        const sp = splitMeta.get(m.el);
        if (sp && sp.kind === 'table') {
          const { tbl, thead, tbody, thH, rows, rHs } = sp;
          const chunks = [];
          let cur = [], acc = thH + 14;
          rows.forEach((tr, idx) => {
            if (cur.length >= 2 && acc + rHs[idx] > chunkMax) {
              chunks.push(cur);
              cur = [tr];
              acc = thH + 14 + rHs[idx];
            } else {
              cur.push(tr);
              acc += rHs[idx];
            }
          });
          if (cur.length) chunks.push(cur);
          if (chunks.length > 1) {
            const origRows = rows.slice();
            const created = [];
            splitCleanups.push(() => { origRows.forEach(r => tbody.appendChild(r)); created.forEach(w => w.remove()); });
            tbody.innerHTML = '';
            chunks[0].forEach(r => tbody.appendChild(r));
            finalBlocks.push({ ...m, h: thH + chunks[0].reduce((a, r) => a + rHs[origRows.indexOf(r)], 0) + 14 });
            for (let c = 1; c < chunks.length; c++) {
              const wrap = document.createElement('div');
              wrap.className = m.el.className || 'sv-split-table';
              const nt = document.createElement('table');
              nt.className = tbl.className;
              if (thead) nt.appendChild(thead.cloneNode(true));
              const nb = document.createElement('tbody');
              chunks[c].forEach(r => nb.appendChild(r));
              nt.appendChild(nb);
              wrap.appendChild(nt);
              pool.appendChild(wrap);
              created.push(wrap);
              finalBlocks.push({
                ...m,
                el: wrap,
                h: thH + chunks[c].reduce((a, r) => a + rHs[origRows.indexOf(r)], 0) + 14,
                isChapStart: false,
                isHeading: false
              });
            }
            return;
          }
        } else if (sp && sp.kind === 'list') {
          const { items, iHs } = sp;
          const chunks = [];
          let cur = [], acc = 8, startIdx = m.el.tagName === 'OL' ? (Number(m.el.getAttribute('start')) || 1) : 1;
          const starts = [startIdx];
          items.forEach((li, idx) => {
            if (cur.length >= 1 && acc + iHs[idx] > chunkMax) {
              chunks.push(cur);
              startIdx += cur.length;
              starts.push(startIdx);
              cur = [li];
              acc = 8 + iHs[idx];
            } else {
              cur.push(li);
              acc += iHs[idx];
            }
          });
          if (cur.length) chunks.push(cur);
          if (chunks.length > 1) {
            const orig = items.slice(), listEl = m.el, created = [];
            splitCleanups.push(() => { orig.forEach(li => listEl.appendChild(li)); created.forEach(l => l.remove()); });
            listEl.innerHTML = '';
            chunks[0].forEach(li => listEl.appendChild(li));
            finalBlocks.push({ ...m, h: chunks[0].reduce((a, li) => a + iHs[orig.indexOf(li)], 0) + 8 });
            for (let c = 1; c < chunks.length; c++) {
              const nl = document.createElement(listEl.tagName);
              nl.className = listEl.className;
              if (listEl.tagName === 'OL') nl.setAttribute('start', String(starts[c]));
              chunks[c].forEach(li => nl.appendChild(li));
              pool.appendChild(nl);
              created.push(nl);
              finalBlocks.push({
                ...m,
                el: nl,
                h: chunks[c].reduce((a, li) => a + iHs[orig.indexOf(li)], 0) + 8,
                isChapStart: false,
                isHeading: false
              });
            }
            return;
          }
        }
        finalBlocks.push(m);
      });

      finalBlocks.forEach(b => pool.appendChild(b.el));

      // Greedy pack + Spread-balance refinement (target 70-85% textbook fill)
      const builtPages = [];
      let curPg = null;
      let curPart = cfg.shortTitle || 'Contents';
      function newPg(chap, chapTitle, partTitle) {
        curPg = { index: builtPages.length, chap, chapTitle, partTitle: partTitle || chapTitle, nodes: [], blocks: [], h: 0, anchors: [] };
        builtPages.push(curPg);
      }

      for (let i = 0; i < finalBlocks.length; i++) {
        const b = finalBlocks[i];
        if (b.isHeading) curPart = b.el.textContent.trim().slice(0, 44);
        if (b.isChapStart || !curPg) newPg(b.chap, b.chapTitle, b.isChapStart ? b.chapTitle : curPart);

        const nextB = finalBlocks[i + 1];
        const keepNext = (b.isHeading && nextB && nextB.chap === b.chap && nextB.h <= softCapH * 0.65) ? Math.min(72, nextB.h + 10) : 0;
        const effH = b.h + (curPg.blocks.length > 0 ? Math.max(6, Math.min(14, b.mb)) : 0);
        const isLast = !nextB || nextB.chap !== b.chap;
        const cap = (isLast && b.h < softCapH * 0.25) ? Math.floor(flowH * 0.95) : softCapH;

        if (curPg.blocks.length > 0 && curPg.h + effH + keepNext > cap) {
          newPg(b.chap, b.chapTitle, curPart);
        }
        curPg.blocks.push(b);
        curPg.nodes.push(b.el);
        curPg.h += (curPg.blocks.length > 1 ? effH : b.h);
        if (b.el.dataset?.svKey) curPg.anchors.push(b.el.dataset.svKey);
        if (b.el.id) curPg.anchors.push(b.el.id);
      }

      // Pass 2: Pull boundary blocks forward/backward to eliminate <50% sparse pages where adjacent blocks fit
      for (let pi = 0; pi < builtPages.length - 1; pi++) {
        const pA = builtPages[pi];
        const pB = builtPages[pi + 1];
        if (pA.chap !== pB.chap || pA.chap === 0 || pB.blocks.length === 0) continue;
        while (pB.blocks.length > 0 && pA.h < softCapH * 0.68) {
          const cand = pB.blocks[0];
          const addH = cand.h + 10;
          if (cand.isHeading && pB.blocks.length > 1 && (pA.h + addH + Math.min(60, pB.blocks[1].h) > flowH * 0.93)) break;
          if (pA.h + addH <= flowH * 0.93) {
            pB.blocks.shift();
            pB.nodes.shift();
            pA.blocks.push(cand);
            pA.nodes.push(cand.el);
            pA.h += addH;
            pB.h = Math.max(0, pB.h - addH);
          } else break;
        }
      }

      // Drop any emptied pages and reindex
      pages = builtPages.filter(p => p.nodes.length > 0);
      pages.forEach((p, idx) => { p.index = idx; });

      spreads = [];
      if (currentLayout === 'single') {
        pages.forEach((pg, idx) => { pg.spreadIdx = idx; spreads.push({ left: pg, right: null, singleCentered: false }); });
      } else {
        let i = 0;
        while (i < pages.length) {
          const p = pages[i];
          const n = pages[i + 1];
          if (p.chap === 0 || !n || n.chap !== p.chap) {
            p.spreadIdx = spreads.length;
            spreads.push({ left: p, right: null, singleCentered: true });
            i += 1;
          } else {
            const si = spreads.length;
            p.spreadIdx = si; n.spreadIdx = si;
            spreads.push({ left: p, right: n, singleCentered: false });
            i += 2;
          }
        }
      }

      let targetSpread = currentSpread;
      if (targetKey) {
        for (let pi = 0; pi < pages.length; pi++) {
          if (pages[pi].anchors.includes(targetKey)) {
            targetSpread = pages[pi].spreadIdx || 0;
            break;
          }
        }
      }
      currentSpread = Math.min(Math.max(0, spreads.length - 1), Math.max(0, targetSpread));
      renderSpread();
    }

    function flushSlot(flowEl) {
      const pool = document.getElementById('svBookPool');
      if (!flowEl) return;
      while (flowEl.firstChild) {
        if (pool) pool.appendChild(flowEl.firstChild);
        else flowEl.firstChild.remove();
      }
      flowEl.scrollTop = 0;
    }

    function renderSpread() {
      if (!shellEl) return;
      const total = Math.max(1, pages.length);
      const maxSp = Math.max(0, spreads.length - 1);
      currentSpread = Math.min(maxSp, Math.max(0, currentSpread));
      const sp = spreads[currentSpread] || { left: null, right: null, singleCentered: false };

      if (currentLayout === 'double' && sp.singleCentered) shellEl.setAttribute('data-spread-mode', 'single-centered');
      else shellEl.removeAttribute('data-spread-mode');

      const lFlow = document.getElementById('svBookLeftFlow');
      const rFlow = document.getElementById('svBookRightFlow');
      flushSlot(lFlow);
      flushSlot(rFlow);

      if (sp.left && lFlow) {
        sp.left.nodes.forEach(n => lFlow.appendChild(n));
        document.getElementById('svHR1').textContent = (sp.left.partTitle || sp.left.chapTitle || '').toUpperCase();
        document.getElementById('svFL1').textContent = String(sp.left.index + 1).padStart(2, '0');
      }
      if (currentLayout === 'double' && !sp.singleCentered && sp.right && rFlow) {
        sp.right.nodes.forEach(n => rFlow.appendChild(n));
        document.getElementById('svHR2').textContent = (sp.right.partTitle || sp.right.chapTitle || '').toUpperCase();
        document.getElementById('svFR2').textContent = String(sp.right.index + 1).padStart(2, '0');
        document.getElementById('svFTot').style.display = 'none';
      } else {
        const ft = document.getElementById('svFTot');
        if (ft) { ft.style.display = 'inline'; ft.textContent = `of ${String(total).padStart(2, '0')}`; }
      }

      if (sp.left?.anchors?.length) {
        lastAnchorKey = sp.left.anchors[0];
        try { localStorage.setItem(anchorKeyStore, lastAnchorKey); } catch (e) {}
      }

      const st = document.getElementById('svBookStatusText');
      if (st) {
        const lNum = sp.left ? sp.left.index + 1 : 1;
        if (currentLayout === 'double' && !sp.singleCentered && sp.right) {
          st.textContent = `Pages ${String(lNum).padStart(2, '0')}–${String(sp.right.index + 1).padStart(2, '0')} of ${total} · Spread ${currentSpread + 1}/${maxSp + 1}`;
        } else {
          st.textContent = `Page ${String(lNum).padStart(2, '0')} of ${total}`;
        }
      }
      const pBtn = document.getElementById('svBPrev');
      const nBtn = document.getElementById('svBNext');
      if (pBtn) pBtn.disabled = currentSpread <= 0;
      if (nBtn) nBtn.disabled = currentSpread >= maxSp;

      const dens = S ? S.get().bookDensity : 'balanced';
      bottomEl?.querySelectorAll('[data-sv-dens]').forEach(b => {
        b.style.borderColor = b.dataset.svDens === dens ? '#E2CE9F' : 'rgba(196,164,106,0.45)';
        b.style.background = b.dataset.svDens === dens ? '#7041A6' : '#202C3C';
      });
    }

    function turn(delta) {
      const target = Math.min(Math.max(0, spreads.length - 1), Math.max(0, currentSpread + delta));
      if (target !== currentSpread) {
        currentSpread = target;
        renderSpread();
      }
    }

    function scheduleRepaginate() {
      if (!document.body.classList.contains('sv-book-active')) return;
      clearTimeout(repagTimer);
      repagTimer = setTimeout(() => buildPages(lastAnchorKey), 90);
    }

    function activateBookMode() {
      ensureShellDom();
      document.body.classList.add('sv-book-active');
      if (pageRuleEl) pageRuleEl.textContent = '@page { size: A4 landscape; margin: 4mm; }';
      requestAnimationFrame(() => buildPages(lastAnchorKey));
    }

    function activateScrollMode() {
      document.body.classList.remove('sv-book-active');
      if (pageRuleEl) pageRuleEl.textContent = '@page { size: A4 portrait; margin: 14mm 12mm; }';
      if (initialized) restoreScrollDom();
    }

    function printBookProof() {
      ensureShellDom();
      if (!document.body.classList.contains('sv-book-active')) {
        activateBookMode();
      }
      if (!spreads.length) buildPages(lastAnchorKey);
      const savedIdx = currentSpread;
      const binding = document.getElementById('svBookBinding');
      const rect = binding ? binding.getBoundingClientRect() : null;
      const pw = Math.max(680, Math.round(rect?.width || 1244));
      const ph = Math.max(420, Math.round(rect?.height || 660));
      const pzoom = Math.min(1, 1074 / pw, 744 / ph);

      flushSlot(document.getElementById('svBookLeftFlow'));
      flushSlot(document.getElementById('svBookRightFlow'));

      proofRootEl.innerHTML = '';
      proofRootEl.style.setProperty('--sv-proof-w', pw + 'px');
      proofRootEl.style.setProperty('--sv-proof-h', ph + 'px');
      proofRootEl.style.setProperty('--sv-proof-zoom', pzoom.toFixed(4));

      const frag = document.createDocumentFragment();
      const total = Math.max(1, pages.length);
      spreads.forEach(sp => {
        const sheet = document.createElement('div');
        sheet.className = 'sv-proof-sheet';
        const stage = document.createElement('div');
        stage.className = 'sv-proof-stage';
        const frame = document.createElement('div');
        frame.className = 'sv-proof-frame';
        const sh = document.createElement('div');
        sh.className = 'sv-book-shell';
        sh.setAttribute('data-layout', currentLayout);
        if (currentLayout === 'double' && sp.singleCentered) sh.setAttribute('data-spread-mode', 'single-centered');
        const bd = document.createElement('div');
        bd.className = 'sv-book-binding';
        const sr = document.createElement('div');
        sr.className = 'sv-book-spread';

        function mkSlot(side, pg, showTot) {
          const sl = document.createElement('section');
          sl.className = 'sv-page-slot ' + side;
          const rh = document.createElement('div'); rh.className = 'sv-rhead';
          rh.innerHTML = `<span>${cfg.shortTitle || 'STUDY VAULT'}</span><span>${(pg.partTitle || pg.chapTitle || '').toUpperCase()}</span>`;
          const fl = document.createElement('div'); fl.className = 'sv-book-flow';
          pg.nodes.forEach(n => fl.appendChild(n));
          const rf = document.createElement('div'); rf.className = 'sv-rfoot';
          rf.innerHTML = `<span>${String(pg.index + 1).padStart(2, '0')}</span>${showTot ? `<span>of ${String(total).padStart(2, '0')}</span>` : ''}`;
          sl.append(rh, fl, rf);
          return sl;
        }
        const single = !(currentLayout === 'double' && !sp.singleCentered);
        if (sp.left) sr.appendChild(mkSlot('sv-page-left', sp.left, single));
        if (!single && sp.right) sr.appendChild(mkSlot('sv-page-right', sp.right, false));
        bd.appendChild(sr); sh.appendChild(bd); frame.appendChild(sh); stage.appendChild(frame); sheet.appendChild(stage);
        frag.appendChild(sheet);
      });
      proofRootEl.appendChild(frag);
      if (pageRuleEl) pageRuleEl.textContent = '@page { size: A4 landscape; margin: 4mm; }';
      document.documentElement.classList.add('sv-printing-proof');

      const cleanup = () => {
        document.documentElement.classList.remove('sv-printing-proof');
        const pool = document.getElementById('svBookPool');
        proofRootEl.querySelectorAll('.sv-book-flow').forEach(f => {
          while (f.firstChild) { if (pool) pool.appendChild(f.firstChild); else f.firstChild.remove(); }
        });
        proofRootEl.innerHTML = '';
        currentSpread = savedIdx;
        renderSpread();
      };
      window.addEventListener('afterprint', cleanup, { once: true });
      window.print();
    }

    window.addEventListener('resize', scheduleRepaginate);
    window.addEventListener('orientationchange', scheduleRepaginate);
    if (document.fonts?.ready) {
      document.fonts.ready.then(scheduleRepaginate);
    }

    return {
      activateBookMode,
      activateScrollMode,
      scheduleRepaginate,
      printBookProof,
      getPageStatus: () => ({ currentSpread, totalPages: pages.length, totalSpreads: spreads.length })
    };
  }

  global.StudyVaultBookEngine = { createEngine };
})(window);
