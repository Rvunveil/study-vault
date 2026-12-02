/* Study Vault Image Viewer + Persistent Per-Image Sizing + Shared Origin Storage (IndexedDB + localStorage)
   - Short tap on an image/diagram opens the full-screen viewer (pinch, double-tap, +/-/100%/Fit, pan).
   - Long-press (~460ms) opens a compact contextual menu: View / Zoom, Adjust Image Size (50-150% + align),
     Reset Size, Cancel. Individual sizes persist across refreshes and GitHub Pages deploys via stable image IDs
     and versioned origin storage (never auto-synced across separate browsers/devices unless exported/imported). */
(function (global) {
  'use strict';

  // ==================== SHARED ORIGIN PERSISTENCE (IndexedDB + localStorage mirror) ====================
  if (!global.StudyVaultStore) {
    global.StudyVaultStore = (function () {
      const DB_NAME = 'studyvault_storage_v1';
      const STORES = ['imagePrefs', 'highlights'];
      let dbPromise = null;

      function openDb() {
        if (dbPromise) return dbPromise;
        if (!global.indexedDB) return (dbPromise = Promise.resolve(null));
        dbPromise = new Promise(resolve => {
          try {
            const req = global.indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
              const db = req.result;
              STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' }); });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
          } catch (e) { resolve(null); }
        });
        return dbPromise;
      }

      async function idbGet(storeName, id) {
        const db = await openDb();
        if (!db) return null;
        return new Promise(resolve => {
          try {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).get(id);
            req.onsuccess = () => resolve(req.result ? req.result.data : null);
            req.onerror = () => resolve(null);
          } catch (e) { resolve(null); }
        });
      }

      async function idbSet(storeName, id, data) {
        const db = await openDb();
        if (!db) return;
        try {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put({ id, data, updatedAt: Date.now() });
        } catch (e) {}
      }

      function lsGet(key, fallback) {
        try {
          const raw = localStorage.getItem(key);
          return raw ? JSON.parse(raw) : fallback;
        } catch (e) { return fallback; }
      }

      function lsSet(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
      }

      return { idbGet, idbSet, lsGet, lsSet };
    })();
  }

  if (global.StudyVaultViewer) return;

  const Store = global.StudyVaultStore;
  const MAX_ZOOM = 6;
  const MIN_VIEW_ZOOM = 0.5;
  let root = null, stage = null, media = null, caption = null, zoomLabel = null, lastFocus = null;
  let ctxEl = null, lpState = null, swallowUntil = 0;
  let base = { w: 0, h: 0 }, view = { k: 1, x: 0, y: 0 };
  const pointers = new Map();
  let gesture = null, lastTap = { t: 0, x: 0, y: 0 };

  function subjectId() {
    return document.documentElement.getAttribute('data-sv-subject')
      || document.body?.getAttribute('data-vault-subject')
      || global.StudyVaultAdapter?.subjectId
      || 'generic';
  }
  const lsImgKey = () => 'studyvault:imgprefs:v1:' + subjectId();
  let memImgPrefs = null;
  let hydratedSubject = '';

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function stableImageId(el) {
    if (!el || !el.closest) return '';
    if (el.dataset.svImgId) return el.dataset.svImgId;
    const ownOid = el.dataset.oid || el.id;
    if (ownOid && !/^bk_/.test(ownOid)) return (el.dataset.svImgId = 'el_' + ownOid);
    const fig = el.closest('figure, .editorial-diagram, .ai-visual-card, .diagram-card');
    const figId = fig && (fig.dataset.oid || fig.id);
    if (figId && !/^bk_/.test(figId)) {
      const sameSrcTag = fig.querySelectorAll(el.tagName.toLowerCase());
      const idx = sameSrcTag.length > 1 ? ':' + Array.from(sameSrcTag).indexOf(el) : '';
      return (el.dataset.svImgId = 'fig_' + figId + idx);
    }
    if (el.tagName.toLowerCase() === 'img') {
      const src = el.getAttribute('src') || el.src || '';
      const sig = src.length <= 260 ? src : (src.slice(0, 120) + '|' + src.length + '|' + src.slice(-120));
      return (el.dataset.svImgId = 'img_' + hashStr(sig));
    }
    const vb = el.getAttribute('viewBox') || '';
    const txt = (el.textContent || '').trim().slice(0, 140);
    const html = (el.outerHTML || '').slice(0, 260);
    return (el.dataset.svImgId = 'svg_' + hashStr(vb + '|' + txt + '|' + html));
  }

  function loadImgPrefs() {
    const sid = subjectId();
    if (!memImgPrefs || hydratedSubject !== sid) {
      hydratedSubject = sid;
      memImgPrefs = Store.lsGet(lsImgKey(), {}) || {};
      Store.idbGet('imagePrefs', sid).then(idbData => {
        if (idbData && typeof idbData === 'object') {
          let changed = false;
          for (const [k, v] of Object.entries(idbData)) {
            if (!memImgPrefs[k] || (v.updatedAt || 0) > (memImgPrefs[k].updatedAt || 0)) {
              memImgPrefs[k] = v;
              changed = true;
            }
          }
          if (changed) {
            Store.lsSet(lsImgKey(), memImgPrefs);
            applyScrollImagePrefs();
            global.StudyVaultBook?.schedule?.(40);
          }
        }
      });
    }
    return memImgPrefs;
  }

  function saveImgPrefs() {
    const sid = subjectId();
    Store.lsSet(lsImgKey(), memImgPrefs || {});
    Store.idbSet('imagePrefs', sid, memImgPrefs || {});
  }

  function getImagePref(el) {
    const id = typeof el === 'string' ? el : stableImageId(el);
    if (!id) return null;
    const all = loadImgPrefs();
    return all[id] ? { ...all[id] } : null;
  }

  function setImagePref(el, patch) {
    const id = typeof el === 'string' ? el : stableImageId(el);
    if (!id) return null;
    const all = loadImgPrefs();
    const cur = all[id] || { scalePct: 100, align: 'center' };
    const next = {
      scalePct: Math.min(150, Math.max(50, Math.round(Number(patch.scalePct ?? cur.scalePct) || 100))),
      align: ['left', 'right', 'center'].includes(patch.align) ? patch.align : (cur.align || 'center'),
      updatedAt: Date.now()
    };
    if (next.scalePct === 100 && next.align === 'center') {
      delete all[id];
    } else {
      all[id] = next;
    }
    saveImgPrefs();
    applyScrollImagePrefs();
    global.StudyVaultBook?.schedule?.(35);
    return all[id] || { scalePct: 100, align: 'center' };
  }

  function resetImagePref(el) {
    return setImagePref(el, { scalePct: 100, align: 'center' });
  }

  function exportImagePrefs() {
    return JSON.stringify({ version: 1, subjectId: subjectId(), imagePrefs: loadImgPrefs() }, null, 2);
  }

  function importImagePrefs(jsonText) {
    const parsed = JSON.parse(jsonText);
    const src = parsed && typeof parsed === 'object' ? (parsed.imagePrefs || parsed) : null;
    if (!src || typeof src !== 'object') throw new Error('Invalid image preferences JSON');
    const all = loadImgPrefs();
    for (const [k, v] of Object.entries(src)) {
      if (v && typeof v === 'object' && typeof v.scalePct === 'number') {
        all[k] = {
          scalePct: Math.min(150, Math.max(50, Math.round(v.scalePct))),
          align: ['left', 'right', 'center'].includes(v.align) ? v.align : 'center',
          updatedAt: Date.now()
        };
      }
    }
    saveImgPrefs();
    applyScrollImagePrefs();
    global.StudyVaultBook?.schedule?.(35);
    return Object.keys(all).length;
  }

  function applyPrefStyleToScrollEl(el, pref) {
    if (!el || el.closest('#svReaderRoot, .svv')) return;
    if (!pref || (pref.scalePct === 100 && pref.align === 'center')) {
      if (el.dataset.svCustomSized) {
        el.style.removeProperty('width');
        el.style.removeProperty('max-width');
        el.style.removeProperty('height');
        el.style.removeProperty('margin-left');
        el.style.removeProperty('margin-right');
        el.style.removeProperty('display');
        delete el.dataset.svCustomSized;
      }
      return;
    }
    if (!el.dataset.svBaseW) {
      const r = el.getBoundingClientRect();
      const nw = el.tagName.toLowerCase() === 'img' ? (el.naturalWidth || r.width) : r.width;
      if (r.width > 20) el.dataset.svBaseW = String(Math.round(r.width));
      else if (nw > 20) el.dataset.svBaseW = String(Math.round(nw));
    }
    const baseW = Number(el.dataset.svBaseW) || 480;
    const pct = pref.scalePct || 100;
    const targetPx = Math.round((baseW * pct) / 100);
    el.dataset.svCustomSized = '1';
    el.style.setProperty('display', 'block', 'important');
    el.style.setProperty('width', `min(100%, ${targetPx}px)`, 'important');
    el.style.setProperty('max-width', pct < 100 ? `${pct}%` : '100%', 'important');
    el.style.setProperty('height', 'auto', 'important');
    if (pref.align === 'left') {
      el.style.setProperty('margin-left', '0', 'important');
      el.style.setProperty('margin-right', 'auto', 'important');
    } else if (pref.align === 'right') {
      el.style.setProperty('margin-left', 'auto', 'important');
      el.style.setProperty('margin-right', '0', 'important');
    } else {
      el.style.setProperty('margin-left', 'auto', 'important');
      el.style.setProperty('margin-right', 'auto', 'important');
    }
  }

  function applyScrollImagePrefs() {
    const all = loadImgPrefs();
    document.querySelectorAll('main img, main svg').forEach(el => {
      if (!zoomable(el)) return;
      const id = stableImageId(el);
      applyPrefStyleToScrollEl(el, all[id] || null);
    });
  }

  // ==================== FULL-SCREEN IMAGE VIEWER ====================
  function ensure() {
    if (root) return;
    root = document.createElement('div');
    root.className = 'svv';
    root.id = 'svImageViewer';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Image viewer');
    root.innerHTML = '<div class="svv-stage"></div>' +
      '<div class="svv-tools">' +
      '<button type="button" class="svv-btn" data-svv="out" aria-label="Zoom out">−</button>' +
      '<span class="svv-zoom-pct" id="svvZoomPct">Fit</span>' +
      '<button type="button" class="svv-btn" data-svv="in" aria-label="Zoom in">+</button>' +
      '<button type="button" class="svv-btn" data-svv="fit">Fit</button>' +
      '<button type="button" class="svv-btn" data-svv="actual">100%</button>' +
      '<button type="button" class="svv-btn" data-svv="close" aria-label="Close image">✕</button></div>' +
      '<div class="svv-cap"></div>';
    document.body.appendChild(root);
    stage = root.querySelector('.svv-stage');
    caption = root.querySelector('.svv-cap');
    zoomLabel = root.querySelector('#svvZoomPct');
    root.querySelector('[data-svv=fit]').addEventListener('click', () => set(1, 0, 0, true));
    root.querySelector('[data-svv=actual]').addEventListener('click', () => {
      if (!media || !base.w) return;
      const nw = Number(media.dataset.nw) || base.w;
      const actualK = Math.min(MAX_ZOOM, Math.max(MIN_VIEW_ZOOM, nw / base.w));
      set(actualK, 0, 0, true);
    });
    root.querySelector('[data-svv=in]').addEventListener('click', () => zoomAt(view.k * 1.35, undefined, undefined, true));
    root.querySelector('[data-svv=out]').addEventListener('click', () => zoomAt(view.k / 1.35, undefined, undefined, true));
    root.querySelector('[data-svv=close]').addEventListener('click', close);
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', e => {
      e.preventDefault();
      zoomAt(view.k * Math.exp(-e.deltaY * 0.0018), e.clientX, e.clientY);
    }, { passive: false });
    document.addEventListener('keydown', e => {
      if (root.hidden) return;
      if (e.key === 'Escape') close();
      else if (e.key === '+' || e.key === '=') zoomAt(view.k * 1.35, undefined, undefined, true);
      else if (e.key === '-') zoomAt(view.k / 1.35, undefined, undefined, true);
      else if (e.key === '0') set(1, 0, 0, true);
      else if (e.key.startsWith('Arrow')) set(view.k, view.x + (e.key === 'ArrowLeft' ? 80 : e.key === 'ArrowRight' ? -80 : 0), view.y + (e.key === 'ArrowUp' ? 80 : e.key === 'ArrowDown' ? -80 : 0), true);
      else if (e.key !== 'Tab' && e.key !== 'Enter' && e.key !== ' ') return;
      else return e.stopImmediatePropagation();
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    global.addEventListener('resize', () => { if (!root.hidden) { fit(); set(1, 0, 0); } });
    global.addEventListener('popstate', () => { if (!root.hidden) hide(); });
  }

  function fit() {
    const W = stage.clientWidth - 16, H = stage.clientHeight - 16;
    const nw = Number(media.dataset.nw), nh = Number(media.dataset.nh);
    const k = Math.min(W / nw, H / nh, media.tagName === 'IMG' ? 4 : 8);
    base = { w: nw * k, h: nh * k };
    media.style.width = base.w + 'px';
    media.style.height = base.h + 'px';
  }

  function set(k, x, y, smooth) {
    k = Math.min(MAX_ZOOM, Math.max(MIN_VIEW_ZOOM, k));
    const mx = Math.max(0, (base.w * k - stage.clientWidth) / 2), my = Math.max(0, (base.h * k - stage.clientHeight) / 2);
    view = { k, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
    media.style.transition = smooth ? 'transform .22s cubic-bezier(.2,.7,.2,1)' : 'none';
    media.style.transform = `translate(-50%,-50%) translate(${view.x}px,${view.y}px) scale(${view.k})`;
    root.classList.toggle('svv-zoomed', view.k > 1.01);
    if (zoomLabel) {
      zoomLabel.textContent = Math.abs(view.k - 1) < 0.02 ? 'Fit' : `${Math.round(view.k * 100)}%`;
    }
  }

  function zoomAt(k, cx, cy, smooth) {
    const r = stage.getBoundingClientRect();
    const px = (cx === undefined ? r.left + r.width / 2 : cx) - r.left - r.width / 2;
    const py = (cy === undefined ? r.top + r.height / 2 : cy) - r.top - r.height / 2;
    k = Math.min(MAX_ZOOM, Math.max(MIN_VIEW_ZOOM, k));
    const f = k / view.k;
    set(k, px - (px - view.x) * f, py - (py - view.y) * f, smooth);
  }

  const mid = () => { const [a, b] = [...pointers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };

  function down(e) {
    e.preventDefault();
    try { stage.setPointerCapture(e.pointerId); } catch (x) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) gesture = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, moved: false, onMedia: e.target !== stage, t: performance.now() };
    else if (pointers.size === 2) { const m = mid(); gesture = { pinch: true, d: m.d, k: view.k, x: m.x, y: m.y, moved: true }; }
  }

  function move(e) {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture.pinch && pointers.size >= 2) {
      const m = mid();
      zoomAt(gesture.k * (m.d / Math.max(1, gesture.d)), m.x, m.y);
      set(view.k, view.x + m.x - gesture.x, view.y + m.y - gesture.y);
      gesture.x = m.x; gesture.y = m.y;
    } else if (!gesture.pinch) {
      const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
      if (Math.hypot(dx, dy) > 7) gesture.moved = true;
      if (gesture.moved) set(view.k, gesture.ox + dx, gesture.oy + dy);
    }
  }

  function up(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) { if (pointers.size === 1) { const p = [...pointers.values()][0]; gesture = { x: p.x, y: p.y, ox: view.x, oy: view.y, moved: true }; } return; }
    const g = gesture; gesture = null;
    if (!g || g.pinch || g.moved || e.type === 'pointercancel') return;
    const now = performance.now();
    if (now - lastTap.t < 330 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      lastTap.t = 0;
      if (view.k > 1.01) set(1, 0, 0, true); else zoomAt(2.6, e.clientX, e.clientY, true);
    } else {
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      if (!g.onMedia && view.k <= 1.01) close();
    }
  }

  function open(source, text) {
    closeMenu();
    ensure();
    lastFocus = document.activeElement;
    stage.textContent = '';
    pointers.clear(); gesture = null; lastTap.t = 0;
    if (source.tagName.toLowerCase() === 'img') {
      media = document.createElement('img');
      media.src = source.currentSrc || source.src;
      media.alt = source.alt || '';
      media.draggable = false;
      media.dataset.nw = source.naturalWidth || source.getAttribute('width') || 800;
      media.dataset.nh = source.naturalHeight || source.getAttribute('height') || 600;
    } else {
      const svg = source.cloneNode(true);
      const vb = (source.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      const r = source.getBoundingClientRect();
      const nw = vb[2] || r.width || 800, nh = vb[3] || r.height || 400;
      if (!vb[2]) svg.setAttribute('viewBox', `0 0 ${nw} ${nh}`);
      svg.removeAttribute('width'); svg.removeAttribute('height'); svg.removeAttribute('style');
      media = document.createElement('div');
      media.appendChild(svg);
      media.dataset.nw = nw; media.dataset.nh = nh;
    }
    media.classList.add('svv-media');
    stage.appendChild(media);
    caption.textContent = text || source.getAttribute('alt') || source.getAttribute('aria-label') || '';
    caption.hidden = !caption.textContent;
    root.hidden = false;
    fit();
    set(1, 0, 0);
    try { history.pushState({ svViewer: true }, ''); } catch (e) {}
    root.querySelector('[data-svv=close]').focus({ preventScroll: true });
  }

  function hide() {
    root.hidden = true;
    stage.textContent = '';
    media = null;
    try { lastFocus?.focus?.({ preventScroll: true }); } catch (e) {}
  }

  function close() {
    if (!root || root.hidden) return;
    hide();
    if (history.state && history.state.svViewer) history.back();
  }

  // ==================== LONG-PRESS CONTEXTUAL MENU & RESIZER ====================
  function closeMenu() {
    if (ctxEl) { ctxEl.remove(); ctxEl = null; }
  }

  function captionFor(el) {
    const fig = el.closest('figure, .editorial-diagram, .ai-visual-card');
    const cap = fig?.querySelector('figcaption:not([hidden]):not(.ai-v-drawer), .ai-visual-title, .editorial-diagram-title, .diagram-title');
    return cap?.textContent.trim().slice(0, 220) || '';
  }

  function openMenu(el, anchorX, anchorY, initialMode) {
    closeMenu();
    const imgId = stableImageId(el);
    const cur = getImagePref(imgId) || { scalePct: 100, align: 'center' };
    const pop = document.createElement('div');
    pop.className = 'svv-ctx';
    pop.id = 'svImageMenu';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Image options');

    function renderActions() {
      const sizeBadge = cur.scalePct !== 100 ? ` · ${cur.scalePct}%` : '';
      pop.innerHTML = `
        <div class="svv-ctx-head">Image Options${sizeBadge}</div>
        <button type="button" class="svv-ctx-btn svv-ctx-primary" data-act="view">View / Zoom Image</button>
        <button type="button" class="svv-ctx-btn" data-act="resize">Adjust Image Size</button>
        <button type="button" class="svv-ctx-btn" data-act="reset">Reset Image Size</button>
        <button type="button" class="svv-ctx-btn svv-ctx-cancel" data-act="cancel">Cancel</button>
      `;
      pop.querySelector('[data-act=view]').addEventListener('click', () => { closeMenu(); open(el, captionFor(el)); });
      pop.querySelector('[data-act=resize]').addEventListener('click', () => renderResizer());
      pop.querySelector('[data-act=reset]').addEventListener('click', () => { resetImagePref(imgId); closeMenu(); });
      pop.querySelector('[data-act=cancel]').addEventListener('click', closeMenu);
    }

    function renderResizer() {
      let state = getImagePref(imgId) || { scalePct: 100, align: 'center' };
      pop.innerHTML = `
        <div class="svv-ctx-head">Adjust Image Size (<span id="svvSizePct">${state.scalePct}%</span>)</div>
        <div class="svv-ctx-presets">
          ${[50, 75, 100, 125, 150].map(p => `<button type="button" class="svv-ctx-chip ${state.scalePct === p ? 'active' : ''}" data-pct="${p}">${p}%</button>`).join('')}
        </div>
        <input type="range" class="svv-ctx-slider" min="50" max="150" step="5" value="${state.scalePct}" aria-label="Custom image size percentage">
        <div class="svv-ctx-align">
          <button type="button" class="svv-ctx-chip ${state.align === 'left' ? 'active' : ''}" data-align="left">Left</button>
          <button type="button" class="svv-ctx-chip ${state.align === 'center' ? 'active' : ''}" data-align="center">Center</button>
          <button type="button" class="svv-ctx-chip ${state.align === 'right' ? 'active' : ''}" data-align="right">Right</button>
        </div>
        <div class="svv-ctx-foot">
          <button type="button" class="svv-ctx-chip" data-act="backup">Export/Import</button>
          <button type="button" class="svv-ctx-chip" data-act="reset">Reset</button>
          <button type="button" class="svv-ctx-chip active" data-act="done">Done</button>
        </div>
        <div class="svv-ctx-note">Saved in this browser for this subject (origin-local; survives page updates).</div>
      `;
      const lbl = pop.querySelector('#svvSizePct');
      const slider = pop.querySelector('.svv-ctx-slider');
      const apply = (patch) => {
        state = setImagePref(imgId, patch);
        lbl.textContent = state.scalePct + '%';
        slider.value = state.scalePct;
        pop.querySelectorAll('[data-pct]').forEach(b => b.classList.toggle('active', Number(b.dataset.pct) === state.scalePct));
        pop.querySelectorAll('[data-align]').forEach(b => b.classList.toggle('active', b.dataset.align === state.align));
      };
      pop.querySelectorAll('[data-pct]').forEach(b => b.addEventListener('click', () => apply({ scalePct: Number(b.dataset.pct) })));
      slider.addEventListener('input', () => apply({ scalePct: Number(slider.value) }));
      pop.querySelectorAll('[data-align]').forEach(b => b.addEventListener('click', () => apply({ align: b.dataset.align })));
      pop.querySelector('[data-act=reset]').addEventListener('click', () => apply({ scalePct: 100, align: 'center' }));
      pop.querySelector('[data-act=done]').addEventListener('click', closeMenu);
      pop.querySelector('[data-act=backup]').addEventListener('click', () => {
        const box = pop.querySelector('.svv-ctx-backup') || document.createElement('div');
        box.className = 'svv-ctx-backup';
        box.innerHTML = `<textarea rows="3" spellcheck="false" aria-label="Image preferences JSON">${exportImagePrefs()}</textarea>
          <div style="display:flex;gap:6px;margin-top:4px;"><button type="button" class="svv-ctx-chip" data-imp>Import JSON</button><button type="button" class="svv-ctx-chip" data-cpy>Copy</button></div>`;
        if (!box.parentElement) pop.appendChild(box);
        box.querySelector('[data-cpy]').addEventListener('click', () => {
          const ta = box.querySelector('textarea'); ta.select();
          try { navigator.clipboard?.writeText(ta.value); } catch (e) {}
        });
        box.querySelector('[data-imp]').addEventListener('click', () => {
          try { importImagePrefs(box.querySelector('textarea').value); state = getImagePref(imgId) || { scalePct: 100, align: 'center' }; renderResizer(); }
          catch (e) { box.querySelector('textarea').style.borderColor = '#e25555'; }
        });
      });
    }

    if (initialMode === 'resize') renderResizer(); else renderActions();
    document.body.appendChild(pop);
    ctxEl = pop;
    const r = pop.getBoundingClientRect();
    const x = Math.min(global.innerWidth - r.width - 10, Math.max(10, anchorX - r.width / 2));
    const y = anchorY + 14 + r.height > global.innerHeight - 10
      ? Math.max(10, anchorY - r.height - 14)
      : Math.max(10, anchorY + 12);
    pop.style.left = Math.round(x) + 'px';
    pop.style.top = Math.round(y) + 'px';
  }

  // Which element, if any, a tap or long-press should target.
  function zoomable(target) {
    if (!target || !target.closest) return null;
    if (target.closest('.sv-info, .v-btn, .ai-v-btn, button, a, input, select, textarea')) return null;
    const img = target.closest('img');
    if (img) {
      if (img.closest('.svv, .svv-ctx, .sv-forest-backdrop, .journal-cover, a[href]:not([href^="#"])')) return null;
      return (img.naturalWidth || img.width || img.getBoundingClientRect().width) >= 72 ? img : null;
    }
    const svg = target.closest('svg');
    if (svg && !svg.closest('.katex, button, .svv, .svv-ctx, .sv-forest-backdrop')) {
      let top = svg;
      while (top.parentElement?.closest('svg')) top = top.parentElement.closest('svg');
      if (top.closest('.editorial-diagram, .diagram-card, figure, .ai-visual-card, .svg-scroll')) return top;
    }
    return null;
  }

  function clearLp() {
    if (lpState) { clearTimeout(lpState.tid); lpState = null; }
  }

  const activePointers = new Set();
  document.addEventListener('pointerdown', e => {
    if (ctxEl && !e.target.closest?.('.svv-ctx')) closeMenu();
    activePointers.add(e.pointerId);
    if (activePointers.size > 1 || isOpen()) { clearLp(); return; }
    if (e.button > 0) return;
    const el = zoomable(e.target);
    if (!el) return;
    const x = e.clientX, y = e.clientY, pid = e.pointerId;
    clearLp();
    lpState = {
      id: pid, x, y, el,
      tid: setTimeout(() => {
        if (!lpState || lpState.id !== pid) return;
        lpState = null;
        swallowUntil = performance.now() + 500;
        openMenu(el, x, y);
      }, 450)
    };
  }, true);

  document.addEventListener('pointermove', e => {
    if (!lpState || e.pointerId !== lpState.id) return;
    if (Math.hypot(e.clientX - lpState.x, e.clientY - lpState.y) > 10) clearLp();
  }, true);

  const endLp = e => { activePointers.delete(e.pointerId); if (lpState && e.pointerId === lpState.id) clearLp(); };
  document.addEventListener('pointerup', endLp, true);
  document.addEventListener('pointercancel', endLp, true);
  document.addEventListener('contextmenu', e => {
    if (isOpen() || ctxEl || lpState || zoomable(e.target)) e.preventDefault();
  }, true);

  document.addEventListener('click', e => {
    if (performance.now() < swallowUntil) {
      if (zoomable(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if (e.defaultPrevented || e.button > 0) return;
    if (e.target.closest?.('.svv-ctx')) return;
    const el = zoomable(e.target);
    if (!el) return;
    if (global.getSelection && String(global.getSelection()).trim()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    open(el, captionFor(el));
  }, true);

  const isOpen = () => !!root && !root.hidden;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(applyScrollImagePrefs, 60), { once: true });
  } else {
    setTimeout(applyScrollImagePrefs, 60);
  }

  global.StudyVaultViewer = {
    open, close, isOpen, zoomable, state: () => ({ ...view }),
    stableImageId, getImagePref, setImagePref, resetImagePref,
    exportImagePrefs, importImagePrefs, applyScrollImagePrefs,
    openMenu, closeMenu, isMenuOpen: () => !!ctxEl
  };
})(window);
