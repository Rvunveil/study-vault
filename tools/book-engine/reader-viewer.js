/* Study Vault image viewer: tap a figure to open it, pinch / double-tap / wheel to zoom, drag to pan.
   It is an overlay, so the book spread or scroll position underneath never moves. */
(function (global) {
  'use strict';
  if (global.StudyVaultViewer) return;

  const MAX_ZOOM = 6;
  let root = null, stage = null, media = null, caption = null, lastFocus = null;
  let base = { w: 0, h: 0 }, view = { k: 1, x: 0, y: 0 };
  const pointers = new Map();
  let gesture = null, lastTap = { t: 0, x: 0, y: 0 };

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
      '<div class="svv-tools"><button type="button" class="svv-btn" data-svv="fit">Fit</button>' +
      '<button type="button" class="svv-btn" data-svv="close" aria-label="Close image">✕</button></div>' +
      '<div class="svv-cap"></div>';
    document.body.appendChild(root);
    stage = root.querySelector('.svv-stage');
    caption = root.querySelector('.svv-cap');
    root.querySelector('[data-svv=fit]').addEventListener('click', () => set(1, 0, 0, true));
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
      else if (e.key === '+' || e.key === '=') zoomAt(view.k * 1.4);
      else if (e.key === '-') zoomAt(view.k / 1.4);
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
    k = Math.min(MAX_ZOOM, Math.max(1, k));
    const mx = Math.max(0, (base.w * k - stage.clientWidth) / 2), my = Math.max(0, (base.h * k - stage.clientHeight) / 2);
    view = { k, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
    media.style.transition = smooth ? 'transform .22s cubic-bezier(.2,.7,.2,1)' : 'none';
    media.style.transform = `translate(-50%,-50%) translate(${view.x}px,${view.y}px) scale(${view.k})`;
    root.classList.toggle('svv-zoomed', view.k > 1.01);
  }

  function zoomAt(k, cx, cy, smooth) {
    const r = stage.getBoundingClientRect();
    const px = (cx === undefined ? r.left + r.width / 2 : cx) - r.left - r.width / 2;
    const py = (cy === undefined ? r.top + r.height / 2 : cy) - r.top - r.height / 2;
    k = Math.min(MAX_ZOOM, Math.max(1, k));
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

  // Which element, if any, a tap should open.
  function zoomable(target) {
    if (!target || !target.closest) return null;
    const img = target.closest('img');
    if (img) {
      if (img.closest('.svv, .sv-forest-backdrop, .journal-cover, a[href]:not([href^="#"])')) return null;
      return (img.naturalWidth || img.width) >= 90 ? img : null;
    }
    const svg = target.closest('svg');
    if (svg && !svg.closest('.katex, button, .svv, .sv-forest-backdrop')) {
      let top = svg;
      while (top.parentElement?.closest('svg')) top = top.parentElement.closest('svg');
      if (top.closest('.editorial-diagram, .diagram-card, figure, .svg-scroll')) return top;
    }
    return null;
  }

  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button > 0) return;
    const el = zoomable(e.target);
    if (!el) return;
    if (global.getSelection && String(global.getSelection()).trim()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const fig = el.closest('figure, .editorial-diagram, .ai-visual-card');
    const cap = fig?.querySelector('figcaption:not([hidden]):not(.ai-v-drawer), .ai-visual-title, .editorial-diagram-title, .diagram-title');
    open(el, cap?.textContent.trim().slice(0, 220));
  }, true);

  global.StudyVaultViewer = { open, close, isOpen: () => !!root && !root.hidden, zoomable, state: () => ({ ...view }) };
})(window);
