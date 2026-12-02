/* Universal Subject Adapter for The Study Vault
   Syncs shared reading & customisation preferences across:
     - Operations Management (operations-management)
     - Macroeconomics (macroeconomics)
     - Cost & Management Accounting (cost-management)
     - Future Subjects 04–09+ (generic automatic adapter!)
   Never shares or overwrites subject-specific learning progress, quizzes, flashcards or reading positions. */
(function (global) {
  'use strict';

  const S = global.StudyVaultSettings;
  if (!S) return;

  const subjectId = document.body?.getAttribute('data-vault-subject') || 'generic';
  const COMPAT_NOTES = {
    'cost-management': 'Cost & Management · 100% Full Support (Typography, 3 Handwriting Modes, Book Engine, Tablet S9 FE+, AI Visuals, Forest Focus & Dual PDF)',
    'operations-management': 'Operations Management · Shared Typography, 3 Handwriting Modes, Book Mode Pagination, Images/Tables, Evening Theme & Forest Focus',
    'macroeconomics': 'Macroeconomics · Shared Typography, 3 Handwriting Modes, Book Mode Pagination, Images/Tables, Evening Theme & Forest Focus',
    'generic': 'Future Subject Adapter · Automatic Shared Typography, Handwriting, Book Mode, Theme & Forest Focus Support'
  };

  if (global.StudyVaultSettingsUI?.setCompatibilityDescription) {
    global.StudyVaultSettingsUI.setCompatibilityDescription(COMPAT_NOTES[subjectId] || COMPAT_NOTES.generic);
  }

  let bookEngine = null;
  let lastBookMode = null;

  function syncSubjectLocalMirror(prefs) {
    // Keep subject's native localStorage pref UI mirrors aligned WITHOUT touching flashcards/quizzes/progress
    if (subjectId === 'operations-management') {
      try {
        const raw = localStorage.getItem('om_executive_journal_v1');
        if (raw) {
          const obj = JSON.parse(raw);
          obj.prefs = { ...(obj.prefs || {}), theme: prefs.theme, fontSize: prefs.fontSize, lineHeight: prefs.lineHeight };
          localStorage.setItem('om_executive_journal_v1', JSON.stringify(obj));
        }
      } catch (e) {}
      const fsVal = document.getElementById('pref-fontsize-val');
      const lhVal = document.getElementById('pref-lh-val');
      const tBtn = document.getElementById('btn-theme-toggle');
      if (fsVal) fsVal.textContent = prefs.fontSize + 'px';
      if (lhVal) lhVal.textContent = String(prefs.lineHeight);
      if (tBtn) tBtn.textContent = prefs.theme === 'evening' ? 'Day Theme' : 'Evening';
    } else if (subjectId === 'macroeconomics') {
      try {
        const raw = localStorage.getItem('macro_study_journal_v1');
        const obj = raw ? JSON.parse(raw) : {};
        obj.fontSize = prefs.fontSize;
        obj.lineHeight = prefs.lineHeight;
        obj.width = prefs.contentWidthCh + 'ch';
        obj.theme = prefs.theme;
        localStorage.setItem('macro_study_journal_v1', JSON.stringify(obj));
      } catch (e) {}
      const fsVal = document.getElementById('valFontSize');
      const lhVal = document.getElementById('valLineHeight');
      const fsRng = document.getElementById('rngFontSize');
      const lhRng = document.getElementById('rngLineHeight');
      if (fsVal) fsVal.textContent = prefs.fontSize + 'px';
      if (lhVal) lhVal.textContent = Number(prefs.lineHeight).toFixed(2);
      if (fsRng) fsRng.value = prefs.fontSize;
      if (lhRng) lhRng.value = prefs.lineHeight;
    }
  }

  function applyAdapterPrefs(prefs) {
    syncSubjectLocalMirror(prefs);

    // Update topbar quick-controls state
    const bScroll = document.getElementById('svModeScrollBtn');
    const bBook = document.getElementById('svModeBookBtn');
    if (bScroll) bScroll.style.background = prefs.readingMode === 'scroll' ? 'rgba(196,164,106,0.32)' : 'transparent';
    if (bBook) bBook.style.background = prefs.readingMode === 'book' ? 'rgba(196,164,106,0.38)' : 'transparent';

    if (subjectId === 'cost-management') {
      // Costing engine handles its own book pagination directly via subscription
      return;
    }

    if (bookEngine) {
      if (prefs.readingMode === 'book') {
        if (lastBookMode !== 'book') bookEngine.activateBookMode();
        else bookEngine.scheduleRepaginate();
      } else if (lastBookMode === 'book') {
        bookEngine.activateScrollMode();
      }
      lastBookMode = prefs.readingMode;
    }
  }

  function mountSubjectControls() {
    if (subjectId === 'cost-management') return; // Costing has dedicated upgraded topbar & engine

    // Configure reusable Book Engine selector per subject
    if (global.StudyVaultBookEngine) {
      let cfg = null;
      if (subjectId === 'operations-management') {
        cfg = {
          subjectId,
          shortTitle: 'OPERATIONS MANAGEMENT',
          mainSelector: '#journal-content',
          canvasSelector: '#journal-content .reading-canvas',
          coverSelector: '#journal-content section.journal-cover',
          chapterSelector: '#journal-content section.chapter-block',
          headerSelector: '.chapter-opener',
          bodySelector: '.chapter-body'
        };
      } else if (subjectId === 'macroeconomics') {
        cfg = {
          subjectId,
          shortTitle: 'MACROECONOMICS',
          mainSelector: '#mainContent',
          canvasSelector: '#mainContent .reading-column',
          coverSelector: '#mainContent section.journal-cover',
          chapterSelector: '#mainContent article.chapter-article',
          headerSelector: '.chapter-opener',
          bodySelector: null,
          ignoreSelector: '.chapter-footer-nav'
        };
      } else {
        // Generic auto-discovery for Subject 04–09+
        const main = document.querySelector('main') || document.body;
        const canvas = main.querySelector('.reader-inner, .reading-canvas, .reading-column, .journal-content') || main;
        const cover = canvas.querySelector('.journal-cover, #cover');
        const chSel = canvas.querySelector('article.chapter-article') ? 'article.chapter-article' : (canvas.querySelector('section.chapter-block') ? 'section.chapter-block' : 'section.chapter-section');
        cfg = {
          subjectId,
          shortTitle: (document.title || 'STUDY VAULT').split('—')[0].trim().slice(0, 26).toUpperCase(),
          mainSelector: 'main',
          canvasSelector: canvas.className ? '.' + canvas.className.split(/\s+/)[0] : 'main',
          coverSelector: cover ? (cover.id ? '#' + cover.id : '.journal-cover') : null,
          chapterSelector: chSel,
          headerSelector: '.chapter-opener, .chapter-header',
          bodySelector: '.chapter-body'
        };
      }
      bookEngine = global.StudyVaultBookEngine.createEngine(cfg);
    }

    // Inject compact Study Vault bar buttons cleanly into subject topbar (never crowding or hiding native controls)
    const barHost = document.querySelector('.topbar .topbar-right, .topbar .topbar-actions, .topbar');
    if (barHost && !document.getElementById('svQuickControls')) {
      const wrap = document.createElement('div');
      wrap.id = 'svQuickControls';
      wrap.style.cssText = 'display:inline-flex;align-items:center;gap:5px;margin-left:6px;flex-wrap:wrap;';
      wrap.innerHTML = `
        <div style="display:inline-flex;border:1px solid rgba(196,164,106,0.45);border-radius:8px;overflow:hidden;">
          <button type="button" id="svModeScrollBtn" style="min-height:34px;padding:0 9px;border:0;background:transparent;color:#F7EFE2;font-size:11.5px;font-weight:700;cursor:pointer;">Scroll</button>
          <button type="button" id="svModeBookBtn" style="min-height:34px;padding:0 9px;border:0;background:transparent;color:#F7EFE2;font-size:11.5px;font-weight:700;cursor:pointer;">Book</button>
        </div>
        <button type="button" class="sv-s-launch-pill" id="svForestTriggerBtn">🌿 Forest Focus</button>
        <button type="button" class="sv-s-launch-pill" id="svSettingsTriggerBtn">⚙ Vault Settings</button>
      `;
      if (subjectId === 'operations-management') {
        const track = barHost.querySelector('.reading-progress-track');
        barHost.insertBefore(wrap, track || null);
      } else {
        barHost.appendChild(wrap);
      }
      wrap.querySelector('#svModeScrollBtn').addEventListener('click', () => S.update({ readingMode: 'scroll' }));
      wrap.querySelector('#svModeBookBtn').addEventListener('click', () => S.update({ readingMode: 'book' }));
      wrap.querySelector('#svForestTriggerBtn').addEventListener('click', () => global.StudyVaultForest?.open());
      wrap.querySelector('#svSettingsTriggerBtn').addEventListener('click', () => global.StudyVaultSettingsUI?.open());
    }

    // Wire native controls inside OM and Macroeconomics so changing native buttons updates Study Vault Global Settings too!
    if (subjectId === 'operations-management') {
      document.getElementById('btn-font-dec')?.addEventListener('click', () => {
        S.update({ fontSize: Math.max(11, S.get().fontSize - 1) });
      });
      document.getElementById('btn-font-inc')?.addEventListener('click', () => {
        S.update({ fontSize: Math.min(26, S.get().fontSize + 1) });
      });
      document.getElementById('btn-lh-dec')?.addEventListener('click', () => {
        S.update({ lineHeight: Math.max(1.32, Number((S.get().lineHeight - 0.08).toFixed(2))) });
      });
      document.getElementById('btn-lh-inc')?.addEventListener('click', () => {
        S.update({ lineHeight: Math.min(2.10, Number((S.get().lineHeight + 0.08).toFixed(2))) });
      });
      document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
        setTimeout(() => {
          const t = document.documentElement.getAttribute('data-theme') === 'evening' ? 'evening' : 'day';
          S.update({ theme: t });
        }, 10);
      });
    } else if (subjectId === 'macroeconomics') {
      document.getElementById('rngFontSize')?.addEventListener('input', (e) => S.update({ fontSize: Number(e.target.value) }));
      document.getElementById('rngLineHeight')?.addEventListener('input', (e) => S.update({ lineHeight: Number(e.target.value) }));
      document.querySelectorAll('[data-set-theme]').forEach(b => {
        b.addEventListener('click', () => S.update({ theme: b.getAttribute('data-set-theme') }));
      });
      document.querySelectorAll('[data-set-width]').forEach(b => {
        b.addEventListener('click', () => S.update({ contentWidthCh: parseInt(b.getAttribute('data-set-width'), 10) || 68 }));
      });
    }

    S.subscribe(applyAdapterPrefs);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(mountSubjectControls, 40));
  } else {
    setTimeout(mountSubjectControls, 40);
  }

  global.StudyVaultAdapter = {
    subjectId,
    getBookEngine: () => bookEngine
  };
})(window);
