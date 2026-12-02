/* Shared localStorage Progress Contract for The Study Vault
   Contract key per subject: studyvault:progress:v1:<subject-id>
   Library preferences key:  studyvault:prefs:v1
*/
window.StudyVaultProgress = (function () {
  'use strict';

  const PREFIX = 'studyvault:progress:v1:';
  const PREFS_KEY = 'studyvault:prefs:v1';

  function safeParse(raw, fallback) {
    try {
      const val = JSON.parse(raw);
      return val && typeof val === 'object' ? val : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function getPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      const parsed = safeParse(raw, {});
      return {
        favourites: Array.isArray(parsed.favourites) ? parsed.favourites : [],
        recent: Array.isArray(parsed.recent) ? parsed.recent : [],
        lastOpenedId: typeof parsed.lastOpenedId === 'string' ? parsed.lastOpenedId : ''
      };
    } catch (e) {
      return { favourites: [], recent: [], lastOpenedId: '' };
    }
  }

  function savePrefs(prefs) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  function toggleFavourite(subjectId) {
    const prefs = getPrefs();
    const idx = prefs.favourites.indexOf(subjectId);
    if (idx === -1) prefs.favourites.push(subjectId);
    else prefs.favourites.splice(idx, 1);
    savePrefs(prefs);
    return idx === -1;
  }

  function markOpened(subjectId) {
    const prefs = getPrefs();
    prefs.lastOpenedId = subjectId;
    prefs.recent = [subjectId, ...prefs.recent.filter(id => id !== subjectId)].slice(0, 9);
    savePrefs(prefs);
  }

  function getSubjectProgress(subjectId) {
    try {
      const raw = localStorage.getItem(PREFIX + subjectId);
      if (!raw) return null;
      const p = safeParse(raw, null);
      if (!p || typeof p.subjectId !== 'string') return null;
      return {
        subjectId: p.subjectId,
        lastOpenedAt: typeof p.lastOpenedAt === 'string' ? p.lastOpenedAt : null,
        currentChapter: typeof p.currentChapter === 'string' ? p.currentChapter : '',
        currentSectionId: typeof p.currentSectionId === 'string' ? p.currentSectionId : '',
        currentSectionTitle: typeof p.currentSectionTitle === 'string' ? p.currentSectionTitle : '',
        completedSections: Number.isFinite(p.completedSections) ? p.completedSections : 0,
        totalSections: Number.isFinite(p.totalSections) ? p.totalSections : 0,
        readingPercent: Number.isFinite(p.readingPercent) ? Math.min(100, Math.max(0, p.readingPercent)) : 0,
        formulaProgress: Number.isFinite(p.formulaProgress) ? p.formulaProgress : null,
        dueCards: Number.isFinite(p.dueCards) ? p.dueCards : null
      };
    } catch (e) {
      return null;
    }
  }

  function setSubjectProgress(subjectId, payload) {
    try {
      const existing = getSubjectProgress(subjectId) || {};
      const next = {
        ...existing,
        ...payload,
        subjectId,
        lastOpenedAt: payload.lastOpenedAt || new Date().toISOString()
      };
      localStorage.setItem(PREFIX + subjectId, JSON.stringify(next));
      markOpened(subjectId);
      return next;
    } catch (e) {
      return null;
    }
  }

  function exportAll(subjectIds) {
    const out = { exportedAt: new Date().toISOString(), prefs: getPrefs(), subjects: {} };
    (subjectIds || []).forEach(id => {
      const p = getSubjectProgress(id);
      if (p) out.subjects[id] = p;
    });
    return out;
  }

  function importAll(data) {
    if (!data || typeof data !== 'object') throw new Error('Invalid backup object');
    if (data.prefs) savePrefs(data.prefs);
    if (data.subjects && typeof data.subjects === 'object') {
      Object.entries(data.subjects).forEach(([id, val]) => {
        if (val && typeof val === 'object') {
          localStorage.setItem(PREFIX + id, JSON.stringify({ ...val, subjectId: id }));
        }
      });
    }
  }

  return {
    getPrefs,
    toggleFavourite,
    markOpened,
    getSubjectProgress,
    setSubjectProgress,
    exportAll,
    importAll
  };
})();
