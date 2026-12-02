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
    completed: false,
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

          <div class="sv-session-status" id="svSessionStatus" hidden><span id="svSessionText"></span><button type="button" class="sv-audio-mini-btn" id="svSessionReset">Reset timer</button></div>
          <div class="sv-forest-start-row">
            <span style="font-size:11.5px;color:#B8CDB6;">Only your pages stay on screen. Leave with Esc, the back gesture, or a one-second two-finger hold.</span>
            <button type="button" class="sv-forest-begin" id="svBtnBeginFocus">Begin Forest Focus →</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    const bg = modalEl.querySelector('#svForestBgImg');
    if (bg) bg.style.backgroundImage = `url("${resolveForestAsset('sanctuary')}")`;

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
    modalEl.querySelector('#svSessionReset').addEventListener('click', resetTimer);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalEl && !modalEl.hidden) { closeModal(); e.stopImmediatePropagation(); }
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
    updateSessionStatus();
    updateAudioUi();
  }

  function updateSessionStatus() {
    const box = modalEl?.querySelector('#svSessionStatus');
    if (!box) return;
    const timed = focusState.mode === 'timed';
    const partial = timed ? (!focusState.completed && focusState.remainingMs < focusState.selectedMinutes * 60 * 1000 - 500) : focusState.elapsedAccumMs > 500;
    box.hidden = !(partial || (timed && focusState.completed));
    modalEl.querySelector('#svSessionText').textContent = timed && focusState.completed
      ? 'Your last timed session finished.'
      : (timed ? `Session paused with ${fmtMs(focusState.remainingMs)} left.` : `Open session paused at ${fmtMs(focusState.elapsedAccumMs)}.`);
    modalEl.querySelector('#svBtnBeginFocus').textContent = partial ? 'Resume Forest Focus →' : 'Begin Forest Focus →';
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
  }

  function fmtMs(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // ---------------- the session runs unseen: nothing is drawn over the pages until it finishes ----------------
  let edgeEl = null, leaveEl = null, deadlineTimer = null, hadFullscreen = false;

  function emit(phase) { global.dispatchEvent(new CustomEvent('studyvault:focus', { detail: { phase } })); }

  function ensureFocusDom() {
    if (edgeEl) return;
    edgeEl = document.createElement('div');
    edgeEl.id = 'svFocusEdge';
    edgeEl.setAttribute('role', 'status');
    edgeEl.hidden = true;
    leaveEl = document.createElement('button');
    leaveEl.type = 'button';
    leaveEl.id = 'svFocusLeave';
    leaveEl.className = 'sv-sr';
    leaveEl.textContent = 'Leave Focus Mode';
    leaveEl.hidden = true;
    leaveEl.addEventListener('click', exitFocus);
    document.body.append(edgeEl, leaveEl);
  }

  // Hide everything that is not on the path to the reading content, whatever the subject's layout.
  function isolate() {
    const target = document.body.classList.contains('book-mode-active')
      ? document.getElementById('svReaderRoot')
      : document.querySelector('#journalReader .reader-inner, #journal-content .reading-canvas, #mainContent .reading-column, .reading-canvas, .reading-column, .reader-inner, main');
    if (!target) return;
    for (let node = target; node && node !== document.body; node = node.parentElement) {
      node.setAttribute('data-svf-path', '');
      Array.from(node.parentElement.children).forEach(sib => {
        if (sib !== node && !sib.matches('script, style, link, template, #svFocusEdge, #svFocusLeave, #svImageViewer')) sib.setAttribute('data-svf-hide', '');
      });
    }
    if (target.id === 'svReaderRoot') target.removeAttribute('data-svf-path');
  }
  function deisolate() {
    document.querySelectorAll('[data-svf-hide]').forEach(n => n.removeAttribute('data-svf-hide'));
    document.querySelectorAll('[data-svf-path]').forEach(n => n.removeAttribute('data-svf-path'));
  }

  // Wall-clock based: throttled or sleeping tabs cannot make the session drift.
  function remainingNow() { return focusState.running && !focusState.paused ? Math.max(0, focusState.endTimeMs - Date.now()) : focusState.remainingMs; }
  function tickTimerFrame() {
    if (!focusState.active || focusState.mode !== 'timed' || !focusState.running || focusState.paused) return;
    focusState.remainingMs = Math.max(0, focusState.endTimeMs - Date.now());
    if (focusState.remainingMs <= 0) onSessionCompleted();
  }
  function stopTicker() {
    clearInterval(focusState.rafId); clearTimeout(deadlineTimer);
    focusState.rafId = null; deadlineTimer = null;
  }
  function startTicker() {
    stopTicker();
    if (focusState.mode !== 'timed') return;
    focusState.rafId = setInterval(tickTimerFrame, 1000);
    deadlineTimer = setTimeout(tickTimerFrame, Math.max(0, focusState.endTimeMs - Date.now()) + 30);
    tickTimerFrame();
  }

  function enterFullscreen() {
    try {
      if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen?.().then(() => { hadFullscreen = true; }).catch(() => {});
      else if (document.fullscreenElement) hadFullscreen = true;
    } catch (e) {}
  }

  function startSession() {
    closeModal();
    ensureFocusDom();
    const full = focusState.selectedMinutes * 60 * 1000;
    if (focusState.completed) { focusState.completed = false; focusState.remainingMs = full; }
    focusState.active = true;
    focusState.paused = false;
    focusState.running = true;
    if (focusState.mode === 'timed') {
      if (focusState.remainingMs <= 1000) focusState.remainingMs = full;
      focusState.endTimeMs = Date.now() + focusState.remainingMs;
    } else {
      focusState.elapsedStartMs = Date.now();
    }
    emit('before-enter');
    document.documentElement.setAttribute('data-sv-focus', 'active');
    document.body.setAttribute('data-focus', 'true');
    isolate();
    leaveEl.hidden = false;
    edgeEl.hidden = true;
    startTicker();
    enterFullscreen();
    emit('after-enter');
    try { document.activeElement?.blur?.(); } catch (e) {}
  }

  function togglePause() {
    if (!focusState.active || focusState.completed) return;
    if (focusState.paused) {
      focusState.paused = false; focusState.running = true;
      if (focusState.mode === 'timed') focusState.endTimeMs = Date.now() + focusState.remainingMs;
      else focusState.elapsedStartMs = Date.now();
      startTicker();
    } else {
      if (focusState.mode === 'timed') focusState.remainingMs = remainingNow();
      else focusState.elapsedAccumMs += Date.now() - focusState.elapsedStartMs;
      focusState.paused = true; focusState.running = false;
      stopTicker();
    }
  }

  function resetTimer() {
    focusState.completed = false;
    focusState.paused = false;
    focusState.remainingMs = focusState.selectedMinutes * 60 * 1000;
    focusState.elapsedAccumMs = 0;
    if (focusState.active) {
      focusState.running = true;
      focusState.endTimeMs = Date.now() + focusState.remainingMs;
      focusState.elapsedStartMs = Date.now();
      if (edgeEl) edgeEl.hidden = true;
      startTicker();
    }
    renderModalUi();
  }

  // No dialog and no sound: only the green edge, which stays until Focus Mode is left.
  function onSessionCompleted() {
    stopTicker();
    focusState.running = false;
    focusState.completed = true;
    focusState.remainingMs = 0;
    edgeEl.hidden = false;
    edgeEl.textContent = '';
    const note = document.createElement('span');
    note.className = 'sv-sr';
    note.textContent = 'Focus session complete.';
    edgeEl.appendChild(note);
  }

  function exitFocus() {
    if (!focusState.active) return;
    tickTimerFrame();
    if (!focusState.paused && focusState.running) {
      if (focusState.mode === 'timed') focusState.remainingMs = remainingNow();
      else focusState.elapsedAccumMs += Date.now() - focusState.elapsedStartMs;
    }
    emit('before-exit');
    focusState.active = false;
    focusState.running = false;
    focusState.paused = false;
    hadFullscreen = false;
    stopTicker();
    deisolate();
    document.documentElement.removeAttribute('data-sv-focus');
    document.body.removeAttribute('data-focus');
    if (edgeEl) edgeEl.hidden = true;
    if (leaveEl) leaveEl.hidden = true;
    try { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); } catch (e) {}
    emit('after-exit');
  }

  ['visibilitychange', 'pageshow', 'focus'].forEach(type => {
    (type === 'visibilitychange' ? document : global).addEventListener(type, () => { if (!document.hidden) tickTimerFrame(); });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && focusState.active && !global.StudyVaultViewer?.isOpen() && (!modalEl || modalEl.hidden)) exitFocus();
  });
  // Leaving fullscreen (the Android back gesture does this) leaves Focus Mode. A screen lock or app switch does not.
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement || !focusState.active || !hadFullscreen) return;
    setTimeout(() => {
      if (!focusState.active || document.fullscreenElement) return;
      if (document.hidden) hadFullscreen = false; else exitFocus();
    }, 350);
  });
  document.addEventListener('pointerup', () => { if (focusState.active && !document.fullscreenElement && !hadFullscreen && focusState.reenter) { focusState.reenter = false; enterFullscreen(); } }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden && focusState.active) focusState.reenter = true; });

  // The finger that asked to leave is still down: its release must not press whatever reappears under it.
  function swallowRelease() {
    const eat = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    document.addEventListener('click', eat, true);
    const lift = () => { document.removeEventListener('pointerup', lift, true); setTimeout(() => document.removeEventListener('click', eat, true), 420); };
    document.addEventListener('pointerup', lift, true);
    setTimeout(lift, 5000);
  }

  // Hidden way out for touch: rest two fingers on the page, or hold the top-right corner, for a second.
  const held = new Map();
  let holdTimer = null;
  const dropHold = () => { clearTimeout(holdTimer); holdTimer = null; };
  document.addEventListener('pointerdown', e => {
    if (!focusState.active || global.StudyVaultViewer?.isOpen()) return;
    held.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dropHold();
    const corner = held.size === 1 && e.clientX > global.innerWidth - 56 && e.clientY < 56;
    if (corner || (held.size === 2 && e.pointerType === 'touch')) holdTimer = setTimeout(() => { held.clear(); swallowRelease(); exitFocus(); }, corner ? 1200 : 900);
  }, true);
  document.addEventListener('pointermove', e => { const p = held.get(e.pointerId); if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 22) dropHold(); }, true);
  ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, e => { held.delete(e.pointerId); dropHold(); }, true));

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
    getState: () => ({ ...focusState, remainingMs: focusState.mode === 'timed' && focusState.active ? remainingNow() : focusState.remainingMs, audioStatusMsg })
  };
})(window);
