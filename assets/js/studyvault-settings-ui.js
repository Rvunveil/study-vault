/* Unified 6-Section Study Vault Settings UI
   Synced globally via StudyVaultSettings (studyvault:preferences:v1) */
(function (global) {
  'use strict';

  const S = global.StudyVaultSettings;
  if (!S) return;

  let modalRoot = null;
  let activeTab = 'typo';
  let compatDesc = 'Full Study Vault Settings';

  const TAB_DEFS = [
    { id: 'typo', label: '1. Typography' },
    { id: 'layout', label: '2. Layout' },
    { id: 'book', label: '3. Book Setup' },
    { id: 'visuals', label: '4. Images & Math' },
    { id: 'theme', label: '5. Theme' },
    { id: 'focus', label: '6. Focus & Timer' }
  ];

  function sliderRow(key, label, min, max, step, fmt) {
    return `
      <div class="sv-s-card">
        <div class="sv-s-row">
          <span class="sv-s-lbl">${label}</span>
          <span class="sv-s-val" data-sv-val="${key}"></span>
        </div>
        <input type="range" class="sv-s-range" data-sv-key="${key}" data-sv-fmt="${fmt || ''}" min="${min}" max="${max}" step="${step}">
      </div>
    `;
  }

  function segRow(key, label, options, hint, isFull) {
    const btns = options.map(([val, txt]) =>
      `<button type="button" data-sv-seg="${key}" data-sv-choice="${val}">${txt}</button>`
    ).join('');
    return `
      <div class="sv-s-card${isFull ? ' full' : ''}">
        <div class="sv-s-row">
          <span class="sv-s-lbl">${label}</span>
          <div class="sv-s-seg">${btns}</div>
        </div>
        ${hint ? `<div class="sv-s-hint">${hint}</div>` : ''}
      </div>
    `;
  }

  function buildModal() {
    if (modalRoot) return modalRoot;
    const el = document.createElement('div');
    el.className = 'sv-settings-backdrop';
    el.id = 'svSettingsModal';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Study Vault Global Settings');
    el.hidden = true;

    el.innerHTML = `
      <div class="sv-settings-modal">
        <div class="sv-s-head">
          <div>
            <h2 class="sv-s-title">Study Vault Global Settings</h2>
            <div class="sv-s-sub">Shared across all subjects on Study Vault · Instant live preview · Preserves subject progress separately</div>
          </div>
          <button type="button" class="sv-s-close" id="svBtnCloseSettings" aria-label="Close global settings">✕</button>
        </div>
        <div class="sv-s-compat-bar">
          <span id="svCompatText">Subject Compatibility: ${compatDesc}</span>
          <span style="font-weight:700;">Saved in browser <code>studyvault:preferences:v1</code></span>
        </div>
        <div class="sv-s-tabs" role="tablist">
          ${TAB_DEFS.map(t => `<button type="button" class="sv-s-tab${t.id === activeTab ? ' active' : ''}" data-sv-tab="${t.id}" role="tab">${t.label}</button>`).join('')}
        </div>
        <div class="sv-s-body">
          <!-- 1. Typography & Handwriting -->
          <div class="sv-s-pane${activeTab === 'typo' ? ' active' : ''}" data-sv-pane="typo">
            <div class="sv-s-grid">
              <div class="sv-s-card full">
                <div class="sv-s-row">
                  <div>
                    <span class="sv-s-lbl">Handwriting Mode</span>
                    <div class="sv-s-hint">Applies across academic prose &amp; explanations; KaTeX mathematics stays strictly typeset.</div>
                  </div>
                  <div class="sv-s-seg">
                    <button type="button" data-sv-seg="hwEnabled" data-sv-choice="false">OFF</button>
                    <button type="button" data-sv-seg="hwEnabled" data-sv-choice="true">ON</button>
                  </div>
                </div>
                <div class="sv-hw-cards">
                  <button type="button" class="sv-hw-card" data-sv-hw-pick="focus">
                    <span class="sv-hw-title">Focus-Friendly</span>
                    <span class="sv-hw-sample" style="font-family:'Patrick Hand',sans-serif;">Calm steady lettering</span>
                  </button>
                  <button type="button" class="sv-hw-card" data-sv-hw-pick="notebook">
                    <span class="sv-hw-title">Neat Notebook</span>
                    <span class="sv-hw-sample" style="font-family:Kalam,sans-serif;">Warm personal study notes</span>
                  </button>
                  <button type="button" class="sv-hw-card" data-sv-hw-pick="studygram">
                    <span class="sv-hw-title">Expressive Studygram</span>
                    <span class="sv-hw-sample" style="font-family:Caveat,cursive;">Flowing pen script</span>
                  </button>
                </div>
              </div>
              ${sliderRow('fontSize', 'Body Reading Size', 11, 26, 1, 'px')}
              ${sliderRow('hwFontScale', 'Handwriting Size Multiplier', 0.85, 1.25, 0.05, 'x')}
              ${sliderRow('headingScale', 'Heading Scale', 0.85, 1.25, 0.05, 'x')}
              ${sliderRow('formulaScale', 'Formula Text Scale', 0.85, 1.25, 0.05, 'x')}
              ${sliderRow('memoryHookScale', 'Pink Memory-Hook Scale', 0.85, 1.25, 0.05, 'x')}
              ${sliderRow('tableFontScale', 'Table Text Scale', 0.85, 1.25, 0.05, 'x')}
              ${sliderRow('captionScale', 'Image Caption Scale', 0.85, 1.25, 0.05, 'x')}
              ${sliderRow('lineHeight', 'Line Height', 1.32, 2.1, 0.04, '')}
              ${sliderRow('letterSpacing', 'Letter Spacing', -0.02, 0.06, 0.005, 'em')}
              ${sliderRow('paragraphSpacing', 'Paragraph Spacing', 0.7, 1.45, 0.05, 'x')}
            </div>
          </div>

          <!-- 2. Reading Layout -->
          <div class="sv-s-pane${activeTab === 'layout' ? ' active' : ''}" data-sv-pane="layout">
            <div class="sv-s-grid">
              ${segRow('readingMode', 'Reading Layout Mode', [['scroll', 'Scroll Mode'], ['book', 'Book Mode']], 'When switching subjects, your chosen reading layout stays active while each journal computes its own pages.', true)}
              ${segRow('bookLayoutPref', 'Orientation Spread Rule', [['auto', 'Auto (S9 FE+)'], ['double', '2-Page Spread'], ['single', '1-Page Folio']], 'Auto switches cleanly between facing 2-page spreads in landscape and 1-page reading in portrait.')}
              ${segRow('bookDensity', 'Page Density Preset', [['compact', 'Compact'], ['balanced', 'Balanced'], ['relaxed', 'Relaxed']], 'Balanced targets 70–85% textbook fill; A− / A+ works independently.')}
              ${segRow('pageAnim', 'Page Turn Animation', [['3d', 'Page Curl'], ['slide', 'Quick Slide']], '')}
              ${segRow('paperTone', 'Book Paper Colour', [['ivory', 'Ivory'], ['white', 'White'], ['sepia', 'Sepia'], ['sage', 'Sage']], '', true)}
              ${sliderRow('contentWidthCh', 'Scroll Reading Width', 54, 84, 2, 'ch')}
            </div>
          </div>

          <!-- 3. Book Customisation -->
          <div class="sv-s-pane${activeTab === 'book' ? ' active' : ''}" data-sv-pane="book">
            <div class="sv-s-grid">
              ${sliderRow('marginInner', 'Page Inner Margin', 14, 52, 2, 'px')}
              ${sliderRow('marginOuter', 'Page Outer Margin', 12, 52, 2, 'px')}
              ${sliderRow('marginTop', 'Page Top Margin', 8, 34, 2, 'px')}
              ${sliderRow('marginBottom', 'Page Bottom Margin', 6, 28, 2, 'px')}
              ${sliderRow('gutterWidth', 'Centre Spine Gutter', 16, 52, 2, 'px')}
              ${sliderRow('pageMaxWidth', 'Spread Outer Width Cap', 1080, 1520, 20, 'px')}
              ${sliderRow('pageMaxHeightPct', 'Page Content Fill Target', 82, 100, 2, '%')}
              ${sliderRow('sectionSpacing', 'Section & Heading Gap', 0.7, 1.4, 0.05, 'x')}
              ${segRow('showBookHeaders', 'Running Book Headers', [['true', 'Shown'], ['false', 'Hidden']], '')}
              ${segRow('showBookFooters', 'Running Page Numbers', [['true', 'Shown'], ['false', 'Hidden']], '')}
              <div class="sv-s-card full" style="margin-top:4px;">
                <div class="sv-s-row" style="margin-bottom:2px;">
                  <span class="sv-s-lbl">Natural Two-Way Book Gestures</span>
                  <span style="font-size:11px;font-weight:700;color:#7041A6;">Global Book Mode Controls</span>
                </div>
                <div class="sv-s-hint">Both left &amp; right pages turn identically: Left→Right goes Next · Right→Left goes Previous · Centre spine stays protected · Bottom double-tap goes Previous.</div>
              </div>
              ${segRow('gesturePreset', 'Gesture Sensitivity Preset', [['easy', 'Easy / Thumb-Friendly ★'], ['balanced', 'Balanced'], ['precise', 'Precise']], 'Easy / Thumb-Friendly gives broad ~44% zones on both pages with forgiving diagonal detection.', true)}
              ${sliderRow('gestureLeftWidthPct', 'Left Page Interaction Zone (% of spread)', 20, 47, 1, '%')}
              ${sliderRow('gestureRightWidthPct', 'Right Page Interaction Zone (% of spread)', 20, 47, 1, '%')}
              ${sliderRow('gestureMinDistPx', 'Minimum Horizontal Swipe Distance', 20, 68, 2, 'px')}
              ${sliderRow('gestureSwipeSens', 'Swipe Sensitivity &amp; Velocity', 0.6, 1.4, 0.05, 'x')}
              ${sliderRow('gestureInitSlopPx', 'Gesture Activation Threshold', 6, 20, 1, 'px')}
              ${sliderRow('gestureGuardPct', 'Accidental-Trigger Protection', 70, 135, 5, '%')}
              ${sliderRow('gestureDblTapMs', 'Bottom-Edge Double-Tap Window', 200, 480, 20, 'ms')}
            </div>
          </div>

          <!-- 4. Images & Formulas -->
          <div class="sv-s-pane${activeTab === 'visuals' ? ' active' : ''}" data-sv-pane="visuals">
            <div class="sv-s-grid">
              ${segRow('imgSizePreset', 'Image Size Preset', [['compact', 'Compact'], ['medium', 'Medium'], ['large', 'Large'], ['custom', 'Custom']], 'Photographs & diagrams preserve natural aspect ratios without cropping or gutter overflow.')}
              ${sliderRow('imgMaxHeightPct', 'Max Image Height Modifier', 65, 135, 5, '%')}
              ${sliderRow('imgWidthPct', 'Image Width Cap', 60, 100, 5, '%')}
              ${sliderRow('imgSpacing', 'Image Vertical Spacing', 0.65, 1.45, 0.05, 'x')}
              ${segRow('showCaptions', 'Image Captions', [['true', 'Visible'], ['false', 'Hidden']], '')}
              ${segRow('imgFrameStyle', 'Image Frame Style', [['card', 'Card Frame'], ['clean', 'Soft Edge'], ['minimal', 'Borderless']], '')}
              ${segRow('imgAlign', 'Image Alignment', [['center', 'Centred'], ['left', 'Left-Aligned']], '')}
              ${sliderRow('formulaPadScale', 'Formula Panel Padding', 0.75, 1.35, 0.05, 'x')}
              ${sliderRow('formulaGapScale', 'Formula Vertical Spacing', 0.75, 1.35, 0.05, 'x')}
              ${segRow('tableDensity', 'Table Row Density', [['compact', 'Compact'], ['balanced', 'Balanced'], ['airy', 'Airy']], '')}
              ${sliderRow('tableColGapScale', 'Table Column Spacing', 0.75, 1.35, 0.05, 'x')}
              ${segRow('pinkHookStyle', 'Pink Memory Hooks', [['card', 'Full Card'], ['compact', 'Compact'], ['subtle', 'Subtle Note']], '')}
              ${segRow('aiPanelStyle', 'AI Visuals & Study Aids', [['compact', 'Compact Badge (AI)'], ['minimal', 'Ultra Subtle'], ['expanded', 'Expanded Note']], '')}
              ${sliderRow('flashcardScale', 'Flashcard Preview Size', 0.85, 1.2, 0.05, 'x')}
              ${sliderRow('quizSpacingScale', 'Quiz Panel Spacing', 0.8, 1.3, 0.05, 'x')}
            </div>
          </div>

          <!-- 5. Themes & Appearance -->
          <div class="sv-s-pane${activeTab === 'theme' ? ' active' : ''}" data-sv-pane="theme">
            <div class="sv-s-grid">
              ${segRow('theme', 'Reading Paper Theme', [['day', 'Daylight Ivory'], ['evening', 'Evening Slate']], 'Applies globally across all compatible journals and the homepage.', true)}
            </div>
          </div>

          <!-- 6. Focus & Timer -->
          <div class="sv-s-pane${activeTab === 'focus' ? ' active' : ''}" data-sv-pane="focus">
            <div class="sv-s-grid">
              ${segRow('focusDefaultMode', 'Default Focus Session', [['timed', 'Timed Focus'], ['open', 'Open-Ended Focus']], 'Opening Focus launches the Forest Sanctuary modal without disrupting reading until you press Begin.')}
              ${sliderRow('focusDefaultMinutes', 'Default Timer Duration', 5, 90, 5, ' min')}
              ${sliderRow('soundVolume', 'White-Noise Volume Level', 0, 1, 0.05, 'pct')}
              <div class="sv-s-card full">
                <div class="sv-s-row">
                  <span class="sv-s-lbl">Audio Safety &amp; Sanctuary Control</span>
                  <button type="button" class="sv-s-btn primary" id="svBtnOpenForestFromSettings">Open Forest Focus Modal</button>
                </div>
                <div class="sv-s-hint">White noise is always OFF by default and only plays when switched ON during your study session.</div>
              </div>
            </div>
          </div>
        </div>
        <div class="sv-s-foot">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button type="button" class="sv-s-btn danger" id="svBtnResetGlobal">Reset Global Settings</button>
            <span id="svResetMsg" style="font-size:11.5px;color:#3B6B5B;font-weight:700;"></span>
          </div>
          <button type="button" class="sv-s-btn primary" id="svBtnDoneSettings">Done &amp; Save</button>
        </div>
      </div>
    `;

    document.body.appendChild(el);
    modalRoot = el;

    el.addEventListener('click', function (ev) {
      if (ev.target === el) close();
    });
    el.querySelector('#svBtnCloseSettings').addEventListener('click', close);
    el.querySelector('#svBtnDoneSettings').addEventListener('click', close);

    el.querySelectorAll('[data-sv-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.svTab;
        el.querySelectorAll('[data-sv-tab]').forEach(b => b.classList.toggle('active', b.dataset.svTab === activeTab));
        el.querySelectorAll('[data-sv-pane]').forEach(p => p.classList.toggle('active', p.dataset.svPane === activeTab));
      });
    });

    el.querySelectorAll('input[data-sv-key]').forEach(inp => {
      inp.addEventListener('input', () => {
        const key = inp.dataset.svKey;
        const val = Number(inp.value);
        const patch = { [key]: val };
        if (key === 'imgMaxHeightPct') patch.imgSizePreset = 'custom';
        if (key.startsWith('gesture')) patch.gesturePreset = 'custom';
        S.update(patch);
      });
    });

    el.querySelectorAll('[data-sv-seg]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.svSeg;
        let val = btn.dataset.svChoice;
        if (val === 'true') val = true;
        else if (val === 'false') val = false;
        let patch = { [key]: val };
        if (key === 'imgSizePreset') {
          patch.imgMaxHeightPct = val === 'compact' ? 80 : (val === 'large' ? 122 : 100);
        } else if (key === 'gesturePreset' && S.GESTURE_PRESETS && S.GESTURE_PRESETS[val]) {
          patch = { ...S.GESTURE_PRESETS[val], gesturePreset: val };
        }
        S.update(patch);
      });
    });

    el.querySelectorAll('[data-sv-hw-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        S.update({ hwEnabled: true, hwStyle: btn.dataset.svHwPick });
      });
    });

    el.querySelector('#svBtnResetGlobal').addEventListener('click', () => {
      S.reset();
      const msg = el.querySelector('#svResetMsg');
      if (msg) {
        msg.textContent = 'Reset reading preferences only (progress intact).';
        setTimeout(() => { if (msg) msg.textContent = ''; }, 3200);
      }
    });

    el.querySelector('#svBtnOpenForestFromSettings')?.addEventListener('click', () => {
      close();
      if (global.StudyVaultForest && typeof global.StudyVaultForest.open === 'function') {
        global.StudyVaultForest.open();
      }
    });

    S.subscribe(syncUi);
    return el;
  }

  function formatVal(val, fmt) {
    if (fmt === 'pct') return Math.round(Number(val) * 100) + '%';
    return String(val) + (fmt || '');
  }

  function syncUi(prefs) {
    if (!modalRoot) return;
    modalRoot.querySelectorAll('input[data-sv-key]').forEach(inp => {
      const k = inp.dataset.svKey;
      if (k in prefs) {
        inp.value = String(prefs[k]);
        const vEl = modalRoot.querySelector(`[data-sv-val="${k}"]`);
        if (vEl) vEl.textContent = formatVal(prefs[k], inp.dataset.svFmt);
      }
    });
    modalRoot.querySelectorAll('[data-sv-seg]').forEach(btn => {
      const k = btn.dataset.svSeg;
      const expected = String(prefs[k]);
      btn.classList.toggle('active', btn.dataset.svChoice === expected);
    });
    modalRoot.querySelectorAll('[data-sv-hw-pick]').forEach(btn => {
      btn.classList.toggle('active', prefs.hwStyle === btn.dataset.svHwPick);
    });
  }

  function open(tabId) {
    const el = buildModal();
    if (tabId) {
      activeTab = tabId;
      el.querySelectorAll('[data-sv-tab]').forEach(b => b.classList.toggle('active', b.dataset.svTab === activeTab));
      el.querySelectorAll('[data-sv-pane]').forEach(p => p.classList.toggle('active', p.dataset.svPane === activeTab));
    }
    syncUi(S.get());
    el.hidden = false;
  }

  function close() {
    if (modalRoot) modalRoot.hidden = true;
  }

  function setCompatibilityDescription(desc) {
    compatDesc = desc || compatDesc;
    const el = modalRoot?.querySelector('#svCompatText');
    if (el) el.textContent = 'Subject Compatibility: ' + compatDesc;
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && modalRoot && !modalRoot.hidden) {
      close();
    }
  });

  global.StudyVaultSettingsUI = {
    open,
    close,
    setCompatibilityDescription
  };
})(window);
