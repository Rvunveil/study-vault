/* Study Vault S Pen Instant Highlighter
   - Detects S Pen (pointerType === 'pen') touches in reading areas and surfaces one minimal Highlight pill.
   - Works with both native S Pen text selection AND one-tap Pen Drag-to-Highlight mode (Chrome + Firefox compatible).
   - Stores highlights per subjectId with semantic block anchors in StudyVaultStore (IDB + localStorage).
   - Non-destructive rendering via CSS Custom Highlight API (::highlight(sv-spen)) + DOM client-rect fallback. */
(function (global) {
  'use strict';
  if (global.StudyVaultHighlights) return;

  const Store = global.StudyVaultStore;
  const doc = document;
  const HAS_CSS_HIGHLIGHT = !!(global.CSS && global.CSS.highlights && typeof global.Highlight === 'function');

  let cfg = { subjectId: 'generic', canvasSelector: 'main', isBook: () => false, element: null };
  let items = [];
  let hydratedSid = '';
  let pill = null, pop = null, fallbackLayer = null;
  let penMode = false;
  let drag = null;
  let activeRanges = []; // [{ id, range }]
  let lastPenClient = null;
  let previewHighlight = null;

  const lsKey = () => 'studyvault:highlights:v1:' + cfg.subjectId;

  function load() {
    const sid = cfg.subjectId;
    if (hydratedSid === sid) return items;
    hydratedSid = sid;
    items = Store ? (Store.lsGet(lsKey(), []) || []) : [];
    if (Store) {
      Store.idbGet('highlights', sid).then(idbItems => {
        if (Array.isArray(idbItems) && idbItems.length) {
          const map = new Map();
          items.forEach(x => map.set(x.id, x));
          let changed = false;
          idbItems.forEach(x => { if (!map.has(x.id)) { map.set(x.id, x); changed = true; } });
          if (changed) {
            items = Array.from(map.values());
            Store.lsSet(lsKey(), items);
            render();
          }
        }
      });
    }
    return items;
  }

  function save() {
    if (!Store) return;
    Store.lsSet(lsKey(), items);
    Store.idbSet('highlights', cfg.subjectId, items);
  }

  // -------------------- Semantic block anchor & offset helpers --------------------
  function readingRoot() {
    if (cfg.isBook()) return doc.getElementById('bookSpread');
    return doc.querySelector(cfg.canvasSelector) || doc.querySelector('main') || doc.body;
  }

  function inReadableArea(target) {
    if (!target || !target.closest) return false;
    if (target.closest('button, input, select, textarea, a, label, .svv, .svv-ctx, .svh-pill, .svh-pop, .book-chrome, .book-bottom-bar, .book-thumb-zone, .book-edge-zone, .topbar, header.topbar, [data-sv-topbar], [data-sv-sidebar], .sv-s-overlay, .sv-forest-backdrop, .lab-overlay, .memory-lab-overlay')) return false;
    if (cfg.isBook()) return !!target.closest('#bookSpread .book-page-flow');
    const root = readingRoot();
    return !!root && root.contains(target);
  }

  function blockForNode(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return null;
    if (cfg.isBook()) return el.closest('.book-page-flow [data-key]') || el.closest('.book-page-flow > *');
    return el.closest('[data-book-key]') || el.closest('p, li, td, th, blockquote, h1, h2, h3, h4, h5, figcaption, .formula-panel, .kpi-callout, [id]');
  }

  function originalBlockFor(el) {
    if (!el) return null;
    const key = el.dataset.key || el.dataset.bookKey;
    if (key && cfg.element) {
      const orig = cfg.element(key);
      if (orig) return orig;
    }
    const oid = el.dataset.oid || el.id;
    if (oid) {
      const orig = doc.getElementById(oid);
      if (orig) return orig;
    }
    return el;
  }

  function textOffsetOf(root, targetNode, targetOff) {
    const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, acc = 0;
    while ((n = w.nextNode())) {
      if (n === targetNode) return acc + Math.min(targetOff, n.length);
      acc += n.length;
    }
    // Element-level boundary (e.g., pointer on element between child nodes)
    try {
      const r = doc.createRange();
      r.selectNodeContents(root);
      r.setEnd(targetNode, targetOff);
      return r.toString().length;
    } catch (e) { return acc; }
  }

  function textPoint(root, off) {
    const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, acc = 0, last = null;
    while ((n = w.nextNode())) {
      if (acc + n.length >= off) return [n, Math.max(0, off - acc)];
      acc += n.length; last = n;
    }
    return last ? [last, last.length] : null;
  }

  function fragmentOffsetInOriginal(fragEl, origEl) {
    if (!fragEl || !origEl || fragEl === origEl) return 0;
    if (!fragEl.classList.contains('bk-cont')) return 0;
    const sample = fragEl.textContent.slice(0, 64);
    if (!sample) return 0;
    const idx = origEl.textContent.indexOf(sample);
    return idx >= 0 ? idx : 0;
  }

  function caretFromPoint(x, y) {
    if (doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(x, y);
      return p && p.offsetNode ? { node: p.offsetNode, offset: p.offset } : null;
    }
    if (doc.caretRangeFromPoint) {
      const r = doc.caretRangeFromPoint(x, y);
      return r ? { node: r.startContainer, offset: r.startOffset } : null;
    }
    return null;
  }

  function saveRangeAsHighlight(range) {
    if (!range || range.collapsed) return null;
    const text = range.toString();
    if (text.trim().length < 2) return null;

    const blk = blockForNode(range.startContainer);
    if (!blk) return null;
    const orig = originalBlockFor(blk);
    const blkText = blk.textContent;
    const origText = orig.textContent;

    const rawStart = textOffsetOf(blk, range.startContainer, range.startOffset);
    const rawEnd = textOffsetOf(blk, range.endContainer, range.endOffset);
    const s0 = Math.min(rawStart, rawEnd), e0 = Math.max(rawStart, rawEnd);
    if (e0 <= s0) return null;

    const prefix = blkText.slice(Math.max(0, s0 - 24), s0);
    const suffix = blkText.slice(e0, e0 + 24);
    const fragBase = fragmentOffsetInOriginal(blk, orig);

    let startOffset = fragBase + s0;
    let endOffset = fragBase + e0;
    if (orig !== blk) {
      const exact = origText.indexOf(prefix + text + suffix);
      if (exact >= 0) {
        startOffset = exact + prefix.length;
        endOffset = startOffset + text.length;
      } else {
        const sub = origText.indexOf(text, Math.max(0, fragBase - 10));
        if (sub >= 0) { startOffset = sub; endOffset = sub + text.length; }
      }
    }

    const ch = orig.closest('[data-q], section.chapter-block, article.chapter-article, .chapter-section');
    const sec = orig.closest('h2, h3, [data-title]') || blk.previousElementSibling;
    const key = blk.dataset.key || blk.dataset.bookKey || orig.dataset.bookKey || '';
    const origId = orig.id || orig.dataset.oid || blk.dataset.oid || blk.id || '';

    // Prevent duplicate identical highlight on exact same span
    load();
    const dup = items.find(h =>
      (key ? h.blockKey === key : h.origId === origId) &&
      Math.abs(h.startOffset - startOffset) <= 2 && Math.abs(h.endOffset - endOffset) <= 2
    );
    if (dup) return dup;

    const rec = {
      id: 'svh_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      subjectId: cfg.subjectId,
      chapter: ch ? (ch.getAttribute('data-q') || ch.id || '') : '',
      sectionId: sec?.id || '',
      blockKey: key,
      origId,
      startOffset,
      endOffset,
      text,
      prefix,
      suffix,
      createdAt: Date.now()
    };
    items.push(rec);
    save();
    render();
    return rec;
  }

  function resolveRangeInElement(h, el, origEl) {
    const txt = el.textContent;
    if (!txt) return null;
    const base = fragmentOffsetInOriginal(el, origEl);
    const lo = h.startOffset - base;
    const hi = h.endOffset - base;

    let s = -1, e = -1;
    if (lo >= 0 && hi <= txt.length && txt.slice(lo, hi) === h.text) {
      s = lo; e = hi;
    } else if (hi > 0 && lo < txt.length) {
      // Partial fragment match across Book Mode page break
      const cLo = Math.max(0, lo), cHi = Math.min(txt.length, hi);
      const expected = h.text.slice(cLo - lo, h.text.length - (hi - cHi));
      if (expected.length >= 2 && txt.slice(cLo, cHi) === expected) { s = cLo; e = cHi; }
    }
    if (s < 0) {
      const fullSearch = txt.indexOf(h.prefix + h.text + h.suffix);
      if (fullSearch >= 0) { s = fullSearch + h.prefix.length; e = s + h.text.length; }
      else {
        const idx = txt.indexOf(h.text);
        if (idx >= 0) { s = idx; e = idx + h.text.length; }
      }
    }
    if (s < 0 || e <= s) return null;
    const p1 = textPoint(el, s), p2 = textPoint(el, e);
    if (!p1 || !p2) return null;
    try {
      const r = doc.createRange();
      r.setStart(p1[0], p1[1]);
      r.setEnd(p2[0], p2[1]);
      return r;
    } catch (err) { return null; }
  }

  function findMatchingDomElements(h, root) {
    const found = [];
    if (h.blockKey) {
      root.querySelectorAll(`[data-key="${CSS.escape(h.blockKey)}"], [data-book-key="${CSS.escape(h.blockKey)}"]`).forEach(e => found.push(e));
    }
    if (!found.length && h.origId) {
      const e = doc.getElementById(h.origId);
      if (e && root.contains(e)) found.push(e);
      root.querySelectorAll(`[data-oid="${CSS.escape(h.origId)}"]`).forEach(x => { if (!found.includes(x)) found.push(x); });
    }
    return found;
  }

  function clearFallbackLayer() {
    if (fallbackLayer) fallbackLayer.textContent = '';
  }

  function renderFallbackRects(pairs, root) {
    if (!fallbackLayer) {
      fallbackLayer = doc.createElement('div');
      fallbackLayer.className = 'svh-layer';
      fallbackLayer.setAttribute('aria-hidden', 'true');
    }
    if (fallbackLayer.parentElement !== root) {
      if (getComputedStyle(root).position === 'static') root.style.position = 'relative';
      root.appendChild(fallbackLayer);
    }
    fallbackLayer.textContent = '';
    const hostRect = root.getBoundingClientRect();
    const frag = doc.createDocumentFragment();
    pairs.forEach(({ range }) => {
      Array.from(range.getClientRects()).forEach(rc => {
        if (rc.width < 2 || rc.height < 2) return;
        const d = doc.createElement('div');
        d.className = 'svh-rect';
        d.style.left = (rc.left - hostRect.left + root.scrollLeft) + 'px';
        d.style.top = (rc.top - hostRect.top + root.scrollTop) + 'px';
        d.style.width = rc.width + 'px';
        d.style.height = rc.height + 'px';
        frag.appendChild(d);
      });
    });
    fallbackLayer.appendChild(frag);
  }

  function render() {
    load();
    const root = readingRoot();
    if (!root) return;
    activeRanges = [];
    items.forEach(h => {
      const els = findMatchingDomElements(h, root);
      els.forEach(el => {
        const orig = originalBlockFor(el);
        const r = resolveRangeInElement(h, el, orig);
        if (r) activeRanges.push({ id: h.id, range: r });
      });
    });

    if (HAS_CSS_HIGHLIGHT) {
      clearFallbackLayer();
      const setList = activeRanges.map(x => x.range);
      if (previewHighlight) setList.push(previewHighlight);
      if (setList.length) global.CSS.highlights.set('sv-spen', new global.Highlight(...setList));
      else global.CSS.highlights.delete('sv-spen');
    } else {
      const pairs = previewHighlight ? activeRanges.concat([{ id: '__preview', range: previewHighlight }]) : activeRanges;
      if (pairs.length) renderFallbackRects(pairs, root);
      else clearFallbackLayer();
    }
  }

  // -------------------- Minimal Floating Highlight Pill & Management Popover --------------------
  function ensurePill() {
    if (pill) return pill;
    pill = doc.createElement('div');
    pill.className = 'svh-pill';
    pill.id = 'svHighlightPill';
    pill.hidden = true;
    pill.innerHTML = `<button type="button" class="svh-btn" id="svHighlightAction"><span class="svh-dot"></span><span id="svHighlightLabel">Highlight</span></button>` +
      `<button type="button" class="svh-off" id="svHighlightDisable" aria-label="Turn off S Pen highlight tool" hidden>✕</button>`;
    doc.body.appendChild(pill);

    pill.querySelector('#svHighlightAction').addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const sel = global.getSelection && global.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed && sel.toString().trim().length >= 2) {
        const r = sel.getRangeAt(0);
        if (inReadableArea(r.commonAncestorContainer)) {
          saveRangeAsHighlight(r);
          try { sel.removeAllRanges(); } catch (x) {}
          penMode = false;
          updatePillUi(lastPenClient?.x, lastPenClient?.y);
          setTimeout(() => { if (!penMode) hidePill(); }, 700);
          return;
        }
      }
      penMode = !penMode;
      updatePillUi(lastPenClient?.x, lastPenClient?.y);
    });

    pill.querySelector('#svHighlightDisable').addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      penMode = false;
      hidePill();
    });
    return pill;
  }

  function updatePillUi(x, y) {
    ensurePill();
    const sel = global.getSelection && global.getSelection();
    const hasSel = !!(sel && sel.rangeCount && !sel.isCollapsed && sel.toString().trim().length >= 2 && inReadableArea(sel.getRangeAt(0).commonAncestorContainer));
    const lbl = pill.querySelector('#svHighlightLabel');
    const dis = pill.querySelector('#svHighlightDisable');
    pill.classList.toggle('is-active', penMode || hasSel);
    dis.hidden = !penMode;
    lbl.textContent = hasSel ? 'Highlight' : (penMode ? 'Highlight ON · Drag pen' : 'Highlight');

    if (hasSel) {
      const r = sel.getRangeAt(0).getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top - 10;
    }
    if (x === undefined || y === undefined) return;
    pill.hidden = false;
    const pr = pill.getBoundingClientRect();
    const px = Math.min(global.innerWidth - pr.width - 10, Math.max(10, x - pr.width / 2));
    const py = y - pr.height - 14 < 10 ? Math.min(global.innerHeight - pr.height - 10, y + 26) : Math.max(10, y - pr.height - 14);
    pill.style.left = Math.round(px) + 'px';
    pill.style.top = Math.round(py) + 'px';
  }

  function hidePill() {
    if (pill && !penMode) pill.hidden = true;
  }

  function closePop() {
    if (pop) { pop.remove(); pop = null; }
  }

  function hitHighlightAt(x, y) {
    for (let i = activeRanges.length - 1; i >= 0; i--) {
      const rects = activeRanges[i].range.getClientRects();
      for (let j = 0; j < rects.length; j++) {
        const rc = rects[j];
        if (x >= rc.left - 3 && x <= rc.right + 3 && y >= rc.top - 3 && y <= rc.bottom + 3) {
          return activeRanges[i].id;
        }
      }
    }
    return null;
  }

  function openHighlightPop(id, x, y) {
    closePop();
    const h = items.find(k => k.id === id);
    if (!h) return;
    pop = doc.createElement('div');
    pop.className = 'svh-pop';
    pop.innerHTML = `
      <span class="svh-pop-title">Highlight</span>
      <button type="button" class="svh-pop-btn" data-act="remove">Remove</button>
      <button type="button" class="svh-pop-btn" data-act="clear">Clear all (${items.length})</button>
      <button type="button" class="svh-pop-btn" data-act="backup">Backup</button>
    `;
    doc.body.appendChild(pop);
    const pr = pop.getBoundingClientRect();
    pop.style.left = Math.round(Math.min(global.innerWidth - pr.width - 10, Math.max(10, x - pr.width / 2))) + 'px';
    pop.style.top = Math.round(y + 14 + pr.height > global.innerHeight - 10 ? Math.max(10, y - pr.height - 12) : Math.max(10, y + 14)) + 'px';

    pop.querySelector('[data-act=remove]').addEventListener('click', () => {
      removeById(id);
      closePop();
    });
    pop.querySelector('[data-act=clear]').addEventListener('click', () => {
      if (global.confirm ? global.confirm(`Clear all ${items.length} highlights in this subject?`) : true) {
        clearAll();
        closePop();
      }
    });
    pop.querySelector('[data-act=backup]').addEventListener('click', () => {
      const box = pop.querySelector('.svh-pop-backup') || doc.createElement('div');
      box.className = 'svh-pop-backup';
      box.innerHTML = `<textarea rows="3" spellcheck="false" aria-label="Highlights JSON">${exportJson()}</textarea>
        <div style="display:flex;gap:6px;margin-top:4px;"><button type="button" class="svh-pop-btn" data-imp>Import JSON</button><button type="button" class="svh-pop-btn" data-cpy>Copy</button></div>`;
      if (!box.parentElement) pop.appendChild(box);
      box.querySelector('[data-cpy]').addEventListener('click', () => { const ta = box.querySelector('textarea'); ta.select(); try { navigator.clipboard?.writeText(ta.value); } catch (e) {} });
      box.querySelector('[data-imp]').addEventListener('click', () => {
        try { importJson(box.querySelector('textarea').value); closePop(); } catch (e) { box.querySelector('textarea').style.borderColor = '#e25555'; }
      });
    });
  }

  function removeById(id) {
    items = items.filter(h => h.id !== id);
    save();
    render();
  }

  function clearAll() {
    items = [];
    save();
    render();
  }

  function exportJson() {
    load();
    return JSON.stringify({ version: 1, subjectId: cfg.subjectId, highlights: items }, null, 2);
  }

  function importJson(text) {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : parsed?.highlights;
    if (!Array.isArray(arr)) throw new Error('Invalid highlights JSON');
    load();
    const map = new Map(items.map(x => [x.id, x]));
    arr.forEach(h => { if (h && h.id && h.text) map.set(h.id, h); });
    items = Array.from(map.values());
    save();
    render();
    return items.length;
  }

  // -------------------- Pointer & Selection Arbitration --------------------
  let penHideTimer = null;

  function onPointerDown(e) {
    if (pop && !e.target.closest?.('.svh-pop')) closePop();
    if (pill && e.target.closest?.('.svh-pill')) return;
    if (global.StudyVaultViewer?.isOpen() || global.StudyVaultViewer?.isMenuOpen?.()) return;

    if (e.pointerType === 'pen') {
      if (!inReadableArea(e.target)) return;
      clearTimeout(penHideTimer);
      lastPenClient = { x: e.clientX, y: e.clientY };
      updatePillUi(e.clientX, e.clientY);

      if (penMode) {
        const pt = caretFromPoint(e.clientX, e.clientY);
        if (pt) {
          drag = { id: e.pointerId, start: pt, sx: e.clientX, sy: e.clientY, moved: false };
          e.preventDefault();
        }
      }
      return;
    }

    // Finger/mouse touch clears transient pen pill (unless penMode is intentionally pinned)
    if (!penMode && pill && !pill.hidden) {
      const sel = global.getSelection && global.getSelection();
      if (!sel || sel.isCollapsed) hidePill();
    }
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true;
    const end = caretFromPoint(e.clientX, e.clientY);
    if (!end) return;
    try {
      const r = doc.createRange();
      const cmp = drag.start.node.compareDocumentPosition(end.node);
      const forward = drag.start.node === end.node ? drag.start.offset <= end.offset : !!(cmp & Node.DOCUMENT_POSITION_FOLLOWING);
      if (forward) { r.setStart(drag.start.node, drag.start.offset); r.setEnd(end.node, end.offset); }
      else { r.setStart(end.node, end.offset); r.setEnd(drag.start.node, drag.start.offset); }
      previewHighlight = r;
      render();
    } catch (err) {}
  }

  function onPointerUp(e) {
    if (drag && e.pointerId === drag.id) {
      const r = previewHighlight;
      previewHighlight = null;
      const wasMoved = drag.moved;
      drag = null;
      if (wasMoved && r && !r.collapsed) {
        saveRangeAsHighlight(r);
      } else {
        render();
        const hit = hitHighlightAt(e.clientX, e.clientY);
        if (hit) openHighlightPop(hit, e.clientX, e.clientY);
      }
      return;
    }

    if (e.pointerType === 'pen' && inReadableArea(e.target)) {
      lastPenClient = { x: e.clientX, y: e.clientY };
      setTimeout(() => {
        updatePillUi(lastPenClient.x, lastPenClient.y);
        if (!penMode) {
          penHideTimer = setTimeout(() => {
            const sel = global.getSelection && global.getSelection();
            if (!sel || sel.isCollapsed) hidePill();
          }, 3600);
        }
      }, 20);
    }
  }

  function onClick(e) {
    if (e.target.closest?.('.svh-pop, .svh-pill')) return;
    if (global.StudyVaultViewer?.isOpen() || global.StudyVaultViewer?.isMenuOpen?.()) return;
    if (global.getSelection && String(global.getSelection()).trim()) return;
    if (!inReadableArea(e.target)) return;
    const hit = hitHighlightAt(e.clientX, e.clientY);
    if (hit) openHighlightPop(hit, e.clientX, e.clientY);
  }

  function onSelectionChange() {
    if (!lastPenClient && !penMode) return;
    const sel = global.getSelection && global.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      if (inReadableArea(sel.getRangeAt(0).commonAncestorContainer)) {
        clearTimeout(penHideTimer);
        updatePillUi(lastPenClient?.x, lastPenClient?.y);
      }
    }
  }

  let bound = false;
  function init(options) {
    cfg = Object.assign(cfg, options || {});
    hydratedSid = '';
    load();
    if (!bound) {
      bound = true;
      doc.addEventListener('pointerdown', onPointerDown, true);
      doc.addEventListener('pointermove', onPointerMove, true);
      doc.addEventListener('pointerup', onPointerUp, true);
      doc.addEventListener('pointercancel', onPointerUp, true);
      doc.addEventListener('click', onClick);
      doc.addEventListener('selectionchange', onSelectionChange);
      global.addEventListener('resize', () => { if (!HAS_CSS_HIGHLIGHT) render(); });
    }
    setTimeout(render, 60);
  }

  global.StudyVaultHighlights = {
    init,
    refresh: render,
    highlightSelection: () => {
      const sel = global.getSelection && global.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
      const rec = saveRangeAsHighlight(sel.getRangeAt(0));
      try { sel.removeAllRanges(); } catch (x) {}
      return rec;
    },
    setPenMode: on => { penMode = !!on; updatePillUi(lastPenClient?.x, lastPenClient?.y); },
    isPenMode: () => penMode,
    list: () => [...load()],
    remove: removeById,
    clearAll,
    exportJson,
    importJson
  };
})(window);
