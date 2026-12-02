(function () {
  'use strict';

  const DATA = window.JOURNAL_LEARNING_DATA || {};
  const STORAGE_KEY = 'om_executive_journal_v1';

  const defaultState = {
    prefs: { theme: 'day', fontSize: 18, lineHeight: 1.72, focusMode: false },
    reading: { scrollY: 0, anchorId: null, chapterId: 'ch1', sectionTitle: 'Cover' },
    fsrs: {},       // cardId -> { s, d, reps, lapses, due, lastRating }
    formulaFSRS: {}, // formulaId -> { s, d, reps, lapses, due, lastRating }
    quizStats: {},  // qId -> { correct: bool, chapter: number, topic: string }
    formulaMastery: {} // fId -> { attempts, correct }
  };

  let state = loadState();
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);
      return {
        prefs: { ...defaultState.prefs, ...(parsed.prefs || {}) },
        reading: { ...defaultState.reading, ...(parsed.reading || {}) },
        fsrs: parsed.fsrs || {},
        formulaFSRS: parsed.formulaFSRS || {},
        quizStats: parsed.quizStats || {},
        formulaMastery: parsed.formulaMastery || {}
      };
    } catch (e) {
      return structuredClone(defaultState);
    }
  }
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // Apply Reading Preferences
  function applyPrefs() {
    const { theme, fontSize, lineHeight, focusMode } = state.prefs;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.setProperty('--body-size', fontSize + 'px');
    document.documentElement.style.setProperty('--body-lh', String(lineHeight));
    document.body.classList.toggle('focus-mode', !!focusMode);
    const fsVal = document.getElementById('pref-fontsize-val');
    const lhVal = document.getElementById('pref-lh-val');
    if (fsVal) fsVal.textContent = fontSize + 'px';
    if (lhVal) lhVal.textContent = String(lineHeight);
    const themeBtn = document.getElementById('btn-theme-toggle');
    if (themeBtn) themeBtn.textContent = theme === 'evening' ? 'Day Theme' : 'Evening';
    const focusBtn = document.getElementById('btn-focus-toggle');
    if (focusBtn) focusBtn.textContent = focusMode ? 'Exit Focus' : 'Focus Mode';
  }
  applyPrefs();

  // Render KaTeX helper
  function renderMathIn(el) {
    if (!el || typeof window.renderMathInElement !== 'function') return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true }
        ],
        throwOnError: false,
        strict: false
      });
    } catch (e) {}
  }

  // Initial KaTeX pass
  window.addEventListener('DOMContentLoaded', () => {
    renderMathIn(document.body);
    initNavigation();
    initSearch();
    initInlineControls();
    initMemoryLab();
    initBackToTop();
    updateResumeButton();
  });

  // 1. Navigation, Breadcrumbs, Progress & Position Saving
  function initNavigation() {
    const tocSidebar = document.getElementById('toc-sidebar');
    const tocBtn = document.getElementById('btn-toc-toggle');
    if (tocBtn && tocSidebar) {
      tocBtn.addEventListener('click', () => {
        tocSidebar.classList.toggle('drawer-open');
      });
    }
    document.querySelectorAll('.toc-ch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const grp = btn.closest('.toc-ch-group');
        const wasOpen = grp.classList.contains('open');
        document.querySelectorAll('.toc-ch-group').forEach(g => g.classList.remove('open'));
        if (!wasOpen) grp.classList.add('open');
        const targetId = btn.dataset.target;
        const target = document.getElementById(targetId);
        if (target) {
          target.scrollIntoView({ behavior: 'auto', block: 'start' });
          if (window.innerWidth <= 1080 && tocSidebar) tocSidebar.classList.remove('drawer-open');
        }
      });
    });
    document.querySelectorAll('.toc-sec-list a').forEach(a => {
      a.addEventListener('click', () => {
        if (window.innerWidth <= 1080 && tocSidebar) tocSidebar.classList.remove('drawer-open');
      });
    });

    // Settings popover
    const settingsBtn = document.getElementById('btn-settings-toggle');
    const settingsPop = document.getElementById('settings-popover');
    if (settingsBtn && settingsPop) {
      settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        settingsPop.hidden = !settingsPop.hidden;
      });
      document.addEventListener('click', (e) => {
        if (!settingsPop.hidden && !settingsPop.contains(e.target) && e.target !== settingsBtn) {
          settingsPop.hidden = true;
        }
      });
    }

    document.getElementById('btn-font-dec')?.addEventListener('click', () => {
      state.prefs.fontSize = Math.max(15, state.prefs.fontSize - 1);
      applyPrefs(); saveState();
    });
    document.getElementById('btn-font-inc')?.addEventListener('click', () => {
      state.prefs.fontSize = Math.min(23, state.prefs.fontSize + 1);
      applyPrefs(); saveState();
    });
    document.getElementById('btn-lh-dec')?.addEventListener('click', () => {
      state.prefs.lineHeight = Math.max(1.45, +(state.prefs.lineHeight - 0.08).toFixed(2));
      applyPrefs(); saveState();
    });
    document.getElementById('btn-lh-inc')?.addEventListener('click', () => {
      state.prefs.lineHeight = Math.min(2.1, +(state.prefs.lineHeight + 0.08).toFixed(2));
      applyPrefs(); saveState();
    });
    document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
      state.prefs.theme = state.prefs.theme === 'evening' ? 'day' : 'evening';
      applyPrefs(); saveState();
    });
    document.getElementById('btn-focus-toggle')?.addEventListener('click', () => {
      state.prefs.focusMode = !state.prefs.focusMode;
      applyPrefs(); saveState();
    });
    document.getElementById('btn-print-pdf')?.addEventListener('click', () => window.print());

    // Scroll Progress + Breadcrumb tracking
    const progressBar = document.getElementById('reading-progress-fill');
    const bcCh = document.getElementById('bc-ch');
    const bcSec = document.getElementById('bc-sec');
    const headings = Array.from(document.querySelectorAll('.chapter-block .part-h1, .chapter-block .part-h2, .chapter-opener'));

    let scrollTimer = null;
    window.addEventListener('scroll', () => {
      const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (window.scrollY / docH) * 100));
      if (progressBar) progressBar.style.width = pct.toFixed(1) + '%';

      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const current = findVisibleAnchor();
        const activeHead = findCurrentHeading(headings);
        if (activeHead) {
          const chEl = activeHead.closest('.chapter-block');
          const chCode = chEl?.dataset.code || 'Journal';
          const secTitle = activeHead.dataset.title || activeHead.textContent.trim();
          if (bcCh) bcCh.textContent = chCode;
          if (bcSec) bcSec.textContent = secTitle;
          state.reading.chapterId = chEl?.id || 'ch1';
          state.reading.sectionTitle = secTitle;
        }
        state.reading.scrollY = Math.round(window.scrollY);
        state.reading.anchorId = current.id;
        saveState();
      }, 150);
    }, { passive: true });
  }

  function findCurrentHeading(headings) {
    let best = null;
    const cutoff = 115;
    for (const h of headings) {
      const r = h.getBoundingClientRect();
      if (r.top <= cutoff) best = h;
      else break;
    }
    return best;
  }

  function updateResumeButton() {
    const btn = document.getElementById('btn-resume-reading');
    if (!btn) return;
    if (state.reading && state.reading.scrollY > 250) {
      btn.hidden = false;
      btn.textContent = `Resume: ${state.reading.sectionTitle || state.reading.chapterId}`;
      btn.addEventListener('click', () => {
        if (state.reading.anchorId && document.getElementById(state.reading.anchorId)) {
          document.getElementById(state.reading.anchorId).scrollIntoView({ behavior: 'auto', block: 'start' });
        } else {
          window.scrollTo({ top: state.reading.scrollY, behavior: 'auto' });
        }
      });
    }
  }

  function initBackToTop() {
    const btt = document.getElementById('btn-back-to-top');
    if (!btt) return;
    window.addEventListener('scroll', () => {
      btt.classList.toggle('visible', window.scrollY > 600);
    }, { passive: true });
    btt.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  // 2. Full-Document Search
  function initSearch() {
    const btn = document.getElementById('btn-search-toggle');
    const panel = document.getElementById('search-panel');
    const input = document.getElementById('search-input');
    const results = document.getElementById('search-results');
    const closeBtn = document.getElementById('btn-search-close');
    if (!btn || !panel || !input || !results) return;

    let searchableNodes = null;
    function ensureIndex() {
      if (searchableNodes) return;
      searchableNodes = Array.from(document.querySelectorAll('.chapter-block [data-searchable]')).map(el => ({
        id: el.id,
        chapter: el.closest('.chapter-block')?.dataset.code || '',
        text: el.textContent.replace(/\s+/g, ' ').trim(),
        lower: el.textContent.replace(/\s+/g, ' ').trim().toLowerCase()
      }));
    }

    function openSearch() {
      ensureIndex();
      panel.hidden = false;
      input.focus();
      runSearch();
    }
    function closeSearch() { panel.hidden = true; }

    btn.addEventListener('click', () => panel.hidden ? openSearch() : closeSearch());
    closeBtn?.addEventListener('click', closeSearch);
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearch();
      } else if (e.key === 'Escape' && !panel.hidden) {
        closeSearch();
      }
    });

    function runSearch() {
      const q = input.value.trim().toLowerCase();
      results.innerHTML = '';
      if (q.length < 2) {
        results.innerHTML = '<div style="font-size:13px;color:var(--muted);padding:6px;">Type at least 2 characters to search across all 6 questions, formulas, and tables.</div>';
        return;
      }
      const hits = [];
      for (const n of searchableNodes) {
        const idx = n.lower.indexOf(q);
        if (idx !== -1) {
          hits.push({ ...n, idx });
          if (hits.length >= 25) break;
        }
      }
      if (!hits.length) {
        results.innerHTML = '<div style="font-size:13.5px;color:var(--muted);padding:8px;">No matches found.</div>';
        return;
      }
      hits.forEach(h => {
        const start = Math.max(0, h.idx - 42);
        const end = Math.min(h.text.length, h.idx + q.length + 78);
        const snippet = (start > 0 ? '…' : '') + escapeHtml(h.text.slice(start, end)) + (end < h.text.length ? '…' : '');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'search-hit';
        b.innerHTML = `<div style="font-size:11.5px;font-weight:700;color:var(--purple);margin-bottom:2px;">${escapeHtml(h.chapter)}</div><div>${snippet}</div>`;
        b.addEventListener('click', () => {
          closeSearch();
          const el = document.getElementById(h.id);
          if (el) {
            el.scrollIntoView({ behavior: 'auto', block: 'center' });
            el.style.outline = '2px solid var(--gold)';
            setTimeout(() => { el.style.outline = ''; }, 2200);
          }
        });
        results.appendChild(b);
      });
    }
    input.addEventListener('input', runSearch);
  }

  // 3. Inline Controls (V button, Memory Hooks, Inline Formula Recall, Inline Section Quizzes)
  function initInlineControls() {
    // V button on AI-added visuals
    document.querySelectorAll('.v-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const card = btn.closest('.ai-visual-card');
        const drawer = card?.querySelector('.ai-v-drawer');
        if (!drawer) return;
        const expanded = btn.getAttribute('aria-expanded') === 'true';
        btn.setAttribute('aria-expanded', String(!expanded));
        drawer.hidden = expanded;
      });
    });

    // Inline Memory Hook & Formula Recall toggles (NO SCROLLING!)
    document.querySelectorAll('.ai-pill-btn[data-toggle-panel]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.togglePanel);
        if (!target) return;
        const expanded = btn.getAttribute('aria-expanded') === 'true';
        btn.setAttribute('aria-expanded', String(!expanded));
        target.hidden = expanded;
        if (!expanded) {
          // Lazy render inline quiz or recall widget if marked
          if (target.dataset.quizId && !target.dataset.rendered) {
            renderSingleQuizInto(target, target.dataset.quizId);
            target.dataset.rendered = '1';
          }
          if (target.dataset.formulaId && !target.dataset.rendered) {
            renderInlineFormulaUnit(target, target.dataset.formulaId);
            target.dataset.rendered = '1';
          }
          renderMathIn(target);
        }
      });
    });

    // Inline "Open in Formula Lab" links
    document.querySelectorAll('[data-open-lab]').forEach(btn => {
      btn.addEventListener('click', () => {
        openMemoryLab(btn.dataset.openLab || 'formulas', {
          chapter: btn.dataset.chapter ? Number(btn.dataset.chapter) : 0,
          formulaId: btn.dataset.formulaId || null
        }, btn);
      });
    });
  }

  function evalDynamicProblem(f) {
    const dg = f.dynGen;
    if (!dg) return null;
    const vals = {};
    let qText = dg.q;
    dg.vars.forEach(([sym, min, max, step]) => {
      const steps = Math.max(0, Math.round((max - min) / step));
      const pick = min + Math.floor(Math.random() * (steps + 1)) * step;
      const cleanPick = Number(pick.toFixed(2));
      vals[sym] = cleanPick;
      qText = qText.replace(new RegExp('\\{' + sym + '\\}', 'g'), String(cleanPick));
    });
    let ans = 0;
    try {
      const fn = new Function(...Object.keys(vals), 'return (' + dg.expr + ');');
      ans = fn(...Object.values(vals));
    } catch (e) {}
    return { qText, vals, ans, unit: dg.unit };
  }

  function buildDynamicPracticeWidget(f) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:10px;padding:12px;border-radius:10px;background:var(--paper);border:1px solid var(--purple-border);';
    let prob = evalDynamicProblem(f);
    function draw() {
      if (!prob) return;
      wrap.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
          <strong style="font-size:12.5px;color:var(--purple-dark);">StudyFlex Dynamic Practice (New Numbers)</strong>
          <button type="button" class="chip-btn" data-new-nums style="min-height:36px;padding:4px 10px;font-size:12px;">↻ New Numbers</button>
        </div>
        <div style="font-size:14px;font-weight:600;margin-bottom:8px;">${escapeHtml(prob.qText)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <input type="text" class="text-input-box" data-dyn-inp placeholder="Answer (${escapeHtml(prob.unit)})" style="width:190px;min-height:44px;">
          <button type="button" class="chip-btn active" data-dyn-chk style="min-height:44px;">Check</button>
        </div>
        <div class="quiz-feedback" data-dyn-fb hidden></div>
      `;
      wrap.querySelector('[data-new-nums]').addEventListener('click', () => { prob = evalDynamicProblem(f); draw(); });
      const fb = wrap.querySelector('[data-dyn-fb]');
      wrap.querySelector('[data-dyn-chk]').addEventListener('click', () => {
        const raw = wrap.querySelector('[data-dyn-inp]').value.trim().replace(/[,\s₹%]/g, '');
        const num = parseFloat(raw);
        const tol = Math.max(0.15, Math.abs(prob.ans) * 0.02);
        const ok = !Number.isNaN(num) && Math.abs(num - prob.ans) <= tol;
        recordFormulaMastery(f.id, ok);
        fb.hidden = false;
        fb.innerHTML = ok
          ? `<strong style="color:var(--ok);">Correct!</strong> Answer = <strong>${prob.ans} ${escapeHtml(prob.unit)}</strong>. You've got the method!`
          : `<strong style="color:var(--err);">Not quite.</strong> Expected <strong>${prob.ans} ${escapeHtml(prob.unit)}</strong>. Hint: ${escapeHtml(f.routeA.split('.')[0])}. Try clicking <em>New Numbers</em> to drill again!`;
      });
    }
    draw();
    return wrap;
  }

  function buildActiveRecallWidget(f) {
    const rq = f.recallQ;
    const wrap = document.createElement('div');
    if (!rq) return wrap;
    wrap.style.cssText = 'margin-top:10px;padding:12px;border-radius:10px;background:var(--paper);border:1.5px solid var(--purple);';
    wrap.innerHTML = `<div style="font-size:12px;font-weight:800;color:var(--purple);text-transform:uppercase;margin-bottom:4px;">Active Recall Check (Attempt Before Viewing Answer)</div><div style="font-weight:700;font-size:14px;margin-bottom:8px;">${escapeHtml(rq.prompt)}</div>`;
    const fb = document.createElement('div');
    fb.className = 'quiz-feedback';
    fb.hidden = true;
    if (rq.type === 'fill') {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;';
      const inp = document.createElement('input');
      inp.className = 'text-input-box'; inp.placeholder = 'Your answer…'; inp.style.cssText = 'width:180px;min-height:44px;';
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'chip-btn active'; btn.textContent = 'Check Recall'; btn.style.minHeight = '44px';
      btn.addEventListener('click', () => {
        const ok = rq.ans.some(a => normalizeAns(inp.value) === normalizeAns(a));
        recordFormulaMastery(f.id, ok);
        fb.hidden = false;
        fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Recalled!</strong> ' : `<strong style="color:var(--err);">Answer: ${escapeHtml(rq.ans[0])}.</strong> `) + escapeHtml(rq.exp);
      });
      row.append(inp, btn);
      wrap.appendChild(row);
    } else if (rq.opts) {
      rq.opts.forEach((opt, idx) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'quiz-opt-btn'; b.textContent = opt;
        b.addEventListener('click', () => {
          const ok = idx === rq.ans;
          recordFormulaMastery(f.id, ok);
          b.classList.add(ok ? 'correct' : 'wrong');
          fb.hidden = false;
          fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Exact recall!</strong> ' : '<strong style="color:var(--err);">Not quite.</strong> ') + escapeHtml(rq.exp);
        });
        wrap.appendChild(b);
      });
    }
    wrap.appendChild(fb);
    return wrap;
  }

  function buildCompleteFormulaUnitEl(f, compact = false) {
    const el = document.createElement('div');
    el.className = 'formula-unit-box';
    const mx = f.matrix || {};
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
        <span class="ai-badge">Q${f.chapter} · ${escapeHtml(f.units.split('(')[0].trim())}</span>
        ${compact ? '' : `<button type="button" class="chip-btn" data-jump-anchor="${escapeHtml(f.anchor)}">Locate in Notes</button>`}
      </div>
      <h4 style="margin:2px 0 8px;font-family:var(--font-display);font-size:1.18rem;color:var(--navy);">${escapeHtml(f.name)}</h4>
      <div class="formula-expr">$$${f.latex}$$</div>
      <div class="pink-memory-hook" style="margin-top:8px;">
        <div class="pink-hook-head"><span class="pink-hook-badge">🧠 MEMORY TRICK · ROUTE B</span></div>
        <div class="pink-hook-text">${escapeHtml(f.routeB || f.hook)}</div>
      </div>
      <p style="font-size:13.8px;margin:6px 0;"><strong>Plain meaning:</strong> ${escapeHtml(f.simple || f.when)}</p>
      <div style="font-size:13px;margin:4px 0 8px;"><strong>Symbols:</strong> ${f.variables.map(v => `<code>${escapeHtml(v.sym)}</code> = ${escapeHtml(v.meaning)} (${escapeHtml(v.unit)})`).join(' · ')}</div>
      <div style="padding:10px 12px;border-radius:8px;background:var(--paper);border-left:4px solid var(--navy);margin-bottom:8px;font-size:13.6px;">
        <strong style="color:var(--navy);">Route A — Understand It:</strong> ${escapeHtml(f.routeA || f.when)}
      </div>
      <div class="unit-matrix">
        <div class="unit-cell"><strong>Understand</strong>${escapeHtml(mx.understand || f.when)}</div>
        <div class="unit-cell"><strong>Remember</strong>${escapeHtml(mx.remember || f.hook)}</div>
        <div class="unit-cell"><strong>Derive</strong>${escapeHtml(mx.derive || 'From definition')}</div>
        <div class="unit-cell"><strong>Practise</strong>${escapeHtml(mx.practise || f.mistake)}</div>
      </div>
      <div style="font-size:13.2px;margin:6px 0;"><strong>When to use:</strong> ${escapeHtml(f.when)}</div>
      <div style="font-size:13.2px;margin:4px 0;"><strong>Worked example:</strong> ${escapeHtml(f.worked || f.numApp?.steps || '')}</div>
      <div style="font-size:12.8px;color:var(--err);margin:4px 0;"><strong>Common mistake:</strong> ${escapeHtml(f.mistake)}</div>
    `;
    const jumpBtn = el.querySelector('[data-jump-anchor]');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        closeMemoryLab();
        const h = findHeadingByText(f.chapter, f.anchor);
        if (h) h.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
    if (f.dynGen) el.appendChild(buildDynamicPracticeWidget(f));
    if (f.recallQ) el.appendChild(buildActiveRecallWidget(f));
    return el;
  }

  function renderInlineFormulaUnit(container, formulaId) {
    const f = (DATA.formulas || []).find(x => x.id === formulaId);
    if (!f) return;
    const body = container.querySelector('.inline-aid-body');
    if (!body) return;
    body.innerHTML = '';
    body.appendChild(buildCompleteFormulaUnitEl(f, true));
  }

  // 4. EXACT READING-POSITION SNAPSHOT & RESTORATION FOR FULL MEMORY LAB OVERLAY
  const positionStack = [];

  function findVisibleAnchor() {
    const els = document.querySelectorAll('#journal-content [id]');
    let best = { id: null, top: 0 };
    const headerBottom = 68;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.bottom > headerBottom && r.top <= window.innerHeight * 0.5) {
        best = { id: el.id, top: r.top };
        if (r.top >= headerBottom - 10) break;
      }
    }
    return best;
  }

  function capturePositionSnapshot(triggerEl) {
    const anchor = findVisibleAnchor();
    return {
      scrollY: window.scrollY,
      anchorId: anchor.id,
      anchorTop: anchor.top,
      hash: window.location.hash,
      activeElement: triggerEl || document.activeElement,
      tab: currentLabTab,
      chapterFilter: currentChapterFilter
    };
  }

  function restorePositionSnapshot(snap) {
    if (!snap) return;
    if (snap.hash !== undefined && window.location.hash !== snap.hash) {
      try { history.replaceState(null, '', snap.hash || window.location.pathname + window.location.search); } catch (e) {}
    }
    window.scrollTo({ top: snap.scrollY, behavior: 'instant' });
    requestAnimationFrame(() => {
      if (snap.anchorId) {
        const el = document.getElementById(snap.anchorId);
        if (el) {
          const drift = el.getBoundingClientRect().top - snap.anchorTop;
          if (Math.abs(drift) > 2) {
            window.scrollTo({ top: window.scrollY + drift, behavior: 'instant' });
          }
        }
      }
      if (snap.activeElement && typeof snap.activeElement.focus === 'function') {
        try { snap.activeElement.focus({ preventScroll: true }); } catch (e) {}
      }
    });
  }

  let currentLabTab = 'formulas';
  let currentChapterFilter = 0; // 0 = All
  let currentFormulaMode = 'browse';

  function openMemoryLab(tab = 'formulas', opts = {}, triggerEl = null) {
    const overlay = document.getElementById('memory-lab-overlay');
    if (!overlay) return;

    if (overlay.hidden) {
      positionStack.length = 0;
      positionStack.push(capturePositionSnapshot(triggerEl));
    } else {
      positionStack.push({
        type: 'lab-substate',
        tab: currentLabTab,
        chapterFilter: currentChapterFilter,
        formulaMode: currentFormulaMode
      });
    }

    if (typeof opts.chapter === 'number') currentChapterFilter = opts.chapter;
    currentLabTab = tab;
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    updateLabReturnBtn();
    renderLabTab(opts);
    const closeBtn = document.getElementById('btn-lab-close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeMemoryLab() {
    const overlay = document.getElementById('memory-lab-overlay');
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.style.overflow = '';
    const baseSnap = positionStack[0];
    positionStack.length = 0;
    restorePositionSnapshot(baseSnap);
  }

  function stepBackMemoryLab() {
    if (positionStack.length > 1) {
      const prev = positionStack.pop();
      if (prev && prev.type === 'lab-substate') {
        currentLabTab = prev.tab;
        currentChapterFilter = prev.chapterFilter;
        currentFormulaMode = prev.formulaMode || 'browse';
        updateLabReturnBtn();
        renderLabTab();
        return;
      }
    }
    closeMemoryLab();
  }

  function updateLabReturnBtn() {
    const backBtn = document.getElementById('btn-lab-back');
    if (backBtn) backBtn.hidden = positionStack.length <= 1;
  }

  function initMemoryLab() {
    const launchBtn = document.getElementById('btn-open-memory-lab');
    const coverLabBtn = document.getElementById('btn-cover-lab');
    const closeBtn = document.getElementById('btn-lab-close');
    const backBtn = document.getElementById('btn-lab-back');
    const overlay = document.getElementById('memory-lab-overlay');

    launchBtn?.addEventListener('click', () => openMemoryLab('formulas', {}, launchBtn));
    coverLabBtn?.addEventListener('click', () => openMemoryLab('formulas', {}, coverLabBtn));
    closeBtn?.addEventListener('click', closeMemoryLab);
    backBtn?.addEventListener('click', stepBackMemoryLab);

    overlay?.addEventListener('click', (e) => {
      if (e.target === overlay) closeMemoryLab();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlay && !overlay.hidden) {
        e.preventDefault();
        closeMemoryLab();
      }
    });

    document.querySelectorAll('.lab-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.tab !== currentLabTab) {
          positionStack.push({ type: 'lab-substate', tab: currentLabTab, chapterFilter: currentChapterFilter, formulaMode: currentFormulaMode });
          currentLabTab = btn.dataset.tab;
          updateLabReturnBtn();
          renderLabTab();
        }
      });
    });
  }

  function renderChapterChips(onChange) {
    const wrap = document.createElement('div');
    wrap.className = 'lab-filter-row';
    const items = [{ num: 0, label: 'All 6 Questions' }, ...(DATA.chapters || []).map(c => ({ num: c.num, label: `${c.code} ${c.title.split(' ')[0]}` }))];
    items.forEach(it => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn' + (currentChapterFilter === it.num ? ' active' : '');
      b.textContent = it.label;
      b.addEventListener('click', () => {
        currentChapterFilter = it.num;
        onChange();
      });
      wrap.appendChild(b);
    });
    return wrap;
  }

  function renderLabTab(opts = {}) {
    document.querySelectorAll('.lab-tab-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === currentLabTab);
    });
    const body = document.getElementById('lab-body');
    if (!body) return;
    body.innerHTML = '';

    if (currentLabTab === 'formulas') renderFormulaLab(body, opts);
    else if (currentLabTab === 'flashcards') renderFlashcardLab(body);
    else if (currentLabTab === 'quizzes') renderQuizLab(body);
    else if (currentLabTab === 'weak') renderWeakTopicsLab(body);
    else if (currentLabTab === 'backup') renderBackupLab(body);

    renderMathIn(body);
  }

  // TAB 1: FORMULA MEMORY LAB (Reference + All 7 Practice Modes)
  function renderFormulaLab(body, opts = {}) {
    body.appendChild(renderChapterChips(() => renderLabTab()));

    const modes = [
      { id: 'browse', label: 'Complete Formula Units' },
      { id: 'depgraph', label: 'Formula Map (Dependencies)' },
      { id: 'fsrs_due', label: 'Spaced Formula Review' },
      { id: 'recall', label: '1. Formula Recall' },
      { id: 'blanks', label: '2. Fill Blanks' },
      { id: 'vars', label: '3. Variable ID' },
      { id: 'choose', label: '4. Choose Formula' },
      { id: 'numerical', label: '5. Dynamic Numericals' },
      { id: 'discriminate', label: '6. Discrimination' },
      { id: 'errors', label: '7. Error Detection' },
    ];
    const modeRow = document.createElement('div');
    modeRow.className = 'lab-filter-row';
    modes.forEach(m => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn' + (currentFormulaMode === m.id ? ' active' : '');
      b.textContent = m.label;
      b.addEventListener('click', () => { currentFormulaMode = m.id; renderLabTab(); });
      modeRow.appendChild(b);
    });
    body.appendChild(modeRow);

    const formulas = (DATA.formulas || []).filter(f => !currentChapterFilter || f.chapter === currentChapterFilter);

    if (currentFormulaMode === 'browse') {
      const grid = document.createElement('div');
      grid.style.cssText = 'display:flex;flex-direction:column;gap:16px;';
      formulas.forEach(f => {
        const card = document.createElement('div');
        card.className = 'formula-card';
        card.appendChild(buildCompleteFormulaUnitEl(f, false));
        grid.appendChild(card);
      });
      body.appendChild(grid);
    } else if (currentFormulaMode === 'depgraph') {
      renderDependencyMap(body);
    } else if (currentFormulaMode === 'fsrs_due') {
      renderFormulaSpacedReview(body, formulas);
    } else if (currentFormulaMode === 'recall') {
      renderFormulaRecallMode(body, formulas);
    } else if (currentFormulaMode === 'blanks') {
      renderFormulaBlanksMode(body, formulas);
    } else if (currentFormulaMode === 'vars') {
      renderVariableIdMode(body, formulas);
    } else if (currentFormulaMode === 'choose') {
      renderChooseFormulaMode(body);
    } else if (currentFormulaMode === 'numerical') {
      renderNumericalAppMode(body, formulas);
    } else if (currentFormulaMode === 'discriminate') {
      renderDiscriminationMode(body);
    } else if (currentFormulaMode === 'errors') {
      renderErrorDetectionMode(body);
    }
  }

  let recallIdx = 0;
  function renderFormulaRecallMode(body, formulas) {
    if (!formulas.length) return;
    const f = formulas[recallIdx % formulas.length];
    const box = document.createElement('div');
    box.className = 'flashcard-stage';
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px;color:var(--purple-dark);">
        <strong>Mode 1 · Formula Recall (${(recallIdx % formulas.length) + 1}/${formulas.length})</strong>
        <span>${escapeHtml(f.units)}</span>
      </div>
      <div class="fc-face">
        <div style="font-weight:700;font-size:1.15rem;color:var(--navy);margin-bottom:6px;">${escapeHtml(f.name)}</div>
        <p style="margin:0 0 8px;"><strong>When to use:</strong> ${escapeHtml(f.when)}</p>
        <p style="margin:0;color:var(--muted);font-size:0.95rem;">Write or state the exact mathematical formula from memory before revealing.</p>
        <div id="recall-reveal" hidden style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px;">
          <div class="formula-expr">$$${f.latex}$$</div>
          <div style="font-size:13.5px;margin-top:8px;"><strong>Hook:</strong> ${escapeHtml(f.hook)}</div>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:14px;">
        <button type="button" class="chip-btn active" id="btn-show-recall">Reveal Formula</button>
        <button type="button" class="chip-btn" id="btn-recall-got">Mastered ✓</button>
        <button type="button" class="chip-btn" id="btn-recall-miss">Need Practice ✗</button>
        <button type="button" class="chip-btn" id="btn-recall-next">Next →</button>
      </div>
    `;
    box.querySelector('#btn-show-recall').addEventListener('click', () => {
      box.querySelector('#recall-reveal').hidden = false;
      renderMathIn(box);
    });
    box.querySelector('#btn-recall-got').addEventListener('click', () => {
      recordFormulaMastery(f.id, true);
      recallIdx++; renderLabTab();
    });
    box.querySelector('#btn-recall-miss').addEventListener('click', () => {
      recordFormulaMastery(f.id, false);
      recallIdx++; renderLabTab();
    });
    box.querySelector('#btn-recall-next').addEventListener('click', () => { recallIdx++; renderLabTab(); });
    body.appendChild(box);
  }

  let blankIdx = 0;
  function renderFormulaBlanksMode(body, formulas) {
    if (!formulas.length) return;
    const f = formulas[blankIdx % formulas.length];
    const box = document.createElement('div');
    box.className = 'flashcard-stage';
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px;color:var(--purple-dark);">
        <strong>Mode 2 · Fill in the Blanks (${(blankIdx % formulas.length) + 1}/${formulas.length})</strong>
      </div>
      <div class="fc-face">
        <div style="font-weight:700;margin-bottom:8px;">${escapeHtml(f.name)}</div>
        <div class="formula-expr">$$${f.blankPrompt}$$</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;">
          ${f.blanks.map((b, i) => `<input class="text-input-box" data-b="${i}" placeholder="Blank ${i + 1}" style="width:170px;">`).join('')}
        </div>
        <div class="quiz-feedback" id="blank-fb" hidden></div>
      </div>
      <div style="display:flex;gap:10px;margin-top:12px;">
        <button type="button" class="chip-btn active" id="btn-chk-blank">Check Answer</button>
        <button type="button" class="chip-btn" id="btn-nxt-blank">Next Formula →</button>
      </div>
    `;
    box.querySelector('#btn-chk-blank').addEventListener('click', () => {
      const inputs = Array.from(box.querySelectorAll('input[data-b]'));
      const ok = inputs.every((inp, idx) => normalizeAns(inp.value) === normalizeAns(f.blanks[idx]));
      recordFormulaMastery(f.id, ok);
      const fb = box.querySelector('#blank-fb');
      fb.hidden = false;
      fb.innerHTML = ok
        ? `<strong style="color:var(--ok);">Correct!</strong> Full formula: $$${f.latex}$$`
        : `<strong style="color:var(--err);">Expected:</strong> ${f.blanks.map(x => `<code>${escapeHtml(x)}</code>`).join(', ')} — $$${f.latex}$$`;
      renderMathIn(fb);
    });
    box.querySelector('#btn-nxt-blank').addEventListener('click', () => { blankIdx++; renderLabTab(); });
    body.appendChild(box);
  }

  let varIdx = 0;
  function renderVariableIdMode(body, formulas) {
    const withVars = formulas.filter(f => f.variables && f.variables.length >= 2);
    if (!withVars.length) return;
    const f = withVars[varIdx % withVars.length];
    const v = f.variables[0];
    const distractors = withVars.flatMap(x => x.variables).filter(x => x.meaning !== v.meaning).slice(0, 3);
    const opts = shuffleCopy([v, ...distractors]);
    const box = document.createElement('div');
    box.className = 'flashcard-stage';
    box.innerHTML = `
      <div style="font-size:13px;color:var(--purple-dark);margin-bottom:8px;"><strong>Mode 3 · Variable Identification (${(varIdx % withVars.length) + 1}/${withVars.length})</strong></div>
      <div class="quiz-card">
        <div style="font-weight:700;margin-bottom:6px;">In ${escapeHtml(f.name)}, what does symbol <code>${escapeHtml(v.sym)}</code> represent?</div>
        <div class="formula-expr" style="margin-bottom:10px;">$$${f.latex}$$</div>
        <div id="var-opts"></div>
        <div class="quiz-feedback" id="var-fb" hidden></div>
      </div>
      <button type="button" class="chip-btn" id="btn-var-next">Next →</button>
    `;
    const optDiv = box.querySelector('#var-opts');
    const fb = box.querySelector('#var-fb');
    opts.forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quiz-opt-btn';
      b.textContent = `${o.meaning} (${o.unit})`;
      b.addEventListener('click', () => {
        const ok = o.meaning === v.meaning;
        recordFormulaMastery(f.id, ok);
        b.classList.add(ok ? 'correct' : 'wrong');
        fb.hidden = false;
        fb.innerHTML = ok ? `<strong>Correct!</strong> <code>${escapeHtml(v.sym)}</code> = ${escapeHtml(v.meaning)} (${escapeHtml(v.unit)}).` : `<strong>Incorrect.</strong> <code>${escapeHtml(v.sym)}</code> = ${escapeHtml(v.meaning)} (${escapeHtml(v.unit)}).`;
      });
      optDiv.appendChild(b);
    });
    box.querySelector('#btn-var-next').addEventListener('click', () => { varIdx++; renderLabTab(); });
    body.appendChild(box);
  }

  function renderChooseFormulaMode(body) {
    const items = (DATA.formulaScenarios || []).filter(s => !currentChapterFilter || s.chapter === currentChapterFilter);
    items.forEach(item => {
      const card = document.createElement('div');
      card.className = 'quiz-card';
      card.innerHTML = `<div style="font-weight:700;margin-bottom:8px;">Mode 4 · Scenario: ${escapeHtml(item.scenario)}</div><div class="opts"></div><div class="quiz-feedback" hidden></div>`;
      const optsWrap = card.querySelector('.opts');
      const fb = card.querySelector('.quiz-feedback');
      item.options.forEach(fid => {
        const f = (DATA.formulas || []).find(x => x.id === fid);
        if (!f) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'quiz-opt-btn';
        b.innerHTML = `<strong>${escapeHtml(f.name)}</strong>: $${f.latex}$`;
        b.addEventListener('click', () => {
          const ok = fid === item.correctId;
          recordFormulaMastery(item.correctId, ok);
          b.classList.add(ok ? 'correct' : 'wrong');
          fb.hidden = false;
          fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Correct!</strong> ' : '<strong style="color:var(--err);">Not quite.</strong> ') + escapeHtml(item.explain);
        });
        optsWrap.appendChild(b);
      });
      body.appendChild(card);
    });
  }

  let selectedDepId = null;
  function renderDependencyMap(body) {
    const chNum = currentChapterFilter || 1;
    const chFormulas = (DATA.formulas || []).filter(f => f.chapter === chNum);
    if (!selectedDepId || !chFormulas.some(f => f.id === selectedDepId)) {
      selectedDepId = chFormulas[0]?.id || null;
    }
    // Topological layers
    const depth = {};
    const byId = Object.fromEntries(chFormulas.map(f => [f.id, f]));
    function getD(id) {
      if (depth[id] !== undefined) return depth[id];
      const f = byId[id];
      if (!f || !f.deps || !f.deps.length) return (depth[id] = 0);
      return (depth[id] = 1 + Math.max(...f.deps.map(d => byId[d] ? getD(d) : 0)));
    }
    chFormulas.forEach(f => getD(f.id));
    const layers = {};
    chFormulas.forEach(f => { (layers[depth[f.id]] = layers[depth[f.id]] || []).push(f); });
    const maxL = Math.max(0, ...Object.keys(layers).map(Number));
    const colW = 210, rowH = 74, padX = 20, padY = 26;
    const maxRows = Math.max(1, ...Object.values(layers).map(a => a.length));
    const svgW = Math.max(660, (maxL + 1) * colW + padX * 2);
    const svgH = Math.max(210, maxRows * rowH + padY * 2);
    const coords = {};
    Object.entries(layers).forEach(([l, arr]) => {
      arr.forEach((f, idx) => {
        coords[f.id] = { x: padX + Number(l) * colW, y: padY + idx * rowH };
      });
    });

    let edgesSvg = '';
    chFormulas.forEach(f => {
      (f.deps || []).forEach(dep => {
        if (!coords[dep] || !coords[f.id]) return;
        const a = coords[dep], b = coords[f.id];
        const isHi = selectedDepId === f.id || selectedDepId === dep;
        edgesSvg += `<line x1="${a.x + 165}" y1="${a.y + 24}" x2="${b.x}" y2="${b.y + 24}" stroke="${isHi ? 'var(--pink-accent)' : 'var(--purple-border)'}" stroke-width="${isHi ? 2.6 : 1.5}" marker-end="url(#depArr)"/>`;
      });
    });

    let nodesSvg = '';
    chFormulas.forEach(f => {
      const c = coords[f.id];
      const isSel = selectedDepId === f.id;
      const shortName = f.name.length > 24 ? f.name.slice(0, 22) + '…' : f.name;
      nodesSvg += `
        <g class="dep-node" data-dep-id="${f.id}" transform="translate(${c.x},${c.y})">
          <rect width="165" height="48" rx="8" fill="${isSel ? 'var(--lavender)' : 'var(--paper)'}" stroke="${isSel ? 'var(--pink-accent)' : 'var(--purple)'}" stroke-width="${isSel ? 2.5 : 1.5}"/>
          <text x="82" y="21" text-anchor="middle" font-family="Inter, sans-serif" font-size="11" font-weight="700" fill="var(--navy)">${escapeHtml(shortName)}</text>
          <text x="82" y="38" text-anchor="middle" font-family="Inter, sans-serif" font-size="9.5" fill="var(--muted)">Layer ${depth[f.id] + 1} · Click to inspect</text>
        </g>`;
    });

    const wrap = document.createElement('div');
    wrap.className = 'dep-graph-wrap';
    wrap.innerHTML = `
      <div style="font-size:13px;font-weight:700;color:var(--purple-dark);margin-bottom:8px;">
        FormulaForge Dependency Graph — Q${chNum} (Learn Layer 1 Foundations First, Follow Arrows!)
      </div>
      <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:${svgW}px;height:auto;display:block;">
        <defs><marker id="depArr" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 Z" fill="var(--purple)"/></marker></defs>
        ${edgesSvg}${nodesSvg}
      </svg>
    `;
    wrap.querySelectorAll('.dep-node').forEach(g => {
      g.addEventListener('click', () => { selectedDepId = g.dataset.depId; renderLabTab(); });
    });
    body.appendChild(wrap);

    const selFormula = byId[selectedDepId];
    if (selFormula) {
      const card = document.createElement('div');
      card.className = 'formula-card';
      card.appendChild(buildCompleteFormulaUnitEl(selFormula, false));
      body.appendChild(card);
    }
  }

  function renderFormulaSpacedReview(body, formulas) {
    const now = Date.now();
    const sorted = formulas.slice().sort((a, b) => (state.formulaFSRS[a.id]?.due || 0) - (state.formulaFSRS[b.id]?.due || 0));
    const dueList = sorted.filter(f => !state.formulaFSRS[f.id] || state.formulaFSRS[f.id].due <= now || state.formulaFSRS[f.id].lastRating <= 2);
    const f = dueList[0] || sorted[0];
    if (!f) return;
    const curState = state.formulaFSRS[f.id];
    const stage = document.createElement('div');
    stage.className = 'flashcard-stage';
    stage.innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:12.5px;">
        <span class="ai-badge">FSRS Formula Review · ${dueList.length} due</span>
        <span style="color:var(--muted);">Reps: ${curState?.reps || 0} · Lapses: ${curState?.lapses || 0}</span>
      </div>
      <div class="fc-face">
        <div style="font-weight:700;font-size:1.1rem;color:var(--navy);">${escapeHtml(f.name)}</div>
        <p style="font-size:13.5px;margin:6px 0;">${escapeHtml(f.simple || f.when)}</p>
        <div id="ff-rev" hidden style="margin-top:10px;border-top:1px dashed var(--purple-border);padding-top:10px;">
          <div class="formula-expr">$$${f.latex}$$</div>
          <div class="pink-memory-hook" style="margin-top:8px;">
            <div class="pink-hook-head"><span class="pink-hook-badge">🧠 MEMORY TRICK</span></div>
            <div class="pink-hook-text">${escapeHtml(f.routeB || f.hook)}</div>
          </div>
          <p style="font-size:13.2px;margin:6px 0 0;"><strong>Route A:</strong> ${escapeHtml(f.routeA || f.when)}</p>
        </div>
      </div>
      <button type="button" class="chip-btn active" id="btn-ff-reveal" style="width:100%;margin-top:12px;">Reveal Formula &amp; Routes</button>
      <div class="fc-rate-row" id="ff-rates" hidden>
        ${[1, 2, 3, 4].map(r => {
          const names = { 1: ['Again', 'again'], 2: ['Hard', 'hard'], 3: ['Good', 'good'], 4: ['Easy', 'easy'] };
          const next = fsrsSchedule(curState, r, now);
          return `<button type="button" class="fc-rate-btn ${names[r][1]}" data-frate="${r}">${names[r][0]}<span class="ivl">${formatInterval(next.s)}</span></button>`;
        }).join('')}
      </div>
    `;
    stage.querySelector('#btn-ff-reveal').addEventListener('click', (e) => {
      stage.querySelector('#ff-rev').hidden = false;
      stage.querySelector('#ff-rates').hidden = false;
      e.target.hidden = true;
      renderMathIn(stage);
    });
    stage.querySelectorAll('[data-frate]').forEach(b => {
      b.addEventListener('click', () => {
        state.formulaFSRS[f.id] = fsrsSchedule(curState, Number(b.dataset.frate), Date.now());
        saveState();
        renderLabTab();
      });
    });
    body.appendChild(stage);
  }

  function renderNumericalAppMode(body, formulas) {
    formulas.filter(f => f.dynGen || f.numApp).forEach(f => {
      const card = document.createElement('div');
      card.className = 'quiz-card';
      card.innerHTML = `<div style="font-size:12px;color:var(--purple);font-weight:700;margin-bottom:4px;">Mode 5 · StudyFlex Dynamic Numerical · ${escapeHtml(f.name)}</div>`;
      if (f.dynGen) card.appendChild(buildDynamicPracticeWidget(f));
      if (f.numApp) {
        const ref = document.createElement('div');
        ref.style.marginTop = '8px';
        ref.innerHTML = `<button type="button" class="chip-btn" style="min-height:40px;font-size:12.5px;">Case Example: ${escapeHtml(f.numApp.ans)}</button><div class="quiz-feedback" hidden>${escapeHtml(f.numApp.q)} → ${escapeHtml(f.numApp.steps)}</div>`;
        ref.querySelector('button').addEventListener('click', () => { const fb = ref.querySelector('.quiz-feedback'); fb.hidden = !fb.hidden; });
        card.appendChild(ref);
      }
      body.appendChild(card);
    });
  }

  function renderDiscriminationMode(body) {
    const items = (DATA.formulaDiscrimination || []).filter(d => !currentChapterFilter || d.chapter === currentChapterFilter);
    items.forEach(d => {
      const card = document.createElement('div');
      card.className = 'quiz-card';
      card.innerHTML = `
        <div style="font-size:12px;color:var(--purple);font-weight:700;">Mode 6 · Formula Discrimination</div>
        <h4 style="margin:4px 0;">${escapeHtml(d.pair)}</h4>
        <p style="margin:4px 0 8px;">${escapeHtml(d.prompt)}</p>
        <button type="button" class="chip-btn active">Reveal Distinction</button>
        <div class="quiz-feedback" hidden>${escapeHtml(d.answer)}</div>
      `;
      card.querySelector('button').addEventListener('click', () => {
        const fb = card.querySelector('.quiz-feedback');
        fb.hidden = !fb.hidden;
      });
      body.appendChild(card);
    });
  }

  function renderErrorDetectionMode(body) {
    const items = (DATA.errorDetection || []).filter(e => !currentChapterFilter || e.chapter === currentChapterFilter);
    items.forEach(e => {
      const card = document.createElement('div');
      card.className = 'quiz-card';
      card.innerHTML = `
        <div style="font-size:12px;color:var(--err);font-weight:700;">Mode 7 · Spot the Exam Mistake</div>
        <p style="margin:6px 0;font-weight:600;background:var(--paper-alt);padding:10px;border-radius:8px;border-left:4px solid var(--err);">${escapeHtml(e.flawed)}</p>
        <button type="button" class="chip-btn active">Reveal Error &amp; Correction</button>
        <div class="quiz-feedback" hidden>
          <div><strong>Flaw:</strong> ${escapeHtml(e.error)}</div>
          <div style="margin-top:4px;"><strong>Correction:</strong> ${escapeHtml(e.correction)}</div>
        </div>
      `;
      card.querySelector('button').addEventListener('click', () => {
        const fb = card.querySelector('.quiz-feedback');
        fb.hidden = !fb.hidden;
      });
      body.appendChild(card);
    });
  }

  function recordFormulaMastery(id, ok) {
    const cur = state.formulaMastery[id] || { attempts: 0, correct: 0 };
    cur.attempts += 1;
    if (ok) cur.correct += 1;
    state.formulaMastery[id] = cur;
    state.formulaFSRS[id] = fsrsSchedule(state.formulaFSRS[id], ok ? 3 : 1, Date.now());
    saveState();
  }

  // TAB 2: OFFLINE FSRS SPACED REPETITION FLASHCARDS
  // Clean FSRS-4.5 scheduler (Ratings: 1=Again, 2=Hard, 3=Good, 4=Easy)
  function fsrsSchedule(cardState, rating, nowMs) {
    const DAY = 86400000;
    const prev = cardState || { s: 0, d: 5.0, reps: 0, lapses: 0, due: nowMs };
    let { s, d, reps, lapses } = prev;

    // Initial stability defaults (days): Again=0.007 (10m), Hard=0.5 (12h), Good=1.0, Easy=4.0
    const initS = { 1: 0.007, 2: 0.5, 3: 1.0, 4: 4.0 };
    if (reps === 0) {
      s = initS[rating];
      d = Math.min(10, Math.max(1, 5.0 - 0.8 * (rating - 3)));
      reps = 1;
      if (rating === 1) lapses += 1;
    } else {
      d = Math.min(10, Math.max(1, d - 0.5 * (rating - 3)));
      if (rating === 1) {
        lapses += 1;
        s = Math.max(0.007, s * 0.25);
      } else {
        const mult = rating === 2 ? 1.2 : rating === 3 ? (2.2 + (10 - d) * 0.12) : (3.1 + (10 - d) * 0.18);
        s = Math.min(365, Math.max(0.5, s * mult));
      }
      reps += 1;
    }
    return { s: +s.toFixed(3), d: +d.toFixed(2), reps, lapses, due: Math.round(nowMs + s * DAY), lastRating: rating };
  }

  function formatInterval(days) {
    if (days < 0.04) return Math.max(1, Math.round(days * 1440)) + 'm';
    if (days < 1) return Math.round(days * 24) + 'h';
    return Math.round(days) + 'd';
  }

  let fcWeakOnly = false;
  let fcShowBack = false;
  let fcCurrentId = null;

  function renderFlashcardLab(body) {
    body.appendChild(renderChapterChips(() => { fcCurrentId = null; fcShowBack = false; renderLabTab(); }));

    const filterRow = document.createElement('div');
    filterRow.className = 'lab-filter-row';
    const weakBtn = document.createElement('button');
    weakBtn.type = 'button';
    weakBtn.className = 'chip-btn' + (fcWeakOnly ? ' active' : '');
    weakBtn.textContent = fcWeakOnly ? 'Showing: Weak / Due Cards Only' : 'Filter: Weak & Again Cards';
    weakBtn.addEventListener('click', () => { fcWeakOnly = !fcWeakOnly; fcCurrentId = null; fcShowBack = false; renderLabTab(); });
    filterRow.appendChild(weakBtn);

    const now = Date.now();
    let pool = (DATA.flashcards || []).filter(c => !currentChapterFilter || c.chapter === currentChapterFilter);
    if (fcWeakOnly) {
      pool = pool.filter(c => {
        const st = state.fsrs[c.id];
        return !st || st.lastRating <= 2 || st.lapses > 0 || st.due <= now;
      });
    }
    const dueCount = pool.filter(c => !state.fsrs[c.id] || state.fsrs[c.id].due <= now).length;
    const statsSpan = document.createElement('span');
    statsSpan.style.fontSize = '13px';
    statsSpan.style.color = 'var(--muted)';
    statsSpan.textContent = `${pool.length} cards in deck · ${dueCount} due now`;
    filterRow.appendChild(statsSpan);
    body.appendChild(filterRow);

    if (!pool.length) {
      body.innerHTML += '<div class="quiz-card">No weak cards match this filter — great work! Switch off the weak filter to review all cards.</div>';
      return;
    }

    // Sort by due earliest first
    pool.sort((a, b) => (state.fsrs[a.id]?.due || 0) - (state.fsrs[b.id]?.due || 0));
    const card = pool.find(c => c.id === fcCurrentId) || pool[0];
    fcCurrentId = card.id;
    const curState = state.fsrs[card.id];

    const stage = document.createElement('div');
    stage.className = 'flashcard-stage';
    stage.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:12.5px;">
        <span class="ai-badge">Q${card.chapter} · ${escapeHtml(card.topic)}</span>
        <span style="color:var(--muted);">FSRS Reps: ${curState?.reps || 0} · Lapses: ${curState?.lapses || 0}</span>
      </div>
      <div class="fc-face">
        <div style="font-weight:700;color:var(--navy);">${escapeHtml(card.q)}</div>
        <div id="fc-answer" ${fcShowBack ? '' : 'hidden'} style="margin-top:14px;padding-top:12px;border-top:1.5px dashed var(--purple-border);color:var(--ink);">
          <strong>Answer:</strong> ${escapeHtml(card.a)}
        </div>
      </div>
      <div style="margin-top:14px;">
        ${!fcShowBack
          ? '<button type="button" class="chip-btn active" id="btn-fc-flip" style="width:100%;">Reveal Answer</button>'
          : `<div class="fc-rate-row">
              ${[1, 2, 3, 4].map(r => {
                const names = { 1: ['Again', 'again'], 2: ['Hard', 'hard'], 3: ['Good', 'good'], 4: ['Easy', 'easy'] };
                const next = fsrsSchedule(curState, r, now);
                return `<button type="button" class="fc-rate-btn ${names[r][1]}" data-rate="${r}">${names[r][0]}<span class="ivl">${formatInterval(next.s)}</span></button>`;
              }).join('')}
            </div>`
        }
      </div>
    `;
    stage.querySelector('#btn-fc-flip')?.addEventListener('click', () => {
      fcShowBack = true; renderLabTab();
    });
    stage.querySelectorAll('.fc-rate-btn').forEach(b => {
      b.addEventListener('click', () => {
        const r = Number(b.dataset.rate);
        state.fsrs[card.id] = fsrsSchedule(curState, r, Date.now());
        saveState();
        fcShowBack = false;
        fcCurrentId = null;
        renderLabTab();
      });
    });
    body.appendChild(stage);
  }

  // TAB 3: CHAPTER & MIXED-SYLLABUS QUIZZES
  let quizMode = 'chapter'; // 'chapter' | 'mixed'
  function renderQuizLab(body) {
    const topRow = document.createElement('div');
    topRow.className = 'lab-filter-row';
    const bCh = document.createElement('button');
    bCh.type = 'button'; bCh.className = 'chip-btn' + (quizMode === 'chapter' ? ' active' : '');
    bCh.textContent = 'Chapter Quizzes';
    bCh.addEventListener('click', () => { quizMode = 'chapter'; renderLabTab(); });
    const bMix = document.createElement('button');
    bMix.type = 'button'; bMix.className = 'chip-btn' + (quizMode === 'mixed' ? ' active' : '');
    bMix.textContent = 'Mixed-Syllabus Exam (Marks Weighted)';
    bMix.addEventListener('click', () => { quizMode = 'mixed'; renderLabTab(); });
    topRow.append(bCh, bMix);
    body.appendChild(topRow);

    if (quizMode === 'chapter') {
      if (!currentChapterFilter) currentChapterFilter = 1;
      body.appendChild(renderChapterChips(() => renderLabTab()));
      const key = 'ch' + (currentChapterFilter || 1);
      const qs = DATA.quizzes?.[key] || [];
      qs.forEach(q => body.appendChild(buildQuizElement(q, currentChapterFilter || 1)));
    } else {
      // Weighted mixed-syllabus set: 3 from Q4.1 (64m), 2 each from 48m chapters, 1 from Q3.2 (32m) = 12 questions
      const weights = { ch1: 2, ch2: 3, ch3: 2, ch4: 1, ch5: 2, ch6: 2 };
      const mixed = [];
      Object.entries(weights).forEach(([chKey, cnt]) => {
        const chNum = Number(chKey.replace('ch', ''));
        (DATA.quizzes?.[chKey] || []).slice(0, cnt).forEach(q => mixed.push({ ...q, _ch: chNum }));
      });
      mixed.forEach(q => body.appendChild(buildQuizElement(q, q._ch)));
    }
  }

  function renderSingleQuizInto(container, qId) {
    const body = container.querySelector('.inline-aid-body');
    if (!body) return;
    let found = null, ch = 1;
    Object.entries(DATA.quizzes || {}).forEach(([k, arr]) => {
      const m = arr.find(x => x.id === qId);
      if (m) { found = m; ch = Number(k.replace('ch', '')); }
    });
    if (!found) return;
    body.innerHTML = '';
    body.appendChild(buildQuizElement(found, ch));
  }

  function buildQuizElement(q, chNum) {
    const wrap = document.createElement('div');
    wrap.className = 'quiz-card';
    wrap.innerHTML = `<div style="font-size:11.5px;font-weight:700;color:var(--purple);margin-bottom:4px;">Q${chNum} · ${escapeHtml(q.type.toUpperCase())}</div><div style="font-weight:700;margin-bottom:10px;">${escapeHtml(q.q)}</div>`;
    const fb = document.createElement('div');
    fb.className = 'quiz-feedback';
    fb.hidden = true;

    const record = (ok) => {
      state.quizStats[q.id] = { correct: ok, chapter: chNum, sec: q.sec || '' };
      saveState();
    };

    if (q.type === 'mcq' || q.type === 'error') {
      q.opts.forEach((opt, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'quiz-opt-btn';
        b.textContent = opt;
        b.addEventListener('click', () => {
          const ok = i === q.ans;
          record(ok);
          b.classList.add(ok ? 'correct' : 'wrong');
          fb.hidden = false;
          fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Correct!</strong> ' : '<strong style="color:var(--err);">Review:</strong> ') + escapeHtml(q.exp);
        });
        wrap.appendChild(b);
      });
    } else if (q.type === 'tf') {
      [['True', true], ['False', false]].forEach(([lbl, val]) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'quiz-opt-btn';
        b.textContent = lbl;
        b.addEventListener('click', () => {
          const ok = val === q.ans;
          record(ok);
          b.classList.add(ok ? 'correct' : 'wrong');
          fb.hidden = false;
          fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Correct!</strong> ' : '<strong style="color:var(--err);">Review:</strong> ') + escapeHtml(q.exp);
        });
        wrap.appendChild(b);
      });
    } else if (q.type === 'fill') {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;';
      const inp = document.createElement('input');
      inp.className = 'text-input-box'; inp.placeholder = 'Enter answer…';
      const chk = document.createElement('button');
      chk.type = 'button'; chk.className = 'chip-btn active'; chk.textContent = 'Check';
      chk.addEventListener('click', () => {
        const ok = q.ans.some(a => normalizeAns(inp.value) === normalizeAns(a));
        record(ok);
        fb.hidden = false;
        fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Correct!</strong> ' : `<strong style="color:var(--err);">Expected: ${escapeHtml(q.ans[0])}.</strong> `) + escapeHtml(q.exp);
      });
      row.append(inp, chk);
      wrap.appendChild(row);
    } else if (q.type === 'order') {
      const shuffled = shuffleCopy(q.items);
      const selected = [];
      const tray = document.createElement('div');
      tray.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px;';
      const chosenDiv = document.createElement('div');
      chosenDiv.style.cssText = 'font-size:13px;color:var(--purple-dark);margin-bottom:8px;min-height:22px;';
      shuffled.forEach(it => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip-btn'; b.textContent = it;
        b.addEventListener('click', () => {
          if (b.disabled) return;
          b.disabled = true; b.classList.add('active');
          selected.push(it);
          chosenDiv.textContent = 'Order: ' + selected.join(' → ');
          if (selected.length === q.items.length) {
            const ok = selected.every((v, idx) => v === q.items[idx]);
            record(ok);
            fb.hidden = false;
            fb.innerHTML = (ok ? '<strong style="color:var(--ok);">Exact order!</strong> ' : `<strong style="color:var(--err);">Correct order:</strong> ${q.items.map(escapeHtml).join(' → ')}. `) + escapeHtml(q.exp);
          }
        });
        tray.appendChild(b);
      });
      const reset = document.createElement('button');
      reset.type = 'button'; reset.className = 'chip-btn'; reset.textContent = 'Reset Order';
      reset.addEventListener('click', () => {
        selected.length = 0; chosenDiv.textContent = ''; fb.hidden = true;
        tray.querySelectorAll('button').forEach(b => { b.disabled = false; b.classList.remove('active'); });
      });
      wrap.append(tray, chosenDiv, reset);
    } else if (q.type === 'match') {
      const rights = shuffleCopy(q.pairs.map(p => p[1]));
      const selects = [];
      q.pairs.forEach(([left, right], i) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0;';
        const lbl = document.createElement('span');
        lbl.style.cssText = 'flex:1;min-width:190px;font-weight:600;font-size:13.5px;';
        lbl.textContent = left;
        const sel = document.createElement('select');
        sel.className = 'text-input-box';
        sel.innerHTML = '<option value="">Choose match…</option>' + rights.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
        selects.push([sel, right]);
        row.append(lbl, sel);
        wrap.appendChild(row);
      });
      const chk = document.createElement('button');
      chk.type = 'button'; chk.className = 'chip-btn active'; chk.textContent = 'Verify Matches';
      chk.style.marginTop = '6px';
      chk.addEventListener('click', () => {
        const ok = selects.every(([s, r]) => s.value === r);
        record(ok);
        fb.hidden = false;
        fb.innerHTML = (ok ? '<strong style="color:var(--ok);">All matched!</strong> ' : '<strong style="color:var(--err);">Check pairs carefully.</strong> ') + escapeHtml(q.exp);
      });
      wrap.appendChild(chk);
    } else if (q.type === 'short') {
      const ta = document.createElement('textarea');
      ta.className = 'text-input-box'; ta.style.width = '100%'; ta.rows = 3;
      ta.placeholder = 'Draft your exam answer points…';
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;';
      const rev = document.createElement('button');
      rev.type = 'button'; rev.className = 'chip-btn active'; rev.textContent = 'Check Rubric';
      const selfOk = document.createElement('button');
      selfOk.type = 'button'; selfOk.className = 'chip-btn'; selfOk.textContent = 'Got Full Points ✓';
      rev.addEventListener('click', () => {
        fb.hidden = false;
        fb.innerHTML = `<strong>Model Rubric:</strong> ${escapeHtml(q.rubric)}<br><span style="color:var(--muted);">${escapeHtml(q.exp)}</span>`;
      });
      selfOk.addEventListener('click', () => { record(true); selfOk.classList.add('active'); });
      btnRow.append(rev, selfOk);
      wrap.append(ta, btnRow);
    }

    wrap.appendChild(fb);
    return wrap;
  }

  // TAB 4: WEAK-TOPIC RADAR
  function renderWeakTopicsLab(body) {
    const chapters = DATA.chapters || [];
    const cardsHtml = chapters.map(ch => {
      const qArr = Object.values(state.quizStats).filter(x => x.chapter === ch.num);
      const qCorrect = qArr.filter(x => x.correct).length;
      const fcCh = (DATA.flashcards || []).filter(c => c.chapter === ch.num);
      const weakFc = fcCh.filter(c => state.fsrs[c.id]?.lastRating <= 2 || state.fsrs[c.id]?.lapses > 0);
      const fmCh = (DATA.formulas || []).filter(f => f.chapter === ch.num);
      const fmWeak = fmCh.filter(f => {
        const m = state.formulaMastery[f.id];
        return m && m.correct < m.attempts;
      });
      return `
        <div class="formula-card">
          <h4>${escapeHtml(ch.code)}: ${escapeHtml(ch.title)}</h4>
          <div style="font-size:13.5px;">Quiz Accuracy: <strong>${qArr.length ? Math.round((qCorrect / qArr.length) * 100) + '%' : 'Not attempted'}</strong> (${qCorrect}/${qArr.length})</div>
          <div style="font-size:13.5px;">Weak/Lapsed Flashcards: <strong>${weakFc.length}</strong> / ${fcCh.length}</div>
          <div style="font-size:13.5px;">Formulas Needing Drill: <strong>${fmWeak.length}</strong> / ${fmCh.length}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
            <button type="button" class="chip-btn active" data-rev-fc="${ch.num}">Revise Flashcards</button>
            <button type="button" class="chip-btn" data-rev-qz="${ch.num}">Practice Quiz</button>
          </div>
        </div>
      `;
    }).join('');
    body.innerHTML = `<div class="formula-grid">${cardsHtml}</div>`;
    body.querySelectorAll('[data-rev-fc]').forEach(b => b.addEventListener('click', () => {
      currentChapterFilter = Number(b.dataset.revFc); fcWeakOnly = true; currentLabTab = 'flashcards'; renderLabTab();
    }));
    body.querySelectorAll('[data-rev-qz]').forEach(b => b.addEventListener('click', () => {
      currentChapterFilter = Number(b.dataset.revQz); quizMode = 'chapter'; currentLabTab = 'quizzes'; renderLabTab();
    }));
  }

  // TAB 5: JSON BACKUP & RESTORE
  function renderBackupLab(body) {
    body.innerHTML = `
      <div class="quiz-card">
        <h3 style="margin-top:0;">Learning Progress Backup &amp; Restoration (Offline JSON)</h3>
        <p style="font-size:14px;">All FSRS spaced-repetition intervals, quiz scores, formula mastery, and reading preferences are stored locally in your browser. Export a JSON snapshot anytime to transfer between your Galaxy Tab S9 FE+ and PC.</p>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;">
          <button type="button" class="chip-btn active" id="btn-export-json">Download JSON Backup</button>
          <label class="chip-btn" style="display:inline-flex;align-items:center;cursor:pointer;">
            Restore from JSON <input type="file" id="inp-import-json" accept="application/json" style="display:none;">
          </label>
          <button type="button" class="chip-btn" id="btn-reset-progress" style="border-color:var(--err);color:var(--err);">Reset Progress</button>
        </div>
        <div class="quiz-feedback" id="backup-msg" hidden></div>
      </div>
    `;
    const msg = body.querySelector('#backup-msg');
    body.querySelector('#btn-export-json').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Operations_Study_Journal_Progress.json';
      a.click();
      URL.revokeObjectURL(url);
      msg.hidden = false;
      msg.textContent = 'Backup downloaded as Operations_Study_Journal_Progress.json.';
    });
    body.querySelector('#inp-import-json').addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || typeof parsed !== 'object' || !('fsrs' in parsed)) throw new Error('Invalid format');
          state = {
            prefs: { ...defaultState.prefs, ...(parsed.prefs || {}) },
            reading: { ...defaultState.reading, ...(parsed.reading || {}) },
            fsrs: parsed.fsrs || {},
            quizStats: parsed.quizStats || {},
            formulaMastery: parsed.formulaMastery || {}
          };
          saveState(); applyPrefs();
          msg.hidden = false;
          msg.innerHTML = `<strong style="color:var(--ok);">Restored!</strong> Loaded ${Object.keys(state.fsrs).length} FSRS cards and ${Object.keys(state.quizStats).length} quiz records.`;
        } catch (err) {
          msg.hidden = false;
          msg.innerHTML = `<strong style="color:var(--err);">Invalid JSON backup file.</strong>`;
        }
      };
      reader.readAsText(file);
    });
    body.querySelector('#btn-reset-progress').addEventListener('click', () => {
      state = structuredClone(defaultState);
      saveState(); applyPrefs();
      msg.hidden = false;
      msg.textContent = 'All learning progress cleared.';
    });
  }

  // Helpers
  function findHeadingByText(chNum, text) {
    const ch = document.getElementById('ch' + chNum);
    if (!ch) return null;
    const heads = ch.querySelectorAll('h1, h2, h3');
    for (const h of heads) {
      if (h.textContent.toLowerCase().includes(text.toLowerCase())) return h;
    }
    return ch;
  }

  function normalizeAns(s) {
    return String(s || '').trim().toLowerCase().replace(/[,\s₹%]/g, '');
  }

  function shuffleCopy(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})();
