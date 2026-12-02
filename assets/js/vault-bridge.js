/* Lightweight non-intrusive bridge loaded inside individual subject journals.
   Writes ONLY the shared summary key studyvault:progress:v1:<subject-id>
   without modifying or overwriting each journal's own native localStorage state. */
(function () {
  'use strict';

  const subjId = document.body?.getAttribute('data-vault-subject');
  if (!subjId) return;

  const PREFIX = 'studyvault:progress:v1:';
  const PREFS_KEY = 'studyvault:prefs:v1';

  function writeBridge(patch) {
    try {
      const raw = localStorage.getItem(PREFIX + subjId);
      const prev = raw ? JSON.parse(raw) : {};
      const next = {
        ...prev,
        ...patch,
        subjectId: subjId,
        lastOpenedAt: new Date().toISOString()
      };
      localStorage.setItem(PREFIX + subjId, JSON.stringify(next));

      // Also update recent list & lastOpenedId safely
      const pRaw = localStorage.getItem(PREFS_KEY);
      const prefs = pRaw ? JSON.parse(pRaw) : { favourites: [], recent: [], lastOpenedId: '' };
      prefs.lastOpenedId = subjId;
      const rec = Array.isArray(prefs.recent) ? prefs.recent : [];
      prefs.recent = [subjId, ...rec.filter(x => x !== subjId)].slice(0, 9);
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  function snapshotJournalState() {
    const headings = Array.from(document.querySelectorAll('h1[id], h2[id]'));
    const totalSections = headings.length;
    let curSectionId = '';
    let curSectionTitle = '';
    let completed = 0;

    for (let i = 0; i < headings.length; i++) {
      const rect = headings[i].getBoundingClientRect();
      if (rect.top <= 140) {
        curSectionId = headings[i].id || '';
        curSectionTitle = headings[i].textContent.trim().slice(0, 80);
        completed = i + 1;
      } else {
        break;
      }
    }

    const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.round(Math.min(100, Math.max(0, (window.scrollY / docH) * 100)));

    // Read current chapter label if present
    const bcCh = document.getElementById('bc-ch')?.textContent?.trim() || '';
    const chEl = curSectionId ? document.getElementById(curSectionId)?.closest('[data-code], section') : null;
    const currentChapter = bcCh || chEl?.getAttribute('data-code') || '';

    writeBridge({
      currentChapter,
      currentSectionId: curSectionId,
      currentSectionTitle: curSectionTitle,
      completedSections: completed,
      totalSections,
      readingPercent: pct
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    snapshotJournalState();
    let timer = null;
    window.addEventListener('scroll', () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(snapshotJournalState, 400);
    }, { passive: true });
  });
})();
