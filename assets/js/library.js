(function () {
  'use strict';

  const P = window.StudyVaultProgress;
  let subjects = [];
  let offlineMeta = null;
  let deepIndex = null;
  let activeFilter = 'all'; // 'all' | 'available' | 'soon' | 'fav' | 'recent'
  let searchQuery = '';

  const els = {};

  function qs(id) { return document.getElementById(id); }

  function entryHref(sub, hash) {
    if (!sub) return '#library-shelves';
    const file = sub.entry || 'index.html';
    return `./${sub.path}${file}${hash || ''}`;
  }

  async function init() {
    els.grid = qs('subjects-grid');
    els.heroStats = qs('hero-stats');
    els.continueBox = qs('continue-studying-box');
    els.continueHeroBtn = qs('btn-hero-continue');
    els.searchInput = qs('vault-search-input');
    els.deepBox = qs('deep-search-box');
    els.deepList = qs('deep-search-list');
    els.btnDeepSearch = qs('btn-deep-search');
    els.dashPanel = qs('learning-progress-dashboard');

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    try {
      subjects = await window.StudyVaultSubjects.loadRegistry();
    } catch (e) {
      if (els.grid) els.grid.innerHTML = `<div class="note-box">Could not load subject registry (<code>subjects.json</code>). If viewing locally via <code>file://</code>, serve the folder over HTTP or GitHub Pages.</div>`;
      return;
    }

    // Fetch tiny offline manifest sizes (3 KB) without touching any subject HTML
    try {
      const mr = await fetch('./assets/data/offline-manifests.json');
      if (mr.ok) offlineMeta = await mr.json();
    } catch (e) {}

    bindNavAndToolbar();
    await renderAll();
  }

  function bindNavAndToolbar() {
    document.querySelectorAll('[data-nav-filter]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (btn.tagName === 'A') e.preventDefault();
        activeFilter = btn.dataset.navFilter;
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.toggle('active', c.dataset.navFilter === activeFilter));
        document.querySelectorAll('.nav-pill').forEach(n => n.classList.toggle('active', n.dataset.navFilter === activeFilter));
        renderCards();
        if (btn.dataset.scrollTo) {
          qs(btn.dataset.scrollTo)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });

    els.searchInput?.addEventListener('input', () => {
      searchQuery = els.searchInput.value.trim().toLowerCase();
      renderCards();
      if (deepIndex && els.deepBox && !els.deepBox.hidden) {
        runDeepSearch();
      }
    });

    els.btnDeepSearch?.addEventListener('click', async () => {
      if (!els.deepBox) return;
      els.deepBox.hidden = false;
      if (!deepIndex) {
        els.deepList.innerHTML = '<div style="font-size:13px;color:var(--muted);">Loading cross-subject index…</div>';
        try {
          const r = await fetch('./assets/data/search-index.json');
          if (!r.ok) throw new Error('HTTP ' + r.status);
          deepIndex = await r.json();
        } catch (err) {
          els.deepList.innerHTML = '<div style="font-size:13px;color:var(--burgundy);">Unable to load cross-subject search index.</div>';
          return;
        }
      }
      runDeepSearch();
    });

    qs('btn-close-deep')?.addEventListener('click', () => {
      if (els.deepBox) els.deepBox.hidden = true;
    });

    qs('btn-vault-global-settings')?.addEventListener('click', () => {
      if (window.StudyVaultSettingsUI) {
        window.StudyVaultSettingsUI.setCompatibilityDescription(
          'Library Homepage · Configures global reading defaults across Operations Management, Macroeconomics, Cost & Management, and future subjects'
        );
        window.StudyVaultSettingsUI.open();
      }
    });

    // Export / Import Vault Progress
    qs('btn-vault-export')?.addEventListener('click', () => {
      const data = P.exportAll(subjects.map(s => s.id));
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Study_Vault_Progress_Backup.json';
      a.click();
      URL.revokeObjectURL(url);
      const msg = qs('vault-backup-msg');
      if (msg) { msg.hidden = false; msg.textContent = 'Exported progress backup JSON.'; }
    });

    qs('inp-vault-import')?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const msg = qs('vault-backup-msg');
        try {
          const parsed = JSON.parse(reader.result);
          P.importAll(parsed);
          await renderAll();
          if (msg) { msg.hidden = false; msg.textContent = 'Progress backup restored cleanly.'; }
        } catch (e) {
          if (msg) { msg.hidden = false; msg.textContent = 'Invalid JSON backup file.'; }
        }
      };
      reader.readAsText(file);
    });
  }

  function runDeepSearch() {
    if (!deepIndex || !els.deepList) return;
    const q = (els.searchInput?.value || '').trim().toLowerCase();
    if (q.length < 2) {
      els.deepList.innerHTML = '<div style="font-size:13px;color:var(--muted);">Type at least 2 characters in the search bar above to search inside all available journals (e.g. EOQ, marginal, variance, PERT).</div>';
      return;
    }
    const hits = [];
    for (const item of deepIndex) {
      if (item.section.toLowerCase().includes(q) || item.snippet.toLowerCase().includes(q) || item.subjectTitle.toLowerCase().includes(q)) {
        hits.push(item);
        if (hits.length >= 25) break;
      }
    }
    if (!hits.length) {
      els.deepList.innerHTML = '<div style="font-size:13px;color:var(--muted);">No matching sections found inside available journals.</div>';
      return;
    }
    els.deepList.innerHTML = hits.map(h => `
      <a class="deep-hit" data-subject-id="${escapeHtml(h.subjectId || '')}" href="./${escapeHtml(h.url)}">
        <div style="font-size:11.5px;font-weight:700;color:var(--purple);">${escapeHtml(h.subjectTitle)}</div>
        <div style="font-weight:700;font-size:14px;color:var(--navy);">${escapeHtml(h.section)}</div>
        ${h.snippet ? `<div style="font-size:12.5px;color:var(--muted);margin-top:2px;">${escapeHtml(h.snippet)}…</div>` : ''}
      </a>
    `).join('');
    els.deepList.querySelectorAll('.deep-hit').forEach(a => {
      a.addEventListener('click', () => {
        if (a.dataset.subjectId) P.markOpened(a.dataset.subjectId);
      });
    });
  }

  async function renderAll() {
    renderHeroAndContinue();
    await renderCards();
    renderDashboard();
  }

  function renderHeroAndContinue() {
    const prefs = P.getPrefs();
    const available = subjects.filter(s => s.status === 'available');
    const upcoming = subjects.filter(s => s.status !== 'available');

    // Compute real overall reading progress across available subjects only when data exists
    const tracked = available.map(s => P.getSubjectProgress(s.id)).filter(Boolean);
    const avgPct = tracked.length ? Math.round(tracked.reduce((acc, p) => acc + (p.readingPercent || 0), 0) / available.length) : null;

    if (els.heroStats) {
      els.heroStats.innerHTML = `
        <div class="stat-tile"><div class="stat-num">${subjects.length}</div><div class="stat-lbl">Subject Slots</div></div>
        <div class="stat-tile"><div class="stat-num">${available.length}</div><div class="stat-lbl">Available Journals</div></div>
        <div class="stat-tile"><div class="stat-num">${upcoming.length}</div><div class="stat-lbl">Coming Soon Shelves</div></div>
        <div class="stat-tile"><div class="stat-num">${avgPct !== null ? avgPct + '%' : '—'}</div><div class="stat-lbl">${avgPct !== null ? 'Recorded Progress' : 'Not Yet Started'}</div></div>
      `;
    }

    // Continue Studying card & hero CTA
    const lastId = prefs.lastOpenedId;
    const lastSub = subjects.find(s => s.id === lastId && s.status === 'available');
    const lastProg = lastSub ? P.getSubjectProgress(lastSub.id) : null;

    if (els.continueHeroBtn) {
      if (lastSub) {
        const hash = lastProg?.currentSectionId ? '#' + lastProg.currentSectionId : '';
        els.continueHeroBtn.href = entryHref(lastSub, hash);
        els.continueHeroBtn.textContent = `Continue: ${lastSub.title} →`;
        els.continueHeroBtn.onclick = () => P.markOpened(lastSub.id);
      } else if (available[0]) {
        els.continueHeroBtn.href = entryHref(available[0]);
        els.continueHeroBtn.textContent = `Open ${available[0].title} →`;
        els.continueHeroBtn.onclick = () => P.markOpened(available[0].id);
      }
    }

    if (els.continueBox) {
      if (lastSub) {
        const hash = lastProg?.currentSectionId ? '#' + lastProg.currentSectionId : '';
        const dt = lastProg?.lastOpenedAt ? new Date(lastProg.lastOpenedAt).toLocaleString() : 'Recently opened on this browser';
        els.continueBox.hidden = false;
        els.continueBox.innerHTML = `
          <div>
            <div style="font-family:var(--font-ui);font-size:11.5px;font-weight:800;letter-spacing:.08em;color:var(--burgundy);text-transform:uppercase;">Continue Studying</div>
            <div style="font-family:var(--font-display);font-size:1.35rem;font-weight:700;color:var(--navy);">${escapeHtml(lastSub.title)}</div>
            <div style="font-family:var(--font-ui);font-size:13px;color:var(--muted);">
              ${lastProg?.currentSectionTitle ? `Last section: <strong>${escapeHtml(lastProg.currentSectionTitle)}</strong> · ` : ''}
              ${lastProg ? `Last studied: ${escapeHtml(dt)} · Reading progress: <strong>${lastProg.readingPercent}%</strong>` : `Last opened journal · Click to return directly to ${escapeHtml(lastSub.entry || 'index.html')}`}
            </div>
          </div>
          <a class="btn-gold" href="${escapeHtml(entryHref(lastSub, hash))}" id="btn-banner-resume">Resume Journal →</a>
        `;
        qs('btn-banner-resume')?.addEventListener('click', () => P.markOpened(lastSub.id));
      } else {
        els.continueBox.hidden = true;
      }
    }
  }

  async function isSubjectCached(id) {
    if (!('caches' in window)) return false;
    try {
      return await caches.has('study-vault-subject-' + id);
    } catch (e) {
      return false;
    }
  }

  async function cacheSubjectOffline(sub, btn) {
    if (!('caches' in window)) {
      alert('Offline Cache Storage is not supported in this browser context.');
      return;
    }
    const meta = offlineMeta?.[sub.id];
    if (!meta) return;
    const cacheName = 'study-vault-subject-' + sub.id;
    const already = await caches.has(cacheName);
    if (already) {
      await caches.delete(cacheName);
      renderCards();
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Caching…';
    try {
      const cache = await caches.open(cacheName);
      const urls = meta.files.map(f => `./${sub.path}${f}`);
      urls.push(entryHref(sub));
      // Add files in small batches for reliability
      for (const u of urls) {
        const res = await fetch(u);
        if (!res.ok) throw new Error('Failed ' + u);
        await cache.put(u, res);
      }
      renderCards();
    } catch (err) {
      await caches.delete(cacheName).catch(() => {});
      btn.disabled = false;
      btn.textContent = 'Offline Failed (Retry)';
    }
  }

  async function renderCards() {
    if (!els.grid) return;
    const prefs = P.getPrefs();

    let list = subjects.slice();
    if (activeFilter === 'available') list = list.filter(s => s.status === 'available');
    else if (activeFilter === 'soon') list = list.filter(s => s.status !== 'available');
    else if (activeFilter === 'fav') list = list.filter(s => prefs.favourites.includes(s.id));
    else if (activeFilter === 'recent') {
      list = prefs.recent.map(id => subjects.find(s => s.id === id)).filter(Boolean);
    }

    if (searchQuery) {
      list = list.filter(s => {
        const hay = [s.title, s.category, s.description, ...(s.tags || [])].join(' ').toLowerCase();
        return hay.includes(searchQuery);
      });
    }

    if (!list.length) {
      els.grid.innerHTML = `<div class="note-box" style="grid-column:1 / -1;">No shelves match this filter. Try switching to <strong>All 9 Shelves</strong> or using <strong>Search Inside Journals</strong>.</div>`;
      return;
    }

    const cachedFlags = await Promise.all(list.map(s => s.status === 'available' ? isSubjectCached(s.id) : Promise.resolve(false)));

    els.grid.innerHTML = '';
    list.forEach((s, idx) => {
      const isAvail = s.status === 'available';
      const isFav = prefs.favourites.includes(s.id);
      const prog = isAvail ? P.getSubjectProgress(s.id) : null;
      const isCached = cachedFlags[idx];
      const sizeLabel = offlineMeta?.[s.id]?.sizeMB ? `~${offlineMeta[s.id].sizeMB} MB` : '';

      const card = document.createElement('article');
      card.className = `subject-card ${isAvail ? 'is-available' : 'is-coming-soon'}`;
      card.style.setProperty('--card-accent', s.accent || '#C4A46A');

      const progHtml = prog
        ? `<div class="card-progress">
             <div style="display:flex;justify-content:space-between;">
               <span>Reading Progress: <strong>${prog.readingPercent}%</strong></span>
               <span>${prog.lastOpenedAt ? new Date(prog.lastOpenedAt).toLocaleDateString() : ''}</span>
             </div>
             <div class="prog-track"><div class="prog-fill" style="width:${prog.readingPercent}%"></div></div>
           </div>`
        : (isAvail ? `<div class="card-progress" style="color:var(--muted);">Not yet opened on this device</div>` : '');

      card.innerHTML = `
        <div class="card-cover-wrap">
          <img src="./${escapeHtml(s.cover)}" alt="${escapeHtml(s.title)} cover" width="480" height="280">
          <span class="card-slot-badge ${isAvail ? '' : 'soon'}">${isAvail ? `Shelf ${String(s.slot).padStart(2, '0')} · Available` : `Shelf ${String(s.slot).padStart(2, '0')} · Coming Soon`}</span>
          ${isAvail ? `<button type="button" class="fav-btn ${isFav ? 'is-fav' : ''}" aria-label="Toggle favourite for ${escapeHtml(s.title)}" title="Favourite">${isFav ? '★' : '☆'}</button>` : ''}
        </div>
        <div class="card-body">
          <div class="card-cat">${escapeHtml(s.category)}</div>
          <h3 class="card-title">${escapeHtml(s.title)}</h3>
          <p class="card-desc">${escapeHtml(s.description)}</p>
          ${progHtml}
          <div class="card-actions">
            <a class="card-open-btn ${isAvail ? '' : 'soon'}" href="${escapeHtml(entryHref(s))}">
              ${isAvail ? 'Open Journal →' : 'View Shelf Slot'}
            </a>
            ${isAvail && 'caches' in window && location.protocol.startsWith('http')
              ? `<button type="button" class="card-offline-btn ${isCached ? 'cached' : ''}">${isCached ? 'Offline Ready ✓ (Remove)' : `Make Offline (${sizeLabel})`}</button>`
              : ''}
          </div>
          ${isAvail && s.experimental ? `
          <div class="card-exp-box">
            <span class="card-exp-kicker">Experimental</span>
            <a class="card-exp-link" href="./${escapeHtml(s.path + s.experimental.entry)}" title="${escapeHtml(s.experimental.note || '')}">${escapeHtml(s.experimental.label)}</a>
          </div>` : ''}
        </div>
      `;

      card.querySelector('.fav-btn')?.addEventListener('click', () => {
        P.toggleFavourite(s.id);
        renderCards();
      });

      card.querySelector('.card-open-btn')?.addEventListener('click', () => {
        if (isAvail) P.markOpened(s.id);
      });

      const offBtn = card.querySelector('.card-offline-btn');
      if (offBtn) {
        offBtn.addEventListener('click', () => cacheSubjectOffline(s, offBtn));
      }

      els.grid.appendChild(card);
    });
  }

  function renderDashboard() {
    const body = qs('dash-subject-list');
    if (!body) return;
    const available = subjects.filter(s => s.status === 'available');
    body.innerHTML = available.map(s => {
      const p = P.getSubjectProgress(s.id);
      return `
        <div class="dash-row">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="color:var(--navy);">${escapeHtml(s.title)}</strong>
            <span style="font-size:12px;font-weight:700;color:var(--burgundy);">${p ? `${p.readingPercent}%` : 'No saved progress yet'}</span>
          </div>
          <div style="font-size:12.5px;color:var(--muted);margin-top:4px;">
            ${p
              ? `Sections tracked: ${p.completedSections}/${p.totalSections || '?'} · Last section: ${escapeHtml(p.currentSectionTitle || 'Cover')} · ${new Date(p.lastOpenedAt).toLocaleString()}`
              : 'Open this journal to begin tracking reading position and section progress locally.'}
          </div>
        </div>
      `;
    }).join('');
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  window.addEventListener('DOMContentLoaded', init);
})();
