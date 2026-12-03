/* Global Reading & Focus Settings Manager for The Study Vault
   Canonical key: studyvault:preferences:v1
   Shared across all subject journals on the Study Vault origin.
   Learning progress, quizzes, flashcards & reading positions stay strictly isolated per subject. */
(function (global) {
  'use strict';

  const GLOBAL_KEY = 'studyvault:preferences:v1';
  const COMPAT_KEY = 'exec_costing_reading_prefs_v1';

  const HW_FONT_STACKS = {
    focus: {
      label: 'Focus-Friendly',
      body: "'Patrick Hand', Kalam, Lora, sans-serif",
      head: "'Patrick Hand', 'DM Serif Display', serif",
      note: "'Patrick Hand', Kalam, sans-serif",
      mult: 1.05,
      track: '0.004em',
      wordGap: '0.02em'
    },
    notebook: {
      label: 'Neat Notebook',
      body: "Kalam, 'Patrick Hand', Lora, sans-serif",
      head: "Kalam, 'DM Serif Display', serif",
      note: "Kalam, Caveat, sans-serif",
      mult: 1.03,
      track: '0.002em',
      wordGap: '0.015em'
    },
    studygram: {
      label: 'Expressive Studygram',
      body: "Caveat, Kalam, Lora, cursive",
      head: "Caveat, 'DM Serif Display', serif",
      note: "Caveat, Kalam, cursive",
      mult: 1.14,
      track: '0.006em',
      wordGap: '0.03em'
    }
  };

  const GESTURE_PRESETS = Object.freeze({
    easy: {
      gestureLeftWidthPct: 44,
      gestureRightWidthPct: 44,
      gestureInitSlopPx: 10,
      gestureMinDistPx: 32,
      gestureSwipeSens: 1.05,
      gestureGuardPct: 90,
      gestureDblTapMs: 320
    },
    balanced: {
      gestureLeftWidthPct: 40,
      gestureRightWidthPct: 40,
      gestureInitSlopPx: 12,
      gestureMinDistPx: 38,
      gestureSwipeSens: 0.9,
      gestureGuardPct: 105,
      gestureDblTapMs: 280
    },
    precise: {
      gestureLeftWidthPct: 34,
      gestureRightWidthPct: 34,
      gestureInitSlopPx: 15,
      gestureMinDistPx: 50,
      gestureSwipeSens: 0.75,
      gestureGuardPct: 125,
      gestureDblTapMs: 240
    }
  });

  const DEFAULTS = Object.freeze({
    schemaVersion: 1,
    // 1. Typography & Handwriting
    hwEnabled: false,
    hwStyle: 'notebook',
    fontSize: 18,
    hwFontScale: 1.0,
    headingScale: 1.0,
    formulaScale: 1.0,
    memoryHookScale: 1.0,
    tableFontScale: 1.0,
    captionScale: 1.0,
    lineHeight: 1.66,
    letterSpacing: 0,
    paragraphSpacing: 1.0,
    // 2. Reading Layout & Book Customisation
    readingMode: 'scroll',
    bookLayoutPref: 'auto', // auto | double | single
    bookDensity: 'balanced', // compact | balanced | relaxed
    marginInner: 26,
    marginOuter: 24,
    marginTop: 14,
    marginBottom: 10,
    gutterWidth: 26,
    pageMaxWidth: 1380,
    pageMaxHeightPct: 98,
    contentWidthCh: 68,
    sectionSpacing: 1.0,
    showBookHeaders: true,
    showBookFooters: true,
    pageAnim: '3d',
    pageZoom: 1.0,
    // 2b. Touch & Gesture Navigation (Easy / Thumb-Friendly default, broad natural book zones)
    gestureVer: 2,
    gesturePreset: 'easy', // easy | balanced | precise | custom
    gestureLeftWidthPct: 44,
    gestureRightWidthPct: 44,
    gestureInitSlopPx: 10,
    gestureMinDistPx: 32,
    gestureSwipeSens: 1.05,
    gestureGuardPct: 90,
    gestureDblTapMs: 320,
    // 3. Images, Formulas, Tables & Learning Components
    imgSizePreset: 'medium', // compact | medium | large | custom
    imgMaxHeightPct: 100,
    imgWidthPct: 100,
    showCaptions: true,
    imgSpacing: 1.0,
    imgFrameStyle: 'card', // card | clean | minimal
    imgAlign: 'center', // center | left
    formulaPadScale: 1.0,
    formulaGapScale: 1.0,
    tableDensity: 'balanced', // compact | balanced | airy
    tableColGapScale: 1.0,
    pinkHookStyle: 'card', // card | compact | subtle
    aiPanelStyle: 'compact', // compact | minimal | expanded
    flashcardScale: 1.0,
    quizSpacingScale: 1.0,
    // 4. Themes & Appearance
    theme: 'day', // day | evening
    paperTone: 'ivory', // ivory | white | sepia | sage (Book Mode)
    // 5. Focus & Timer
    focusDefaultMode: 'timed', // timed | open
    focusDefaultMinutes: 25,
    soundEnabled: false, // always OFF by default
    soundVolume: 0.55
  });

  const listeners = new Set();

  function clamp(n, lo, hi, fallback) {
    const v = Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(hi, Math.max(lo, v));
  }

  function sanitize(raw) {
    const d = DEFAULTS;
    let p = raw && typeof raw === 'object' ? { ...raw } : {};
    // Upgrade legacy narrow-strip v1 gesture prefs automatically onto natural v2 full-page book zones
    if (raw && typeof raw === 'object' && Number(p.gestureVer || 1) < 2) {
      const targetPreset = GESTURE_PRESETS[p.gesturePreset] ? p.gesturePreset : 'easy';
      p = { ...p, ...GESTURE_PRESETS[targetPreset], gesturePreset: targetPreset, gestureVer: 2 };
    }
    const hwStyle = HW_FONT_STACKS[p.hwStyle] ? p.hwStyle : d.hwStyle;
    const bookDensity = ['compact', 'balanced', 'relaxed'].includes(p.bookDensity) ? p.bookDensity : d.bookDensity;
    const readingMode = p.readingMode === 'book' ? 'book' : 'scroll';
    const bookLayoutPref = ['auto', 'double', 'single'].includes(p.bookLayoutPref) ? p.bookLayoutPref : d.bookLayoutPref;
    const imgSizePreset = ['compact', 'medium', 'large', 'custom'].includes(p.imgSizePreset) ? p.imgSizePreset : d.imgSizePreset;
    const imgFrameStyle = ['card', 'clean', 'minimal'].includes(p.imgFrameStyle) ? p.imgFrameStyle : d.imgFrameStyle;
    const imgAlign = p.imgAlign === 'left' ? 'left' : 'center';
    const tableDensity = ['compact', 'balanced', 'airy'].includes(p.tableDensity) ? p.tableDensity : d.tableDensity;
    const pinkHookStyle = ['card', 'compact', 'subtle'].includes(p.pinkHookStyle) ? p.pinkHookStyle : d.pinkHookStyle;
    const aiPanelStyle = ['compact', 'minimal', 'expanded'].includes(p.aiPanelStyle) ? p.aiPanelStyle : d.aiPanelStyle;
    const theme = p.theme === 'evening' ? 'evening' : 'day';
    const focusDefaultMode = p.focusDefaultMode === 'open' ? 'open' : 'timed';

    return {
      schemaVersion: 1,
      hwEnabled: !!p.hwEnabled,
      hwStyle,
      fontSize: Math.round(clamp(p.fontSize, 11, 26, d.fontSize)),
      hwFontScale: Number(clamp(p.hwFontScale, 0.85, 1.25, d.hwFontScale).toFixed(2)),
      headingScale: Number(clamp(p.headingScale, 0.85, 1.25, d.headingScale).toFixed(2)),
      formulaScale: Number(clamp(p.formulaScale, 0.85, 1.25, d.formulaScale).toFixed(2)),
      memoryHookScale: Number(clamp(p.memoryHookScale, 0.85, 1.25, d.memoryHookScale).toFixed(2)),
      tableFontScale: Number(clamp(p.tableFontScale, 0.85, 1.25, d.tableFontScale).toFixed(2)),
      captionScale: Number(clamp(p.captionScale, 0.85, 1.25, d.captionScale).toFixed(2)),
      lineHeight: Number(clamp(p.lineHeight, 1.32, 2.1, d.lineHeight).toFixed(2)),
      letterSpacing: Number(clamp(p.letterSpacing, -0.02, 0.06, d.letterSpacing).toFixed(3)),
      paragraphSpacing: Number(clamp(p.paragraphSpacing, 0.7, 1.45, d.paragraphSpacing).toFixed(2)),
      readingMode,
      bookLayoutPref,
      bookDensity,
      marginInner: Math.round(clamp(p.marginInner, 14, 52, d.marginInner)),
      marginOuter: Math.round(clamp(p.marginOuter, 12, 52, d.marginOuter)),
      marginTop: Math.round(clamp(p.marginTop, 8, 34, d.marginTop)),
      marginBottom: Math.round(clamp(p.marginBottom, 6, 28, d.marginBottom)),
      gutterWidth: Math.round(clamp(p.gutterWidth, 16, 52, d.gutterWidth)),
      pageMaxWidth: Math.round(clamp(p.pageMaxWidth, 1080, 1520, d.pageMaxWidth)),
      pageMaxHeightPct: Math.round(clamp(p.pageMaxHeightPct, 82, 100, d.pageMaxHeightPct)),
      contentWidthCh: Math.round(clamp(p.contentWidthCh, 54, 84, d.contentWidthCh)),
      sectionSpacing: Number(clamp(p.sectionSpacing, 0.7, 1.4, d.sectionSpacing).toFixed(2)),
      showBookHeaders: p.showBookHeaders !== false,
      showBookFooters: p.showBookFooters !== false,
      pageAnim: p.pageAnim === 'slide' ? 'slide' : '3d',
      pageZoom: Number(clamp(p.pageZoom, 0.75, 2.5, d.pageZoom).toFixed(2)),
      gestureVer: 2,
      gesturePreset: ['easy', 'balanced', 'precise', 'custom'].includes(p.gesturePreset) ? p.gesturePreset : d.gesturePreset,
      gestureLeftWidthPct: Math.round(clamp(p.gestureLeftWidthPct, 20, 47, d.gestureLeftWidthPct)),
      gestureRightWidthPct: Math.round(clamp(p.gestureRightWidthPct, 20, 47, d.gestureRightWidthPct)),
      gestureInitSlopPx: Math.round(clamp(p.gestureInitSlopPx, 6, 20, d.gestureInitSlopPx)),
      gestureMinDistPx: Math.round(clamp(p.gestureMinDistPx, 20, 68, d.gestureMinDistPx)),
      gestureSwipeSens: Number(clamp(p.gestureSwipeSens, 0.6, 1.4, d.gestureSwipeSens).toFixed(2)),
      gestureGuardPct: Math.round(clamp(p.gestureGuardPct, 70, 135, d.gestureGuardPct)),
      gestureDblTapMs: Math.round(clamp(p.gestureDblTapMs, 200, 480, d.gestureDblTapMs)),
      paperTone: ['white', 'sepia', 'sage'].includes(p.paperTone) ? p.paperTone : 'ivory',
      imgSizePreset,
      imgMaxHeightPct: Math.round(clamp(p.imgMaxHeightPct, 65, 135, d.imgMaxHeightPct)),
      imgWidthPct: Math.round(clamp(p.imgWidthPct, 60, 100, d.imgWidthPct)),
      showCaptions: p.showCaptions !== false,
      imgSpacing: Number(clamp(p.imgSpacing, 0.65, 1.45, d.imgSpacing).toFixed(2)),
      imgFrameStyle,
      imgAlign,
      formulaPadScale: Number(clamp(p.formulaPadScale, 0.75, 1.35, d.formulaPadScale).toFixed(2)),
      formulaGapScale: Number(clamp(p.formulaGapScale, 0.75, 1.35, d.formulaGapScale).toFixed(2)),
      tableDensity,
      tableColGapScale: Number(clamp(p.tableColGapScale, 0.75, 1.35, d.tableColGapScale).toFixed(2)),
      pinkHookStyle,
      aiPanelStyle,
      flashcardScale: Number(clamp(p.flashcardScale, 0.85, 1.2, d.flashcardScale).toFixed(2)),
      quizSpacingScale: Number(clamp(p.quizSpacingScale, 0.8, 1.3, d.quizSpacingScale).toFixed(2)),
      theme,
      focusDefaultMode,
      focusDefaultMinutes: Math.round(clamp(p.focusDefaultMinutes, 1, 180, d.focusDefaultMinutes)),
      soundEnabled: false, // never auto-enable persisted sound on reload; session starts OFF unless toggled
      soundVolume: Number(clamp(p.soundVolume, 0.0, 1.0, d.soundVolume).toFixed(2))
    };
  }

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) {}
  }

  function migrateFromSubjectStores() {
    // Priority 1: Costing reading prefs + costing theme
    const cRaw = safeGet(COMPAT_KEY);
    if (cRaw) {
      try {
        const cp = JSON.parse(cRaw);
        const leg = safeGet('exec_costing_journal_v1');
        const legObj = leg ? JSON.parse(leg) : {};
        return sanitize({
          hwEnabled: !!cp.hwEnabled,
          hwStyle: cp.hwStyle || 'notebook',
          fontSize: cp.fontSize || legObj.fontSize || DEFAULTS.fontSize,
          lineHeight: cp.lineHeight || DEFAULTS.lineHeight,
          bookDensity: cp.bookDensity || 'balanced',
          readingMode: cp.readingMode || 'scroll',
          pageAnim: cp.pageAnim || '3d',
          theme: legObj.theme === 'evening' ? 'evening' : 'day'
        });
      } catch (e) {}
    }
    // Priority 2: Operations Management prefs
    const omRaw = safeGet('om_executive_journal_v1');
    if (omRaw) {
      try {
        const om = JSON.parse(omRaw);
        if (om && om.prefs) {
          return sanitize({
            fontSize: om.prefs.fontSize,
            lineHeight: om.prefs.lineHeight,
            theme: om.prefs.theme === 'evening' ? 'evening' : 'day'
          });
        }
      } catch (e) {}
    }
    // Priority 3: Macroeconomics prefs
    const macRaw = safeGet('macro_study_journal_v1');
    if (macRaw) {
      try {
        const mac = JSON.parse(macRaw);
        if (mac) {
          return sanitize({
            fontSize: mac.fontSize,
            lineHeight: mac.lineHeight,
            theme: mac.theme === 'evening' ? 'evening' : 'day'
          });
        }
      } catch (e) {}
    }
    return sanitize(DEFAULTS);
  }

  let current = (function initLoad() {
    const raw = safeGet(GLOBAL_KEY);
    if (raw) {
      try {
        return sanitize(JSON.parse(raw));
      } catch (e) {}
    }
    const migrated = migrateFromSubjectStores();
    safeSet(GLOBAL_KEY, JSON.stringify(migrated));
    return migrated;
  })();

  function applyGlobalCssVars(prefs) {
    const root = document.documentElement;
    const hw = HW_FONT_STACKS[prefs.hwStyle] || HW_FONT_STACKS.notebook;
    const scale = prefs.fontSize / 18;
    const baseGap = Math.max(6, Math.round(12 * Math.pow(scale, 0.72) * prefs.paragraphSpacing));

    root.style.setProperty('--body-size', prefs.fontSize + 'px');
    root.style.setProperty('--body-lh', String(prefs.lineHeight));
    root.style.setProperty('--sv-letter-spacing', prefs.letterSpacing + 'em');
    root.style.setProperty('--p-gap', baseGap + 'px');
    root.style.setProperty('--list-gap', Math.max(3, Math.round(5 * Math.pow(scale, 0.65) * prefs.paragraphSpacing)) + 'px');
    root.style.setProperty('--sv-heading-scale', String(prefs.headingScale));
    root.style.setProperty('--sv-formula-scale', String(prefs.formulaScale));
    root.style.setProperty('--sv-hook-scale', String(prefs.memoryHookScale));
    root.style.setProperty('--sv-table-scale', String(prefs.tableFontScale));
    root.style.setProperty('--sv-caption-scale', String(prefs.captionScale));

    root.style.setProperty('--hw-body-font', hw.body);
    root.style.setProperty('--hw-head-font', hw.head);
    root.style.setProperty('--hw-note-font', hw.note);
    root.style.setProperty('--hw-size-mult', prefs.hwEnabled ? (hw.mult * prefs.hwFontScale).toFixed(3) : '1');
    root.style.setProperty('--hw-track', prefs.hwEnabled ? hw.track : (prefs.letterSpacing + 'em'));
    root.style.setProperty('--hw-word-gap', prefs.hwEnabled ? hw.wordGap : 'normal');

    root.style.setProperty('--sv-margin-inner', prefs.marginInner + 'px');
    root.style.setProperty('--sv-margin-outer', prefs.marginOuter + 'px');
    root.style.setProperty('--sv-margin-top', prefs.marginTop + 'px');
    root.style.setProperty('--sv-margin-bottom', prefs.marginBottom + 'px');
    root.style.setProperty('--sv-gutter-w', prefs.gutterWidth + 'px');
    root.style.setProperty('--sv-page-max-w', prefs.pageMaxWidth + 'px');
    root.style.setProperty('--sv-page-h-pct', String(prefs.pageMaxHeightPct));
    root.style.setProperty('--sv-content-ch', prefs.contentWidthCh + 'ch');
    root.style.setProperty('--reading-width', prefs.contentWidthCh + 'ch');
    root.style.setProperty('--sv-section-scale', String(prefs.sectionSpacing));

    const presetMod = prefs.imgSizePreset === 'compact' ? 0.80 : (prefs.imgSizePreset === 'large' ? 1.22 : (prefs.imgSizePreset === 'custom' ? (prefs.imgMaxHeightPct / 100) : 1.0));
    root.style.setProperty('--sv-img-max-h-mod', String(Number((presetMod * (prefs.imgSizePreset === 'custom' ? 1 : (prefs.imgMaxHeightPct / 100))).toFixed(3))));
    root.style.setProperty('--sv-img-w-mod', prefs.imgWidthPct + '%');
    root.style.setProperty('--sv-img-gap-mod', String(prefs.imgSpacing));
    root.style.setProperty('--sv-formula-pad-scale', String(prefs.formulaPadScale));
    root.style.setProperty('--sv-formula-gap-scale', String(prefs.formulaGapScale));
    root.style.setProperty('--sv-table-col-scale', String(prefs.tableColGapScale));
    root.style.setProperty('--sv-flash-scale', String(prefs.flashcardScale));
    root.style.setProperty('--sv-quiz-gap-scale', String(prefs.quizSpacingScale));

    root.setAttribute('data-sv-hw', prefs.hwEnabled ? 'on' : 'off');
    root.setAttribute('data-sv-hw-style', prefs.hwStyle);
    root.setAttribute('data-sv-captions', prefs.showCaptions ? 'show' : 'hide');
    root.setAttribute('data-sv-img-frame', prefs.imgFrameStyle);
    root.setAttribute('data-sv-img-align', prefs.imgAlign);
    root.setAttribute('data-sv-table-density', prefs.tableDensity);
    root.setAttribute('data-sv-pink-style', prefs.pinkHookStyle);
    root.setAttribute('data-sv-ai-style', prefs.aiPanelStyle);
    root.setAttribute('data-sv-book-heads', prefs.showBookHeaders ? 'show' : 'hide');
    root.setAttribute('data-sv-book-foots', prefs.showBookFooters ? 'show' : 'hide');
    root.setAttribute('data-theme', prefs.theme === 'evening' ? 'evening' : 'day');
  }

  function notify(prefs) {
    applyGlobalCssVars(prefs);
    listeners.forEach(fn => {
      try { fn(prefs); } catch (e) {}
    });
    try {
      window.dispatchEvent(new CustomEvent('studyvault:prefs-changed', { detail: { ...prefs } }));
    } catch (e) {}
  }

  function update(patch, options) {
    const merged = sanitize({ ...current, ...(patch || {}) });
    // soundEnabled stays in memory for runtime session toggles without forcing autoplay across reloads
    const runtimeSound = (patch && typeof patch.soundEnabled === 'boolean') ? patch.soundEnabled : current.soundEnabled;
    current = merged;
    current.soundEnabled = runtimeSound;
    safeSet(GLOBAL_KEY, JSON.stringify({ ...current, soundEnabled: false }));
    if (!(options && options.silent)) notify(current);
    return get();
  }

  function reset() {
    current = sanitize(DEFAULTS);
    safeSet(GLOBAL_KEY, JSON.stringify({ ...current, soundEnabled: false }));
    notify(current);
    return get();
  }

  function get() {
    return { ...current };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.add(fn);
    try { fn(get()); } catch (e) {}
    return function () { listeners.delete(fn); };
  }

  window.addEventListener('storage', function (ev) {
    if (ev.key === GLOBAL_KEY && ev.newValue) {
      try {
        const runtimeSound = current.soundEnabled;
        current = sanitize(JSON.parse(ev.newValue));
        current.soundEnabled = runtimeSound;
        notify(current);
      } catch (e) {}
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => applyGlobalCssVars(current), { once: true });
  } else {
    applyGlobalCssVars(current);
  }

  global.StudyVaultSettings = {
    GLOBAL_KEY,
    DEFAULTS,
    GESTURE_PRESETS,
    HW_FONT_STACKS,
    get,
    update,
    reset,
    subscribe,
    applyGlobalCssVars: () => applyGlobalCssVars(current)
  };
})(window);
