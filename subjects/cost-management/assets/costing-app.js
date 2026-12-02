(function () {
  "use strict";

  const DATA = window.JOURNAL_STUDY_DATA;
  const TOC_DATA = window.JOURNAL_TOC_DATA;
  const STORAGE_KEY = "exec_costing_journal_v1";

  const defaultState = {
    theme: "ivory",
    focus: false,
    fontSize: 18,
    lineHeight: 1.72,
    scrollY: 0,
    chapter: 1,
    sectionId: "",
    // Leitner boxes: { [cardId]: { box: 1..5, due: timestamp, lapses: 0 } }
    leitner: {},
    // Formula mastery: { [formulaId]: { attempts: 0, correct: 0 } }
    formulaStats: {},
    // Quiz stats: { [quizId]: { chosen: idx, correct: bool } }
    quizStats: {},
    // Numerical drill stats: { [drillId]: { attempts: 0, solved: bool } }
    drillStats: {}
  };

  let state = loadState();
  let readingSnapshot = null;
  let activeLabTab = "formulas";
  let activeFormulaQ = 0; // 0 = all
  let activeFormulaMode = "sheet"; // sheet | recall | blanks | vars | scenario | numerical | discrim | errdetect
  let activeQuizQ = 1; // 1..6 | mixed | weak
  let activeDrillQ = 0;
  let fcFilterQ = 0;
  let fcCurrentId = null;
  let fcRevealed = false;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return Object.assign({}, defaultState, JSON.parse(raw));
    } catch (e) {}
    return Object.assign({}, defaultState);
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}
  }

  function applyTypographyAndTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    document.body.setAttribute("data-focus", state.focus ? "true" : "false");
    document.documentElement.style.setProperty("--body-size", state.fontSize + "px");
    document.documentElement.style.setProperty("--body-lh", String(state.lineHeight));
    const focusBtn = document.getElementById("btnFocus");
    if (focusBtn) focusBtn.textContent = state.focus ? "Exit Focus" : "Focus Mode";
    const themeBtn = document.getElementById("btnTheme");
    if (themeBtn) themeBtn.textContent = state.theme === "evening" ? "Ivory Theme" : "Evening Theme";
  }

  // Render KaTeX safely on an element
  function renderMath(el) {
    if (window.renderMathInElement && el) {
      try {
        window.renderMathInElement(el, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "\\(", right: "\\)", display: false }
          ],
          throwOnError: false,
          strict: "ignore"
        });
      } catch (e) {}
    }
  }

  // Inline AI Visual V-toggle (collapsed by default)
  window.toggleVisualNote = function (slotId, btn) {
    const panel = document.getElementById("vexp_" + slotId);
    if (!panel) return;
    const isHidden = panel.hasAttribute("hidden");
    if (isHidden) {
      panel.removeAttribute("hidden");
      btn.setAttribute("aria-expanded", "true");
    } else {
      panel.setAttribute("hidden", "");
      btn.setAttribute("aria-expanded", "false");
    }
  };

  // Inline Study Aid hook toggle
  window.toggleInlineHook = function (hid, btn) {
    const body = document.getElementById("hb_" + hid);
    if (!body) return;
    const isHidden = body.hasAttribute("hidden");
    if (isHidden) {
      body.removeAttribute("hidden");
      btn.setAttribute("aria-expanded", "true");
      renderMath(body);
    } else {
      body.setAttribute("hidden", "");
      btn.setAttribute("aria-expanded", "false");
    }
  };

  window.answerInlineHook = function (hid, chosen, ans, btn) {
    const wrap = document.getElementById("hb_" + hid);
    const fb = document.getElementById("hfb_" + hid);
    if (!wrap || !fb) return;
    wrap.querySelectorAll(".quiz-option-btn").forEach((b, idx) => {
      b.classList.remove("correct", "wrong");
      if (idx === ans) b.classList.add("correct");
      else if (idx === chosen) b.classList.add("wrong");
    });
    fb.style.color = chosen === ans ? "var(--fav)" : "var(--adv)";
    fb.textContent = chosen === ans
      ? "Correct! You recalled the core concept."
      : "Not quite — review the highlighted green option above.";
  };

  window.answerInlineQuiz = function (qid, chosen, ans, exp, btn) {
    const fb = document.getElementById("iqfb_" + qid);
    if (!fb) return;
    const parent = btn.parentElement;
    parent.querySelectorAll(".quiz-option-btn").forEach((b, idx) => {
      b.classList.remove("correct", "wrong");
      if (idx === ans) b.classList.add("correct");
      else if (idx === chosen) b.classList.add("wrong");
    });
    fb.style.color = chosen === ans ? "var(--fav)" : "var(--adv)";
    fb.innerHTML = (chosen === ans ? "<strong>Correct!</strong> " : "<strong>Check again:</strong> ") + exp;
  };

  // Reading Context Snapshot & Exact Restoration (Non-Negotiable Section 9)
  function getCurrentVisibleSection() {
    let bestChap = 1;
    const secs = document.querySelectorAll(".chapter-section");
    for (let i = 0; i < secs.length; i++) {
      if (secs[i].getBoundingClientRect().top <= 160) {
        bestChap = Number(secs[i].dataset.q || (i + 1));
      } else {
        break;
      }
    }
    const headings = document.querySelectorAll("#chapter-" + bestChap + " h1, #chapter-" + bestChap + " h2");
    let bestId = "";
    for (let i = 0; i < headings.length; i++) {
      if (headings[i].getBoundingClientRect().top <= 150) {
        bestId = headings[i].id || bestId;
      } else {
        break;
      }
    }
    return { sectionId: bestId, chapter: bestChap };
  }

  function captureReadingSnapshot() {
    const ctx = getCurrentVisibleSection();
    readingSnapshot = {
      scrollY: window.scrollY,
      hash: window.location.hash,
      activeElement: document.activeElement,
      chapter: ctx.chapter,
      sectionId: ctx.sectionId
    };
  }

  function restoreReadingSnapshot() {
    if (!readingSnapshot) return;
    const snap = readingSnapshot;
    document.documentElement.style.overflow = "";
    if (snap.hash !== window.location.hash) {
      try {
        history.replaceState(null, "", snap.hash || (window.location.pathname + window.location.search));
      } catch (e) {}
    }
    window.scrollTo({ top: snap.scrollY, behavior: "instant" });
    if (snap.activeElement && typeof snap.activeElement.focus === "function") {
      try { snap.activeElement.focus({ preventScroll: true }); } catch (e) {}
    }
    readingSnapshot = null;
  }

  // Open / Close Full Memory Lab Overlay (notes stay mounted underneath!)
  window.openLab = function (tabName, chapterFilter) {
    const overlay = document.getElementById("labOverlay");
    if (!overlay) return;
    if (!overlay.classList.contains("open")) {
      captureReadingSnapshot();
      document.documentElement.style.overflow = "hidden";
      overlay.classList.add("open");
      overlay.setAttribute("aria-hidden", "false");
    }
    if (tabName) activeLabTab = tabName;
    if (typeof chapterFilter === "number") {
      activeFormulaQ = chapterFilter;
      activeQuizQ = chapterFilter || 1;
      activeDrillQ = chapterFilter;
      fcFilterQ = chapterFilter;
    }
    renderLab();
  };

  window.closeLab = function () {
    const overlay = document.getElementById("labOverlay");
    if (!overlay || !overlay.classList.contains("open")) return;
    overlay.classList.remove("open");
    overlay.setAttribute("aria-hidden", "true");
    restoreReadingSnapshot();
  };

  // Escape closes overlay
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      const overlay = document.getElementById("labOverlay");
      if (overlay && overlay.classList.contains("open")) {
        e.preventDefault();
        window.closeLab();
      }
    }
  });

  // Navigation helpers
  window.jumpToChapter = function (qNum) {
    const el = document.getElementById("chapter-" + qNum);
    if (el) {
      const y = el.getBoundingClientRect().top + window.scrollY - 76;
      window.scrollTo({ top: y, behavior: "instant" });
      updateActiveNav(qNum, "");
    }
    if (window.innerWidth <= 1120) {
      document.body.classList.remove("sidebar-open-mobile");
    }
  };

  window.jumpToSection = function (secId) {
    const el = document.getElementById(secId);
    if (el) {
      const y = el.getBoundingClientRect().top + window.scrollY - 78;
      window.scrollTo({ top: y, behavior: "instant" });
      try { history.replaceState(null, "", "#" + secId); } catch (e) {}
    }
    if (window.innerWidth <= 1120) {
      document.body.classList.remove("sidebar-open-mobile");
    }
  };

  function updateActiveNav(chap, secId) {
    state.chapter = chap;
    state.sectionId = secId;
    document.querySelectorAll(".chap-nav-btn").forEach(b => {
      const bq = Number(b.dataset.q);
      b.classList.toggle("active", bq === chap);
      const tocEl = document.getElementById("toc-q" + bq);
      if (tocEl) tocEl.style.display = bq === chap ? "block" : "none";
    });
    if (secId) {
      document.querySelectorAll(".toc-link").forEach(a => {
        a.classList.toggle("active", a.getAttribute("href") === "#" + secId);
      });
    }
  }

  // Scroll tracking (progress bar + reading position save)
  let scrollTimer = null;
  window.addEventListener("scroll", function () {
    const docH = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docH > 0 ? Math.min(100, Math.max(0, (window.scrollY / docH) * 100)) : 0;
    const pf = document.getElementById("progressFill");
    if (pf) pf.style.width = pct.toFixed(1) + "%";

    const ctx = getCurrentVisibleSection();
    updateActiveNav(ctx.chapter, ctx.sectionId);

    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      state.scrollY = window.scrollY;
      saveState();
    }, 180);
  }, { passive: true });

  // Sidebar & Theme & Typography Controls
  window.toggleSidebar = function () {
    if (window.innerWidth <= 1120) {
      document.body.classList.toggle("sidebar-open-mobile");
    } else {
      document.body.classList.toggle("sidebar-collapsed");
    }
  };
  window.toggleFocusMode = function () {
    state.focus = !state.focus;
    applyTypographyAndTheme();
    saveState();
  };
  window.toggleTheme = function () {
    state.theme = state.theme === "evening" ? "ivory" : "evening";
    applyTypographyAndTheme();
    saveState();
  };
  window.adjustFont = function (delta) {
    state.fontSize = Math.min(23, Math.max(15, state.fontSize + delta));
    applyTypographyAndTheme();
    saveState();
  };
  window.adjustLineHeight = function (delta) {
    state.lineHeight = Math.min(2.05, Math.max(1.45, Number((state.lineHeight + delta).toFixed(2))));
    applyTypographyAndTheme();
    saveState();
  };

  // ==================== LAB RENDERER ====================
  function renderLab() {
    document.querySelectorAll(".lab-tab").forEach(t => {
      t.classList.toggle("active", t.dataset.tab === activeLabTab);
    });
    const body = document.getElementById("labBody");
    if (!body) return;

    if (activeLabTab === "formulas") renderFormulasTab(body);
    else if (activeLabTab === "flashcards") renderFlashcardsTab(body);
    else if (activeLabTab === "quizzes") renderQuizzesTab(body);
    else if (activeLabTab === "drills") renderDrillsTab(body);
    else if (activeLabTab === "search") renderSearchTab(body);
    else if (activeLabTab === "progress") renderProgressTab(body);

    renderMath(body);
  }

  window.switchLabTab = function (tab) {
    activeLabTab = tab;
    renderLab();
  };

  function qFilterPills(selectedQ, onClickFn) {
    const labels = ["All Q1–Q6", "Q1 Sundaram", "Q2 Vellore", "Q3 Erode", "Q4 Murugan", "Q5 Kaveri", "Q6 Hosur"];
    return '<div class="lab-controls-bar">' + labels.map((lbl, idx) =>
      `<button type="button" class="pill-btn ${selectedQ === idx ? "active" : ""}" onclick="${onClickFn}(${idx})">${lbl}</button>`
    ).join("") + "</div>";
  }

  window.setFormulaQ = function (q) { activeFormulaQ = q; renderLab(); };
  window.setFormulaMode = function (m) { activeFormulaMode = m; renderLab(); };

  function renderFormulasTab(body) {
    const modes = [
      ["sheet", "Formula Sheet"],
      ["recall", "1. Recall"],
      ["blanks", "2. Fill Blanks"],
      ["vars", "3. Variables"],
      ["scenario", "4. Choose Formula"],
      ["numerical", "5. Numerical Apply"],
      ["discrim", "6. Discrimination"],
      ["errdetect", "7. Error Detection"]
    ];
    let html = `<div style="margin-bottom:10px;"><span class="ai-badge">AI STUDY AID — FORMULA MEMORY LAB</span> <span style="font-size:13px;color:var(--muted);margin-left:8px;">${DATA.formulas.length} core formulas organised by original question</span></div>`;
    html += qFilterPills(activeFormulaQ, "setFormulaQ");
    html += `<div class="lab-controls-bar">` + modes.map(([k, lbl]) =>
      `<button type="button" class="pill-btn ${activeFormulaMode === k ? "active" : ""}" onclick="setFormulaMode('${k}')">${lbl}</button>`
    ).join("") + `</div>`;

    const list = DATA.formulas.filter(f => activeFormulaQ === 0 || f.q === activeFormulaQ);

    if (activeFormulaMode === "sheet") {
      html += list.map(f => `
        <div class="formula-lab-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:16px;color:var(--navy);">Q${f.q} · ${f.name}</strong>
            <span style="font-size:12px;font-weight:700;color:var(--burgundy);">Units: ${f.units}</span>
          </div>
          <div class="formula-block-group">
            <div class="formula-panel">${f.latexHtml}</div>
            <div class="pink-memory-trick"><span class="pink-memory-label">&#129504; MEMORY TRICK</span><span class="pink-memory-text">${f.memoryTrick}</span></div>
          </div>
          <p style="margin:6px 0;"><strong>Meaning:</strong> ${f.meaning}</p>
          <p style="margin:6px 0;"><strong>Variables:</strong> ${f.variables.map(v => `<code>${v.sym}</code> (${v.desc})`).join(" · ")}</p>
          <p style="margin:6px 0;"><strong>When to use:</strong> ${f.whenToUse}</p>
          <p style="margin:6px 0;color:var(--adv);"><strong>Common Exam Mistake:</strong> ${f.commonMistake}</p>
          <div style="background:var(--lavender);border:1px solid var(--purple-border);border-radius:8px;padding:8px 12px;margin-top:8px;">
            <span class="ai-badge">AI STUDY AID — EXAM NOTE</span>
            <div style="margin-top:4px;font-size:13.5px;">${f.aiHook}</div>
          </div>
        </div>
      `).join("");
    } else if (activeFormulaMode === "recall") {
      html += list.map(f => `
        <div class="formula-lab-card">
          <strong>Q${f.q} · ${f.name}</strong>
          <p style="margin:6px 0;">${f.meaning} <em>(When: ${f.whenToUse})</em></p>
          <button type="button" class="pill-btn" onclick="this.nextElementSibling.removeAttribute('hidden');this.style.display='none';">Reveal Exact Formula</button>
          <div hidden>
            <div class="formula-block-group">
              <div class="formula-panel">${f.latexHtml}</div>
              <div class="pink-memory-trick"><span class="pink-memory-label">&#129504; MEMORY TRICK</span><span class="pink-memory-text">${f.memoryTrick}</span></div>
            </div>
          </div>
        </div>
      `).join("");
    } else if (activeFormulaMode === "blanks") {
      html += list.map((f, i) => `
        <div class="formula-lab-card">
          <strong>Q${f.q} · ${f.name}</strong>
          <p style="font-size:15.5px;font-weight:600;margin:8px 0;">${f.blank.before} <span style="border-bottom:2px dashed var(--purple);padding:0 12px;color:var(--purple);">[ ? ]</span></p>
          ${f.blank.choices.map((ch, ci) => `<button type="button" class="quiz-option-btn" onclick="checkSimpleMC(this, ${ch === f.blank.ans}, 'fb_bl_${f.id}', 'Answer: ${f.blank.ans.replace(/'/g, "\\'")}')">${ch}</button>`).join("")}
          <div id="fb_bl_${f.id}" style="font-size:13.5px;margin-top:4px;"></div>
        </div>
      `).join("");
    } else if (activeFormulaMode === "vars") {
      html += list.map(f => {
        const v0 = f.variables[0] || { sym: f.name, desc: f.meaning };
        const opts = [v0.desc, "Non-cash depreciation excluded from cash flow", "Total factory indirect floor area", "Actual selling price after discount"];
        return `
          <div class="formula-lab-card">
            <strong>Q${f.q} · ${f.name}</strong>
            <div class="formula-block-group">
              <div class="formula-panel">${f.latexHtml}</div>
              <div class="pink-memory-trick"><span class="pink-memory-label">&#129504; MEMORY TRICK</span><span class="pink-memory-text">${f.memoryTrick}</span></div>
            </div>
            <p>What does <code>${v0.sym}</code> represent, and in what units (<code>${f.units}</code>)?</p>
            ${opts.map((o, idx) => `<button type="button" class="quiz-option-btn" onclick="checkSimpleMC(this, ${idx === 0}, 'fb_vr_${f.id}', '${v0.sym}: ${v0.desc.replace(/'/g, "\\'")}')">${o}</button>`).join("")}
            <div id="fb_vr_${f.id}" style="font-size:13.5px;margin-top:4px;"></div>
          </div>`;
      }).join("");
    } else if (activeFormulaMode === "scenario") {
      html += list.map(f => {
        const distractors = DATA.formulas.filter(x => x.id !== f.id).slice(0, 3).map(x => x.name);
        const all = [f.name, ...distractors];
        return `
          <div class="formula-lab-card">
            <strong>Scenario (Q${f.q}):</strong> ${f.whenToUse}
            <p style="margin:6px 0;color:var(--muted);">${f.meaning}</p>
            ${all.map((nm, idx) => `<button type="button" class="quiz-option-btn" onclick="checkSimpleMC(this, ${idx === 0}, 'fb_sc_${f.id}', 'Use: ${f.name.replace(/'/g, "\\'")}')">${nm}</button>`).join("")}
            <div id="fb_sc_${f.id}" style="font-size:13.5px;margin-top:4px;"></div>
          </div>`;
      }).join("");
    } else if (activeFormulaMode === "numerical") {
      html += list.map(f => `
        <div class="formula-lab-card">
          <strong>Q${f.q} · ${f.name}</strong>
          <p style="margin:8px 0;">${f.num.q}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input type="number" step="any" id="fnum_in_${f.id}" class="search-input" style="max-width:200px;" placeholder="Enter value (${f.num.unit})">
            <button type="button" class="btn-ui btn-purple" onclick="checkFormulaNum('${f.id}', ${f.num.ans}, '${f.num.unit.replace(/'/g, "\\'")}')">Check</button>
            <button type="button" class="pill-btn" onclick="document.getElementById('fnum_h1_${f.id}').removeAttribute('hidden')">Hint 1</button>
            <button type="button" class="pill-btn" onclick="document.getElementById('fnum_h2_${f.id}').removeAttribute('hidden')">Hint 2</button>
          </div>
          <div id="fnum_h1_${f.id}" hidden style="margin-top:8px;font-size:13px;color:var(--purple);"><strong>Hint 1:</strong> ${f.num.h1}</div>
          <div id="fnum_h2_${f.id}" hidden style="margin-top:4px;font-size:13px;color:var(--purple);"><strong>Hint 2:</strong> ${f.num.h2}</div>
          <div id="fnum_fb_${f.id}" style="margin-top:8px;font-weight:700;font-size:14px;"></div>
        </div>
      `).join("");
    } else if (activeFormulaMode === "discrim") {
      html += list.map(f => `
        <div class="formula-lab-card">
          <strong>Q${f.q} · Formula Discrimination — ${f.name}</strong>
          <p style="margin:8px 0;">${f.discrim.prompt}</p>
          ${f.discrim.choices.map((ch, idx) => `<button type="button" class="quiz-option-btn" onclick="checkSimpleMC(this, ${idx === f.discrim.ans}, 'fb_ds_${f.id}', 'Verified rule: ${f.discrim.choices[f.discrim.ans].replace(/'/g, "\\'")}')">${ch}</button>`).join("")}
          <div id="fb_ds_${f.id}" style="font-size:13.5px;margin-top:4px;"></div>
        </div>
      `).join("");
    } else if (activeFormulaMode === "errdetect") {
      html += list.map(f => `
        <div class="formula-lab-card">
          <strong>Q${f.q} · Spot the Exam Mistake — ${f.name}</strong>
          <div style="background:var(--adv-bg);border:1px solid var(--adv);border-radius:8px;padding:10px;margin:8px 0;font-family:monospace;font-size:13.5px;">${f.errDetect.flawed}</div>
          ${f.errDetect.choices.map((ch, idx) => `<button type="button" class="quiz-option-btn" onclick="checkSimpleMC(this, ${idx === f.errDetect.ans}, 'fb_er_${f.id}', 'Diagnosis: ${f.errDetect.choices[f.errDetect.ans].replace(/'/g, "\\'")}')">${ch}</button>`).join("")}
          <div id="fb_er_${f.id}" style="font-size:13.5px;margin-top:4px;"></div>
        </div>
      `).join("");
    }

    body.innerHTML = html;
  }

  window.checkSimpleMC = function (btn, isRight, fbId, msg) {
    const parent = btn.parentElement;
    parent.querySelectorAll(".quiz-option-btn").forEach(b => b.classList.remove("wrong"));
    if (isRight) btn.classList.add("correct");
    else btn.classList.add("wrong");
    const fb = document.getElementById(fbId);
    if (fb) {
      fb.style.color = isRight ? "var(--fav)" : "var(--adv)";
      fb.textContent = (isRight ? "Correct! " : "Try again — ") + (isRight ? msg : "");
    }
  };

  window.checkFormulaNum = function (fid, ans, unit) {
    const inp = document.getElementById("fnum_in_" + fid);
    const fb = document.getElementById("fnum_fb_" + fid);
    if (!inp || !fb) return;
    if (inp.value.trim() === "") {
      fb.style.color = "var(--adv)";
      fb.textContent = "Please enter your calculation before checking.";
      return;
    }
    const val = parseFloat(inp.value);
    const ok = Math.abs(val - ans) <= Math.max(0.05, Math.abs(ans) * 0.01);
    state.formulaStats[fid] = state.formulaStats[fid] || { attempts: 0, correct: 0 };
    state.formulaStats[fid].attempts++;
    if (ok) state.formulaStats[fid].correct++;
    saveState();
    fb.style.color = ok ? "var(--fav)" : "var(--adv)";
    fb.textContent = ok ? `Exact! ${ans} ${unit}` : `Not quite (you entered ${val}). Expected: ${ans} ${unit}. Use Hint 1 or Hint 2 to check your step.`;
  };

  // ==================== LEITNER SPACED REPETITION FLASHCARDS ====================
  window.setFcQ = function (q) { fcFilterQ = q; fcCurrentId = null; fcRevealed = false; renderLab(); };

  function getDueCards() {
    const now = Date.now();
    return DATA.flashcards.filter(c => {
      if (fcFilterQ !== 0 && c.q !== fcFilterQ) return false;
      const st = state.leitner[c.id];
      return !st || st.due <= now;
    });
  }

  window.revealFlashcard = function () { fcRevealed = true; renderLab(); };

  window.rateFlashcard = function (cardId, rating) {
    // 5-Box Leitner Intervals: Box 1 = immediate/10m, Box 2 = 1d, Box 3 = 3d, Box 4 = 7d, Box 5 = 14d
    const cur = state.leitner[cardId] || { box: 1, due: 0, lapses: 0 };
    let nextBox = cur.box;
    let delayMs = 0;
    if (rating === "again") {
      nextBox = 1;
      cur.lapses = (cur.lapses || 0) + 1;
      delayMs = 5 * 60 * 1000; // 5 mins
    } else if (rating === "hard") {
      nextBox = Math.max(1, cur.box);
      delayMs = 12 * 3600 * 1000;
    } else if (rating === "good") {
      nextBox = Math.min(5, cur.box + 1);
      const days = [0, 1, 3, 7, 14][nextBox - 1];
      delayMs = days * 24 * 3600 * 1000;
    } else if (rating === "easy") {
      nextBox = Math.min(5, cur.box + 2);
      const days = [1, 3, 7, 14, 30][nextBox - 1];
      delayMs = days * 24 * 3600 * 1000;
    }
    state.leitner[cardId] = { box: nextBox, due: Date.now() + delayMs, lapses: cur.lapses || 0 };
    saveState();
    fcCurrentId = null;
    fcRevealed = false;
    renderLab();
  };

  function renderFlashcardsTab(body) {
    const due = getDueCards();
    const pool = DATA.flashcards.filter(c => fcFilterQ === 0 || c.q === fcFilterQ);
    if (!fcCurrentId || !pool.some(c => c.id === fcCurrentId)) {
      fcCurrentId = (due[0] || pool[0]).id;
      fcRevealed = false;
    }
    const card = pool.find(c => c.id === fcCurrentId);
    const st = state.leitner[card.id] || { box: 1, lapses: 0 };

    let html = `<div style="margin-bottom:10px;"><span class="ai-badge">AI STUDY AID — LEITNER 5-BOX SPACED REPETITION</span> <span style="font-size:13px;color:var(--muted);margin-left:8px;">Due now: ${due.length} / ${pool.length} cards</span></div>`;
    html += qFilterPills(fcFilterQ, "setFcQ");
    html += `
      <div class="flashcard-stage">
        <div style="font-size:12px;font-weight:700;color:var(--purple);margin-bottom:10px;">QUESTION ${card.q} · ${card.cat.toUpperCase()} · LEITNER BOX ${st.box}/5</div>
        <div style="font-size:20px;font-weight:700;max-width:740px;margin-bottom:16px;">${card.front}</div>
        ${fcRevealed
          ? `<div style="background:var(--cream);border:1px solid var(--border);border-radius:10px;padding:16px 20px;max-width:760px;width:100%;font-size:16px;line-height:1.6;text-align:left;">
               <div>${card.back}</div>
               ${card.formulaHtml ? `<div class="formula-block-group" style="margin-top:12px;"><div class="formula-panel">${card.formulaHtml}</div>${card.memoryTrick ? `<div class="pink-memory-trick"><span class="pink-memory-label">&#129504; MEMORY TRICK</span><span class="pink-memory-text">${card.memoryTrick}</span></div>` : ""}</div>` : ""}
             </div>`
          : `<button type="button" class="btn-ui btn-purple" onclick="revealFlashcard()">Show Answer</button>`}
      </div>`;
    if (fcRevealed) {
      html += `
        <div class="rating-row">
          <button type="button" class="rating-btn" style="background:#A84444;" onclick="rateFlashcard('${card.id}','again')">Again (Box 1)</button>
          <button type="button" class="rating-btn" style="background:#B97729;" onclick="rateFlashcard('${card.id}','hard')">Hard (12h)</button>
          <button type="button" class="rating-btn" style="background:#24734A;" onclick="rateFlashcard('${card.id}','good')">Good (+1 Box)</button>
          <button type="button" class="rating-btn" style="background:#202C3C;" onclick="rateFlashcard('${card.id}','easy')">Easy (+2 Boxes)</button>
        </div>`;
    }
    body.innerHTML = html;
  }

  // ==================== QUIZZES (CHAPTER, MIXED, WEAK-TOPIC) ====================
  window.setQuizQ = function (q) { activeQuizQ = q; renderLab(); };

  window.answerLabQuiz = function (qid, chosen, ans, btn) {
    state.quizStats[qid] = { chosen, correct: chosen === ans };
    saveState();
    renderLab();
  };

  function renderQuizzesTab(body) {
    const filters = [[1, "Q1"], [2, "Q2"], [3, "Q3"], [4, "Q4"], [5, "Q5"], [6, "Q6"], ["mixed", "Mixed Exam"], ["weak", "Weak-Topic Review"]];
    let html = `<div style="margin-bottom:10px;"><span class="ai-badge">AI STUDY AID — VERIFIED EXAM QUIZZES</span> <span style="font-size:13px;color:var(--muted);margin-left:8px;">72 verified questions across all 6 chapters</span></div>`;
    html += `<div class="lab-controls-bar">` + filters.map(([k, lbl]) =>
      `<button type="button" class="pill-btn ${activeQuizQ === k ? "active" : ""}" onclick="setQuizQ(${typeof k === "string" ? `'${k}'` : k})">${lbl}</button>`
    ).join("") + `</div>`;

    let list;
    if (activeQuizQ === "mixed") {
      list = [1, 2, 3, 4, 5, 6].flatMap(q => DATA.quizzes.filter(x => x.q === q).slice(0, 3));
    } else if (activeQuizQ === "weak") {
      list = DATA.quizzes.filter(x => state.quizStats[x.id] && !state.quizStats[x.id].correct);
      if (list.length === 0) {
        html += `<p style="padding:18px;background:var(--fav-bg);border-radius:10px;">No incorrect quiz answers recorded yet! Attempt any chapter quiz or Mixed Exam to build your weak-topic queue.</p>`;
        body.innerHTML = html;
        return;
      }
    } else {
      list = DATA.quizzes.filter(x => x.q === activeQuizQ);
    }

    const done = list.filter(x => state.quizStats[x.id]).length;
    const score = list.filter(x => state.quizStats[x.id] && state.quizStats[x.id].correct).length;
    html += `<div style="margin-bottom:12px;font-weight:700;">Score: ${score} / ${done} answered (${list.length} questions in set)</div>`;

    html += list.map((qz, idx) => {
      const st = state.quizStats[qz.id];
      return `
        <div class="formula-lab-card">
          <div style="font-size:12px;font-weight:700;color:var(--purple);margin-bottom:4px;">Q${qz.q} · ${qz.type}</div>
          <strong>${idx + 1}. ${qz.prompt}</strong>
          <div style="margin-top:8px;">
            ${qz.choices.map((ch, ci) => {
              let cls = "quiz-option-btn";
              if (st) {
                if (ci === qz.ans) cls += " correct";
                else if (ci === st.chosen) cls += " wrong";
              }
              return `<button type="button" class="${cls}" onclick="answerLabQuiz('${qz.id}', ${ci}, ${qz.ans}, this)">${ch}</button>`;
            }).join("")}
          </div>
          ${st ? `<div style="margin-top:8px;font-size:13.5px;color:${st.correct ? "var(--fav)" : "var(--adv)"};"><strong>${st.correct ? "Verified Correct:" : "Explanation:"}</strong> ${qz.exp}</div>` : ""}
        </div>`;
    }).join("");

    if (done === list.length && list.length > 0) {
      html += `<div style="text-align:center;margin-top:16px;"><button type="button" class="btn-ui btn-gold" onclick="closeLab()">Return to Exact Reading Position</button></div>`;
    }
    body.innerHTML = html;
  }

  // ==================== SPECIAL NUMERICAL DRILLS ====================
  window.setDrillQ = function (q) { activeDrillQ = q; renderLab(); };

  window.checkDrill = function (did) {
    const d = DATA.numericalDrills.find(x => x.id === did);
    const inp = document.getElementById("dr_in_" + did);
    const fb = document.getElementById("dr_fb_" + did);
    if (!d || !inp || !fb) return;
    if (inp.value.trim() === "") {
      fb.style.color = "var(--adv)";
      fb.textContent = "Attempt your calculation first before viewing the solution.";
      return;
    }
    const val = parseFloat(inp.value);
    const ok = Math.abs(val - d.ans) <= d.tol;
    state.drillStats[did] = state.drillStats[did] || { attempts: 0, solved: false };
    state.drillStats[did].attempts++;
    if (ok) state.drillStats[did].solved = true;
    saveState();
    fb.style.color = ok ? "var(--fav)" : "var(--adv)";
    fb.innerHTML = ok
      ? `<strong>Verified Correct (${d.ans} ${d.unit})!</strong> ${d.sol}`
      : `<strong>Incorrect (entered ${val}).</strong> Answer: ${d.ans} ${d.unit}.<br><em>Solution:</em> ${d.sol}`;
  };

  function renderDrillsTab(body) {
    let html = `<div style="margin-bottom:10px;"><span class="ai-badge">AI STUDY AID — CALCULATION WORKBENCH</span> <span style="font-size:13px;color:var(--muted);margin-left:8px;">Attempt first — answers stay hidden until submitted</span></div>`;
    html += qFilterPills(activeDrillQ, "setDrillQ");
    const list = DATA.numericalDrills.filter(d => activeDrillQ === 0 || d.q === activeDrillQ);
    html += list.map(d => `
      <div class="formula-lab-card">
        <div style="font-size:12px;font-weight:700;color:var(--burgundy);">Q${d.q} · ${d.title}</div>
        <p style="margin:8px 0;font-weight:600;">${d.prompt}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input type="number" step="any" id="dr_in_${d.id}" class="search-input" style="max-width:210px;" placeholder="Enter (${d.unit})">
          <button type="button" class="btn-ui btn-purple" onclick="checkDrill('${d.id}')">Submit Attempt</button>
          <button type="button" class="pill-btn" onclick="document.getElementById('dr_h1_${d.id}').removeAttribute('hidden')">Stepwise Hint 1</button>
          <button type="button" class="pill-btn" onclick="document.getElementById('dr_h2_${d.id}').removeAttribute('hidden')">Stepwise Hint 2</button>
        </div>
        <div id="dr_h1_${d.id}" hidden style="margin-top:8px;font-size:13.5px;color:var(--purple);"><strong>Hint 1:</strong> ${d.h1}</div>
        <div id="dr_h2_${d.id}" hidden style="margin-top:4px;font-size:13.5px;color:var(--purple);"><strong>Hint 2:</strong> ${d.h2}</div>
        <div id="dr_fb_${d.id}" style="margin-top:10px;font-size:14px;"></div>
      </div>
    `).join("");
    body.innerHTML = html;
  }

  // ==================== FULL-TEXT SEARCH ====================
  function renderSearchTab(body) {
    body.innerHTML = `
      <div style="margin-bottom:12px;">
        <input type="search" id="labSearchInput" class="search-input" placeholder="Search across all 6 questions (e.g., Simultaneous, 28,000, Paint booth, Yield, 860)..." oninput="runFullSearch(this.value)">
      </div>
      <div id="labSearchResults" style="font-size:14px;color:var(--muted);">Type at least 2 characters to search headings, calculations, tables, and formulas.</div>`;
    setTimeout(() => {
      const el = document.getElementById("labSearchInput");
      if (el) el.focus();
    }, 30);
  }

  window.runFullSearch = function (query) {
    const out = document.getElementById("labSearchResults");
    if (!out) return;
    const q = query.trim().toLowerCase();
    if (q.length < 2) {
      out.innerHTML = "Type at least 2 characters...";
      return;
    }
    const hits = [];
    document.querySelectorAll(".chapter-section").forEach(sec => {
      const qNum = sec.dataset.q;
      const blocks = sec.querySelectorAll("h1, h2, h3, p, li, tr");
      blocks.forEach(b => {
        if (hits.length >= 40) return;
        const txt = b.textContent.trim();
        if (txt.toLowerCase().includes(q)) {
          // find nearest preceding heading with id
          let targetId = b.id;
          if (!targetId) {
            let cur = b;
            while (cur && !targetId) {
              if (cur.id && cur.className.includes("sec-")) targetId = cur.id;
              cur = cur.previousElementSibling;
            }
          }
          hits.push({ qNum, targetId: targetId || ("chapter-" + qNum), text: txt.slice(0, 180) });
        }
      });
    });
    if (hits.length === 0) {
      out.innerHTML = "No matches found.";
      return;
    }
    out.innerHTML = hits.map(h => `
      <div class="formula-lab-card" style="cursor:pointer;" onclick="jumpFromSearch('${h.targetId}')">
        <strong style="color:var(--purple);">Question ${h.qNum}</strong>
        <div style="margin-top:4px;">${h.text}</div>
      </div>`).join("");
  };

  window.jumpFromSearch = function (id) {
    const overlay = document.getElementById("labOverlay");
    overlay.classList.remove("open");
    overlay.setAttribute("aria-hidden", "true");
    document.documentElement.style.overflow = "";
    readingSnapshot = null;
    window.jumpToSection(id);
  };

  // ==================== PROGRESS & JSON EXPORT / IMPORT ====================
  function renderProgressTab(body) {
    const fcMastered = Object.values(state.leitner).filter(x => x.box >= 3).length;
    const qzCorrect = Object.values(state.quizStats).filter(x => x.correct).length;
    const qzTotal = Object.keys(state.quizStats).length;
    const drSolved = Object.values(state.drillStats).filter(x => x.solved).length;

    body.innerHTML = `
      <div class="formula-lab-card">
        <h3 style="margin-top:0;">Study Progress Summary</h3>
        <ul>
          <li><strong>Flashcards (Box 3+ mastered):</strong> ${fcMastered} / ${DATA.flashcards.length}</li>
          <li><strong>Chapter Quizzes answered correctly:</strong> ${qzCorrect} / ${qzTotal} attempted (${DATA.quizzes.length} total)</li>
          <li><strong>Numerical Drills solved:</strong> ${drSolved} / ${DATA.numericalDrills.length}</li>
          <li><strong>Saved reading position:</strong> Question ${state.chapter} (${Math.round(state.scrollY)} px)</li>
        </ul>
      </div>
      <div class="formula-lab-card">
        <h3 style="margin-top:0;">Backup &amp; Restore Learning Progress (JSON)</h3>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" class="btn-ui btn-gold" onclick="exportProgressJSON()">Export Progress JSON</button>
          <label class="btn-ui" style="cursor:pointer;">
            Import Progress JSON
            <input type="file" accept=".json,application/json" style="display:none;" onchange="importProgressJSON(this)">
          </label>
          <button type="button" class="btn-ui" style="background:var(--adv);" onclick="resetAllProgress()">Reset Progress</button>
        </div>
        <div id="jsonStatus" style="margin-top:10px;font-size:13.5px;"></div>
      </div>`;
  }

  window.exportProgressJSON = function () {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "Executive_Costing_Journal_Progress.json";
    a.click();
    const st = document.getElementById("jsonStatus");
    if (st) st.textContent = "Exported progress JSON backup.";
  };

  window.importProgressJSON = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const parsed = JSON.parse(reader.result);
        state = Object.assign({}, defaultState, parsed);
        saveState();
        applyTypographyAndTheme();
        renderLab();
        const st = document.getElementById("jsonStatus");
        if (st) st.textContent = "Progress imported successfully!";
      } catch (e) {
        const st = document.getElementById("jsonStatus");
        if (st) st.textContent = "Invalid JSON file.";
      }
    };
    reader.readAsText(file);
  };

  window.resetAllProgress = function () {
    state = Object.assign({}, defaultState);
    saveState();
    applyTypographyAndTheme();
    renderLab();
  };

  // ==================== INIT ====================
  document.addEventListener("DOMContentLoaded", function () {
    applyTypographyAndTheme();
    // Render KaTeX across all 6 chapters
    renderMath(document.getElementById("journalReader"));
    updateActiveNav(state.chapter || 1, state.sectionId || "");
    if (state.scrollY > 0 && !window.location.hash) {
      window.scrollTo({ top: state.scrollY, behavior: "instant" });
    }
  });
})();
