/* Forest Focus Sanctuary + Apple-Watch Timer + Gapless White-Noise Audio Engine */
(function (global) {
  'use strict';

  const S = global.StudyVaultSettings;
  const STREAM_URL_KEY = 'studyvault:audioStreamUrl:v1';

  const TIMER_PRESETS = [5, 10, 15, 20, 25, 30, 45, 60, 90];

  const HANGING_BRANCHES_SVG = `
    <svg viewBox="0 0 1200 180" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="svLeafG" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#07120C" stop-opacity="0.95"/>
          <stop offset="65%" stop-color="#1E462B" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="#3E7A48" stop-opacity="0.28"/>
        </linearGradient>
      </defs>
      <!-- Left overhanging mossy bough & ferns -->
      <path d="M-10,0 L460,0 C390,32 320,40 245,58 C185,72 135,96 72,115 C32,126 10,145 -10,165 Z" fill="url(#svLeafG)"/>
      <path d="M90,10 Q105,65 88,118 M155,14 Q170,74 148,134 M228,8 Q242,56 226,104 M296,6 Q312,48 294,86" stroke="#183A22" stroke-width="2.2" fill="none" opacity="0.78"/>
      <g fill="#2C5E3A" opacity="0.78">
        <ellipse cx="92" cy="52" rx="14" ry="5" transform="rotate(-24 92 52)"/>
        <ellipse cx="86" cy="84" rx="12" ry="4.5" transform="rotate(20 86 84)"/>
        <ellipse cx="158" cy="60" rx="13" ry="4.5" transform="rotate(-28 158 60)"/>
        <ellipse cx="149" cy="98" rx="11" ry="4" transform="rotate(22 149 98)"/>
        <ellipse cx="229" cy="48" rx="12" ry="4" transform="rotate(-18 229 48)"/>
        <ellipse cx="295" cy="44" rx="10" ry="3.8" transform="rotate(24 295 44)"/>
      </g>
      <!-- Right overhanging pine & vine canopy -->
      <path d="M1210,0 L730,0 C810,28 885,42 962,64 C1030,84 1095,112 1155,134 C1182,145 1198,158 1210,170 Z" fill="url(#svLeafG)"/>
      <path d="M1115,12 Q1098,74 1118,132 M1038,14 Q1022,72 1044,126 M958,10 Q944,58 962,102 M884,8 Q872,46 888,82" stroke="#183A22" stroke-width="2.2" fill="none" opacity="0.78"/>
      <g fill="#2C5E3A" opacity="0.76">
        <ellipse cx="1110" cy="56" rx="14" ry="5" transform="rotate(26 1110 56)"/>
        <ellipse cx="1116" cy="92" rx="12" ry="4.5" transform="rotate(-20 1116 92)"/>
        <ellipse cx="1036" cy="58" rx="13" ry="4.5" transform="rotate(28 1036 58)"/>
        <ellipse cx="958" cy="50" rx="11" ry="4" transform="rotate(20 958 50)"/>
      </g>
    </svg>
  `;

  // Runtime Focus State (preserved if user temporarily leaves/returns or switches pages)
  const focusState = {
    active: false,
    mode: 'timed', // 'timed' | 'open'
    selectedMinutes: 25,
    running: false,
    paused: false,
    endTimeMs: 0,
    remainingMs: 25 * 60 * 1000,
    elapsedStartMs: 0,
    elapsedAccumMs: 0,
    rafId: null,
    soundOn: false, // STRICT DEFAULT OFF
    volume: 0.55,
    sourceKind: 'excerpt', // 'excerpt' | 'local' | 'url'
    customUrl: '',
    localObjectUrl: null,
    localFileName: ''
  };

  if (S) {
    const p = S.get();
    focusState.mode = p.focusDefaultMode || 'timed';
    focusState.selectedMinutes = p.focusDefaultMinutes || 25;
    focusState.remainingMs = focusState.selectedMinutes * 60 * 1000;
    focusState.volume = typeof p.soundVolume === 'number' ? p.soundVolume : 0.55;
  }
  try {
    focusState.customUrl = localStorage.getItem(STREAM_URL_KEY) || '';
  } catch (e) {}

  // ==================== REAL WHITE-NOISE AUDIO CONTROLLER ====================
  // Uses either:
  //   1) Lossless 2-min excerpt assets/audio/white-noise-excerpt.m4a (WebAudio crossfade buffer loop OR progressive <audio loop>)
  //   2) User-provided local 10h 555MB file via ObjectURL (progressive preload="none")
  //   3) User-provided HTTP byte-range stream URL (preload="none")
  let audioEl = null;
  let audioCtx = null;
  let masterGain = null;
  let decodedExcerptBuffer = null;
  let loopSchedulerTimer = null;
  let activeBufferNodes = [];
  let audioStatusMsg = 'Built-in 2-Min Seamless Excerpt (1.85 MB lossless AAC-LC)';
  let audioBusy = false;

  function resolveDefaultAudioUrl() {
    if (global.STUDYVAULT_AUDIO_URL) return global.STUDYVAULT_AUDIO_URL;
    const path = location.pathname.replace(/\\/g, '/');
    if (path.includes('/subjects/')) return '../../assets/audio/white-noise-excerpt.m4a';
    return './assets/audio/white-noise-excerpt.m4a';
  }

  function ensureAudioEl() {
    if (!audioEl) {
      audioEl = document.createElement('audio');
      audioEl.preload = 'none';
      audioEl.loop = true;
      audioEl.crossOrigin = 'anonymous';
    }
    return audioEl;
  }

  function stopAudioNodes() {
    if (loopSchedulerTimer) {
      clearInterval(loopSchedulerTimer);
      loopSchedulerTimer = null;
    }
    activeBufferNodes.forEach(({ src }) => {
      try { src.stop(); } catch (e) {}
    });
    activeBufferNodes = [];
    if (audioEl) {
      try { audioEl.pause(); } catch (e) {}
      if (focusState.sourceKind !== 'local') {
        try { audioEl.removeAttribute('src'); audioEl.load(); } catch (e) {}
      }
    }
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend().catch(() => {});
    }
  }

  async function startSeamlessWebAudioLoop(url) {
    const AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return false;
    if (!audioCtx) {
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = focusState.volume;
      masterGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    if (!decodedExcerptBuffer) {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Audio fetch HTTP ' + resp.status);
      const ab = await resp.arrayBuffer();
      decodedExcerptBuffer = await audioCtx.decodeAudioData(ab);
    }
    const buf = decodedExcerptBuffer;
    const dur = Math.max(8, buf.duration);
    // Skip first 0.5s & last 0.5s just in case, crossfade cleanly over 1.8s
    const startOffset = Math.min(1.5, dur * 0.05);
    const playLen = dur - startOffset - 0.5;
    const xfade = 1.8;
    let nextStartTime = audioCtx.currentTime + 0.04;

    function scheduleGrain(when) {
      if (!focusState.soundOn || !audioCtx || !masterGain) return;
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(1.0, when + xfade);
      g.gain.setValueAtTime(1.0, Math.max(when + xfade, when + playLen - xfade));
      g.gain.linearRampToValueAtTime(0.0001, when + playLen);
      src.connect(g);
      g.connect(masterGain);
      src.start(when, startOffset, playLen);
      activeBufferNodes.push({ src, g, end: when + playLen });
      nextStartTime = when + (playLen - xfade);
    }

    scheduleGrain(nextStartTime);
    loopSchedulerTimer = setInterval(() => {
      if (!focusState.soundOn || !audioCtx) return;
      activeBufferNodes = activeBufferNodes.filter(n => n.end > audioCtx.currentTime - 1);
      while (nextStartTime < audioCtx.currentTime + 4.0) {
        scheduleGrain(nextStartTime);
      }
    }, 800);
    return true;
  }

  async function turnSoundOn() {
    if (audioBusy) return;
    audioBusy = true;
    focusState.soundOn = true;
    updateAudioUi();
    try {
      if (focusState.sourceKind === 'local' && focusState.localObjectUrl) {
        const el = ensureAudioEl();
        el.src = focusState.localObjectUrl;
        el.volume = focusState.volume;
        await el.play();
        audioStatusMsg = `Playing Local Master (${focusState.localFileName})`;
      } else if (focusState.sourceKind === 'url' && focusState.customUrl) {
        const el = ensureAudioEl();
        el.src = focusState.customUrl;
        el.volume = focusState.volume;
        await el.play();
        audioStatusMsg = 'Streaming External Master Audio (HTTP Byte-Range)';
      } else {
        const url = resolveDefaultAudioUrl();
        try {
          await startSeamlessWebAudioLoop(url);
          audioStatusMsg = 'Playing Seamless Loop (1.85 MB lossless AAC excerpt)';
        } catch (webAudioErr) {
          // Fallback progressive <audio> only for same lossless excerpt file
          const el = ensureAudioEl();
          el.src = url;
          el.volume = focusState.volume;
          await el.play();
          audioStatusMsg = 'Playing White-Noise Excerpt (progressive stream)';
        }
      }
    } catch (err) {
      focusState.soundOn = false;
      audioStatusMsg = 'Select your local 10h MP3/MP4 or open via Study Vault HTTPS to stream the white-noise excerpt.';
    } finally {
      audioBusy = false;
      updateAudioUi();
    }
  }

  function turnSoundOff() {
    focusState.soundOn = false;
    stopAudioNodes();
    updateAudioUi();
  }

  function toggleSound() {
    if (focusState.soundOn) turnSoundOff();
    else turnSoundOn();
  }

  function setVolume(vol) {
    focusState.volume = Math.min(1, Math.max(0, Number(vol) || 0));
    if (masterGain && audioCtx) {
      masterGain.gain.setTargetAtTime(focusState.volume, audioCtx.currentTime, 0.04);
    }
    if (audioEl) audioEl.volume = focusState.volume;
    if (S) S.update({ soundVolume: focusState.volume }, { silent: true });
    updateAudioUi();
  }

  // ==================== BACKGROUND ASSETS RESOLVER ====================
  function resolveForestAsset(name) {
    if (name === 'sanctuary' && global.STUDYVAULT_FOREST_SANCTUARY) return global.STUDYVAULT_FOREST_SANCTUARY;
    if (name === 'canopy' && global.STUDYVAULT_FOREST_CANOPY) return global.STUDYVAULT_FOREST_CANOPY;
    const p = location.pathname.replace(/\\/g, '/');
    const prefix = p.includes('/subjects/') ? '../../' : './';
    return `${prefix}assets/images/forest/${name}.jpg`;
  }

  // ==================== MODAL + HUD DOM ====================
  let modalEl = null;
  let hudEl = null;
  let pagePillEl = null;
  let completeEl = null;

  function ensureForestDom() {
    if (modalEl) return;

    // 1. Opening Forest Sanctuary Modal
    modalEl = document.createElement('div');
    modalEl.className = 'sv-forest-backdrop';
    modalEl.id = 'svForestModal';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-label', 'Forest Focus Sanctuary');
    modalEl.hidden = true;

    const tickMarks = Array.from({ length: 24 }, (_, idx) => {
      const deg = idx * 15;
      return `<line x1="100" y1="8" x2="100" y2="${idx % 6 === 0 ? 16 : 12}" stroke="rgba(196,228,176,${idx % 6 === 0 ? 0.65 : 0.25})" stroke-width="${idx % 6 === 0 ? 2 : 1.2}" transform="rotate(${deg} 100 100)"/>`;
    }).join('');

    modalEl.innerHTML = `
      <div class="sv-forest-modal">
        <div class="sv-forest-bg" id="svForestBgImg"></div>
        <div class="sv-forest-canopy-tint"></div>
        <div class="sv-forest-branches">${HANGING_BRANCHES_SVG}</div>
        <div class="sv-forest-inner">
          <div class="sv-forest-head">
            <div>
              <div class="sv-forest-kicker">Quiet Sanctuary · Distraction-Free Study</div>
              <h2 class="sv-forest-title">Enter Forest Focus</h2>
            </div>
            <button type="button" class="sv-forest-close" id="svForestCloseBtn" aria-label="Close focus setup">✕</button>
          </div>

          <div class="sv-forest-modes">
            <button type="button" class="sv-f-mode-card active" data-sv-fmode="timed">
              <span class="sv-f-mode-title">1. Timed Focus</span>
              <span class="sv-f-mode-sub">Apple-Watch dial with circular progress ring &amp; calm completion</span>
            </button>
            <button type="button" class="sv-f-mode-card" data-sv-fmode="open">
              <span class="sv-f-mode-title">2. Open-Ended Focus</span>
              <span class="sv-f-mode-sub">No countdown pressure · Pure flow reading with elapsed tracker</span>
            </button>
          </div>

          <div class="sv-forest-grid">
            <!-- Timer Picker -->
            <div class="sv-f-glass" id="svTimerPickerBox">
              <div class="sv-watch-wrap">
                <div class="sv-watch-col-steps">
                  <button type="button" class="sv-watch-step" id="svStepMinus5" aria-label="Decrease 5 minutes">−5m</button>
                  <button type="button" class="sv-watch-step" id="svStepMinus1" aria-label="Decrease 1 minute">−1m</button>
                </div>
                <div class="sv-watch-dial">
                  <svg viewBox="0 0 200 200" aria-hidden="true">
                    <circle cx="100" cy="100" r="82" fill="rgba(8,20,13,0.48)" stroke="rgba(166,214,155,0.22)" stroke-width="10"/>
                    ${tickMarks}
                    <circle id="svWatchArc" cx="100" cy="100" r="82" fill="none" stroke="#8AD986" stroke-width="10" stroke-linecap="round" stroke-dasharray="515.22" stroke-dashoffset="0"/>
                  </svg>
                  <div class="sv-watch-center">
                    <div class="sv-watch-mins" id="svWatchMins">25</div>
                    <div class="sv-watch-unit" id="svWatchUnit">MINUTES</div>
                  </div>
                </div>
                <div class="sv-watch-col-steps">
                  <button type="button" class="sv-watch-step" id="svStepPlus5" aria-label="Increase 5 minutes">+5m</button>
                  <button type="button" class="sv-watch-step" id="svStepPlus1" aria-label="Increase 1 minute">+1m</button>
                </div>
              </div>
              <div class="sv-preset-row" id="svPresetRow">
                ${TIMER_PRESETS.map(m => `<button type="button" class="sv-preset-btn" data-sv-min="${m}">${m}m</button>`).join('')}
              </div>
              <div class="sv-custom-min-row">
                <label for="svCustomMinInp">Custom duration:</label>
                <input type="number" class="sv-custom-min-inp" id="svCustomMinInp" min="1" max="180" value="25"> min
              </div>
            </div>

            <!-- White-Noise Sound Control (Independent, Default OFF) -->
            <div class="sv-f-glass">
              <div>
                <div style="font-size:12px;font-weight:800;color:#C4E3BD;margin-bottom:8px;">WHITE-NOISE SANCTUARY AUDIO (OPTIONAL)</div>
                <button type="button" class="sv-sound-toggle-btn" id="svModalSoundBtn">
                  <span id="svModalSoundLabel">🔇 Sound: OFF</span>
                  <span id="svModalSoundPill" style="font-size:11px;opacity:0.85;">Click to Enable</span>
                </button>
                <div style="display:flex;align-items:center;gap:10px;margin-top:10px;">
                  <span style="font-size:11.5px;color:#B4C9B1;">Volume</span>
                  <input type="range" id="svModalVolRange" min="0" max="1" step="0.05" value="0.55" style="flex:1;accent-color:#8AD986;">
                  <span id="svModalVolReadout" style="font-size:11.5px;font-weight:700;min-width:34px;text-align:right;">55%</span>
                </div>
                <div class="sv-audio-src-note" id="svAudioSrcNote">${audioStatusMsg}</div>
              </div>
              <div class="sv-audio-file-row">
                <label class="sv-audio-mini-btn" style="display:inline-flex;align-items:center;cursor:pointer;">
                  Select Local 10h File (555 MB)
                  <input type="file" id="svLocalAudioInput" accept="audio/*,.mp3,.m4a,.mp4" style="display:none;">
                </label>
                <button type="button" class="sv-audio-mini-btn" id="svBtnStreamUrl">Stream HTTPS URL</button>
                <button type="button" class="sv-audio-mini-btn" id="svBtnUseExcerpt">Use Excerpt</button>
              </div>
            </div>
          </div>

          <div class="sv-forest-start-row">
            <span style="font-size:11.5px;color:#B8CDB6;">Hides toolbars &amp; distractions · Preserves exact page position · Never autoplays sound</span>
            <button type="button" class="sv-forest-begin" id="svBtnBeginFocus">Begin Forest Focus →</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    const bg = modalEl.querySelector('#svForestBgImg');
    if (bg) bg.style.backgroundImage = `url("${resolveForestAsset('sanctuary')}")`;

    // 2. Active Focus HUD + Page Counter + Completion Sanctuary
    hudEl = document.createElement('div');
    hudEl.className = 'sv-focus-hud';
    hudEl.id = 'svFocusHud';
    hudEl.hidden = true;
    hudEl.innerHTML = `
      <span class="sv-hud-timer" id="svHudTimer">25:00</span>
      <button type="button" class="sv-hud-btn" id="svHudPauseBtn">⏸ Pause</button>
      <button type="button" class="sv-hud-btn" id="svHudResetBtn">↺ Reset</button>
      <button type="button" class="sv-hud-btn" id="svHudSoundBtn">🔇 Sound OFF</button>
      <button type="button" class="sv-hud-btn" id="svHudExitBtn">✕ Exit</button>
    `;
    document.body.appendChild(hudEl);

    pagePillEl = document.createElement('div');
    pagePillEl.className = 'sv-focus-page-pill';
    pagePillEl.id = 'svFocusPagePill';
    pagePillEl.hidden = true;
    document.body.appendChild(pagePillEl);

    completeEl = document.createElement('div');
    completeEl.className = 'sv-complete-card';
    completeEl.id = 'svForestCompleteModal';
    completeEl.hidden = true;
    completeEl.innerHTML = `
      <div class="sv-complete-inner">
        <div class="sv-complete-ring">🌿</div>
        <h3 style="margin:0 0 6px;font-family:'DM Serif Display',serif;font-size:24px;font-weight:400;">Focus Session Complete</h3>
        <p id="svCompleteMsg" style="margin:0 0 18px;font-size:13.5px;color:#B9CFB8;">Quietly completed your timed focus block.</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="sv-forest-begin" style="min-width:150px;flex:0;" id="svBtnReturnNotes">Return to Notes</button>
          <button type="button" class="sv-hud-btn" style="min-height:44px;padding:0 16px;" id="svBtnAnotherSession">Start Another Session</button>
        </div>
      </div>
    `;
    document.body.appendChild(completeEl);

    // Event bindings
    modalEl.addEventListener('click', (e) => { if (e.target === modalEl) closeModal(); });
    modalEl.querySelector('#svForestCloseBtn').addEventListener('click', closeModal);

    modalEl.querySelectorAll('[data-sv-fmode]').forEach(btn => {
      btn.addEventListener('click', () => {
        focusState.mode = btn.dataset.svFmode;
        if (S) S.update({ focusDefaultMode: focusState.mode }, { silent: true });
        renderModalUi();
      });
    });

    function adjustMins(delta) {
      focusState.selectedMinutes = Math.min(180, Math.max(1, focusState.selectedMinutes + delta));
      focusState.remainingMs = focusState.selectedMinutes * 60 * 1000;
      if (S) S.update({ focusDefaultMinutes: focusState.selectedMinutes }, { silent: true });
      renderModalUi();
    }

    modalEl.querySelector('#svStepMinus5').addEventListener('click', () => adjustMins(-5));
    modalEl.querySelector('#svStepMinus1').addEventListener('click', () => adjustMins(-1));
    modalEl.querySelector('#svStepPlus1').addEventListener('click', () => adjustMins(1));
    modalEl.querySelector('#svStepPlus5').addEventListener('click', () => adjustMins(5));
    modalEl.querySelector('#svCustomMinInp').addEventListener('input', (e) => {
      const v = Math.min(180, Math.max(1, Math.round(Number(e.target.value) || 25)));
      focusState.selectedMinutes = v;
      focusState.remainingMs = v * 60 * 1000;
      renderModalUi();
    });
    modalEl.querySelectorAll('[data-sv-min]').forEach(btn => {
      btn.addEventListener('click', () => {
        focusState.selectedMinutes = Number(btn.dataset.svMin);
        focusState.remainingMs = focusState.selectedMinutes * 60 * 1000;
        if (S) S.update({ focusDefaultMinutes: focusState.selectedMinutes }, { silent: true });
        renderModalUi();
      });
    });

    modalEl.querySelector('#svModalSoundBtn').addEventListener('click', toggleSound);
    modalEl.querySelector('#svModalVolRange').addEventListener('input', (e) => setVolume(e.target.value));
    modalEl.querySelector('#svLocalAudioInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (focusState.localObjectUrl) URL.revokeObjectURL(focusState.localObjectUrl);
      focusState.localObjectUrl = URL.createObjectURL(file);
      focusState.localFileName = file.name;
      focusState.sourceKind = 'local';
      audioStatusMsg = `Selected local file: ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB) · Ready when Sound ON`;
      if (focusState.soundOn) { stopAudioNodes(); turnSoundOn(); }
      else updateAudioUi();
    });
    modalEl.querySelector('#svBtnStreamUrl').addEventListener('click', () => {
      const u = global.prompt('Enter HTTPS URL for remote 10-hour white-noise audio (server must support HTTP Range requests):', focusState.customUrl || '');
      if (u && /^https?:\/\//i.test(u.trim())) {
        focusState.customUrl = u.trim();
        focusState.sourceKind = 'url';
        try { localStorage.setItem(STREAM_URL_KEY, focusState.customUrl); } catch (err) {}
        audioStatusMsg = 'Configured external Byte-Range stream URL (preload=none)';
        if (focusState.soundOn) { stopAudioNodes(); turnSoundOn(); }
        else updateAudioUi();
      }
    });
    modalEl.querySelector('#svBtnUseExcerpt').addEventListener('click', () => {
      focusState.sourceKind = 'excerpt';
      audioStatusMsg = 'Built-in 2-Min Seamless Excerpt (1.85 MB lossless AAC-LC)';
      if (focusState.soundOn) { stopAudioNodes(); turnSoundOn(); }
      else updateAudioUi();
    });

    modalEl.querySelector('#svBtnBeginFocus').addEventListener('click', startSession);

    hudEl.querySelector('#svHudPauseBtn').addEventListener('click', togglePause);
    hudEl.querySelector('#svHudResetBtn').addEventListener('click', resetTimer);
    hudEl.querySelector('#svHudSoundBtn').addEventListener('click', toggleSound);
    hudEl.querySelector('#svHudExitBtn').addEventListener('click', exitFocus);

    completeEl.querySelector('#svBtnReturnNotes').addEventListener('click', () => {
      completeEl.hidden = true;
      exitFocus();
    });
    completeEl.querySelector('#svBtnAnotherSession').addEventListener('click', () => {
      completeEl.hidden = true;
      open();
    });

    document.addEventListener('visibilitychange', () => {
      if (focusState.active && !document.hidden) tickTimerFrame();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (modalEl && !modalEl.hidden) { closeModal(); e.stopPropagation(); }
        else if (completeEl && !completeEl.hidden) { completeEl.hidden = true; exitFocus(); e.stopPropagation(); }
      }
    });
  }

  function renderModalUi() {
    if (!modalEl) return;
    modalEl.querySelectorAll('[data-sv-fmode]').forEach(b => {
      b.classList.toggle('active', b.dataset.svFmode === focusState.mode);
    });
    const isTimed = focusState.mode === 'timed';
    const picker = modalEl.querySelector('#svTimerPickerBox');
    if (picker) picker.style.opacity = isTimed ? '1' : '0.45';
    ['#svStepMinus5', '#svStepMinus1', '#svStepPlus1', '#svStepPlus5', '#svCustomMinInp'].forEach(sel => {
      const node = modalEl.querySelector(sel);
      if (node) node.disabled = !isTimed;
    });
    const minsEl = modalEl.querySelector('#svWatchMins');
    const unitEl = modalEl.querySelector('#svWatchUnit');
    const arcEl = modalEl.querySelector('#svWatchArc');
    const cinp = modalEl.querySelector('#svCustomMinInp');
    if (minsEl) minsEl.textContent = isTimed ? String(focusState.selectedMinutes) : '∞';
    if (unitEl) unitEl.textContent = isTimed ? 'MINUTES' : 'OPEN-ENDED';
    if (cinp && document.activeElement !== cinp) cinp.value = String(focusState.selectedMinutes);
    if (arcEl) {
      const frac = isTimed ? Math.min(1, focusState.selectedMinutes / 90) : 1;
      const circ = 515.22;
      arcEl.style.strokeDashoffset = String(circ * (1 - frac));
    }
    modalEl.querySelectorAll('[data-sv-min]').forEach(b => {
      b.disabled = !isTimed;
      b.classList.toggle('active', isTimed && Number(b.dataset.svMin) === focusState.selectedMinutes);
    });
    updateAudioUi();
  }

  function updateAudioUi() {
    if (!modalEl) return;
    const btn = modalEl.querySelector('#svModalSoundBtn');
    const lbl = modalEl.querySelector('#svModalSoundLabel');
    const pill = modalEl.querySelector('#svModalSoundPill');
    const note = modalEl.querySelector('#svAudioSrcNote');
    const volR = modalEl.querySelector('#svModalVolRange');
    const volT = modalEl.querySelector('#svModalVolReadout');
    if (btn) btn.classList.toggle('on', focusState.soundOn);
    if (lbl) lbl.textContent = focusState.soundOn ? '🔊 White Noise: ON' : '🔇 Sound: OFF';
    if (pill) pill.textContent = focusState.soundOn ? 'Playing cleanly' : 'Click to Enable';
    if (note) note.textContent = audioStatusMsg;
    if (volR) volR.value = String(focusState.volume);
    if (volT) volT.textContent = Math.round(focusState.volume * 100) + '%';

    const hSound = hudEl?.querySelector('#svHudSoundBtn');
    if (hSound) {
      hSound.classList.toggle('sound-on', focusState.soundOn);
      hSound.textContent = focusState.soundOn ? '🔊 Sound ON' : '🔇 Sound OFF';
    }
  }

  function fmtMs(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function updateFocusPageIndicator() {
    if (!pagePillEl || !focusState.active) return;
    if (document.body.classList.contains('book-mode-active')) {
      const bs = document.getElementById('bookStatusText')?.textContent || document.getElementById('svBookStatusText')?.textContent || '';
      pagePillEl.textContent = bs || 'Book Focus';
      pagePillEl.hidden = !bs;
    } else {
      const h = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.round(Math.min(100, Math.max(0, (window.scrollY / h) * 100)));
      pagePillEl.textContent = `Reading · ${pct}%`;
      pagePillEl.hidden = false;
    }
  }

  function tickTimerFrame() {
    if (!focusState.active) return;
    const tEl = hudEl?.querySelector('#svHudTimer');
    const pBtn = hudEl?.querySelector('#svHudPauseBtn');
    updateFocusPageIndicator();

    if (focusState.mode === 'timed') {
      if (focusState.running && !focusState.paused) {
        const rem = Math.max(0, focusState.endTimeMs - Date.now());
        focusState.remainingMs = rem;
        if (tEl) tEl.textContent = fmtMs(rem);
        if (rem <= 0) {
          focusState.running = false;
          focusState.paused = false;
          onSessionCompleted();
          return;
        }
      } else {
        if (tEl) tEl.textContent = fmtMs(focusState.remainingMs);
      }
      if (pBtn) {
        pBtn.style.display = 'inline-flex';
        pBtn.textContent = focusState.paused ? '▶ Resume' : '⏸ Pause';
      }
    } else {
      const elapsed = focusState.paused
        ? focusState.elapsedAccumMs
        : focusState.elapsedAccumMs + (Date.now() - focusState.elapsedStartMs);
      if (tEl) tEl.textContent = '⏱ ' + fmtMs(elapsed);
      if (pBtn) {
        pBtn.style.display = 'inline-flex';
        pBtn.textContent = focusState.paused ? '▶ Resume' : '⏸ Pause';
      }
    }
  }

  function startTicker() {
    if (focusState.rafId) clearInterval(focusState.rafId);
    tickTimerFrame();
    focusState.rafId = setInterval(tickTimerFrame, 450);
  }

  function startSession() {
    closeModal();
    focusState.active = true;
    focusState.paused = false;
    focusState.running = true;
    if (focusState.mode === 'timed') {
      if (focusState.remainingMs <= 1000) {
        focusState.remainingMs = focusState.selectedMinutes * 60 * 1000;
      }
      focusState.endTimeMs = Date.now() + focusState.remainingMs;
    } else {
      focusState.elapsedStartMs = Date.now();
    }

    document.documentElement.setAttribute('data-sv-focus', 'active');
    document.body.setAttribute('data-focus', 'true');
    if (hudEl) hudEl.hidden = false;
    updateAudioUi();
    startTicker();

    if (typeof global.scheduleBookRepaginate === 'function') global.scheduleBookRepaginate();
    try {
      if (document.fullscreenEnabled && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } catch (e) {}
  }

  function togglePause() {
    if (!focusState.active) return;
    if (focusState.paused) {
      focusState.paused = false;
      focusState.running = true;
      if (focusState.mode === 'timed') {
        focusState.endTimeMs = Date.now() + focusState.remainingMs;
      } else {
        focusState.elapsedStartMs = Date.now();
      }
    } else {
      focusState.paused = true;
      focusState.running = false;
      if (focusState.mode === 'timed') {
        focusState.remainingMs = Math.max(0, focusState.endTimeMs - Date.now());
      } else {
        focusState.elapsedAccumMs += (Date.now() - focusState.elapsedStartMs);
      }
    }
    tickTimerFrame();
  }

  function resetTimer() {
    focusState.paused = false;
    focusState.running = true;
    if (focusState.mode === 'timed') {
      focusState.remainingMs = focusState.selectedMinutes * 60 * 1000;
      focusState.endTimeMs = Date.now() + focusState.remainingMs;
    } else {
      focusState.elapsedAccumMs = 0;
      focusState.elapsedStartMs = Date.now();
    }
    tickTimerFrame();
  }

  function onSessionCompleted() {
    if (focusState.rafId) {
      clearInterval(focusState.rafId);
      focusState.rafId = null;
    }
    if (completeEl) {
      const m = completeEl.querySelector('#svCompleteMsg');
      if (m) m.textContent = `Completed ${focusState.selectedMinutes} minutes in quiet forest focus.`;
      completeEl.hidden = false;
    }
  }

  function exitFocus() {
    if (focusState.paused === false && focusState.running) {
      if (focusState.mode === 'timed') focusState.remainingMs = Math.max(0, focusState.endTimeMs - Date.now());
      else focusState.elapsedAccumMs += (Date.now() - focusState.elapsedStartMs);
    }
    focusState.active = false;
    focusState.running = false;
    if (focusState.rafId) { clearInterval(focusState.rafId); focusState.rafId = null; }
    document.documentElement.removeAttribute('data-sv-focus');
    document.body.removeAttribute('data-focus');
    if (hudEl) hudEl.hidden = true;
    if (pagePillEl) pagePillEl.hidden = true;
    try {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    } catch (e) {}
    if (typeof global.scheduleBookRepaginate === 'function') global.scheduleBookRepaginate();
  }

  function open() {
    ensureForestDom();
    if (focusState.active) {
      // Preserve timer state cleanly while exiting back to notes or reopening popup
      exitFocus();
    }
    renderModalUi();
    modalEl.hidden = false;
  }

  function closeModal() {
    if (modalEl) modalEl.hidden = true;
  }

  global.StudyVaultForest = {
    open,
    closeModal,
    startSession,
    exitFocus,
    togglePause,
    resetTimer,
    toggleSound,
    turnSoundOn,
    turnSoundOff,
    setVolume,
    getState: () => ({ ...focusState, audioStatusMsg })
  };
})(window);
