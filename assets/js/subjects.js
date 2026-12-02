/* Registry loader for subjects.json */
window.StudyVaultSubjects = (function () {
  'use strict';

  async function loadRegistry() {
    const res = await fetch('./subjects.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Failed to load subjects.json (' + res.status + ')');
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('subjects.json must be an array');
    return data;
  }

  return { loadRegistry };
})();
