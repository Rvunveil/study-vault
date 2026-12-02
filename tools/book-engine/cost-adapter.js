  // ==================== BOOK MODE : Cost & Management adapter for the shared Study Vault Reader ====================
  let reader = null;
  function scheduleBookRepaginate(delay) { reader?.schedule(delay); }
  window.scheduleBookRepaginate = scheduleBookRepaginate;

  reader = window.StudyVaultReader.create({
    subjectId: 'cost-management',
    label: 'COST & MANAGEMENT',
    frontTitle: 'The Executive Costing Journal',
    canvasSelector: '#journalReader .reader-inner',
    chapterSelector: '.chapter-section',
    headerSelector: '.chapter-header',
    bodySelector: '.chapter-body',
    footerSelector: '.chapter-footer-nav',
    topbarSelector: 'header.topbar',
    keyPrefix: 'q',
    headerKey: c => `q${c}_header`,
    chapterNumber: sec => Number(sec.dataset.q || 1),
    chapterLabel: c => `QUESTION 0${c}`,
    pageRule: '@page { size: A4 portrait; margin: 14mm 12mm; }',
    prefs: () => ({
      readingMode: rPrefs.readingMode, bookDensity: rPrefs.bookDensity, bookLayoutPref: rPrefs.bookLayoutPref, pageAnim: rPrefs.pageAnim,
      hwEnabled: rPrefs.hwEnabled, hwStyle: rPrefs.hwStyle, fontSize: rPrefs.fontSize, lineHeight: rPrefs.lineHeight
    }),
    onSettings: g => {
      Object.assign(rPrefs, {
        hwEnabled: g.hwEnabled, hwStyle: g.hwStyle, fontSize: g.fontSize, lineHeight: g.lineHeight,
        bookDensity: g.bookDensity, bookLayoutPref: g.bookLayoutPref || 'auto', pageAnim: g.pageAnim, readingMode: g.readingMode
      });
      applyTypographyAndDensity();
    },
    onMode: mode => {
      rPrefs.readingMode = mode;
      applyTypographyAndDensity();
      saveReadingPrefs();
    },
    setDensity: d => window.setBookDensity(d),
    onAnchor: (key, chap) => {
      rPrefs.lastAnchor = { key, chap: chap || 1 };
      try { localStorage.setItem(READING_PREFS_KEY, JSON.stringify(rPrefs)); } catch (e) {}
    },
    onPage: chap => {
      const q = Math.max(1, chap);
      document.querySelectorAll('.chap-nav-btn').forEach(b => {
        const bq = Number(b.dataset.q);
        b.classList.toggle('active', bq === q);
        const toc = document.getElementById('toc-q' + bq);
        if (toc) toc.style.display = bq === q ? 'block' : 'none';
      });
    }
  });

  window.setReadingMode = mode => reader.setMode(mode);
  window.turnPage = d => reader.turnPage(d);
  window.jumpToBookPage = n => reader.jumpToPage(n);

  const origJumpToChapter = window.jumpToChapter;
  window.jumpToChapter = function (q) {
    document.body.classList.remove('sidebar-open-mobile', 'book-sidebar-peek');
    return reader.isBook() ? reader.goToId('chapter-' + q) : origJumpToChapter?.(q);
  };
  const origJumpToSection = window.jumpToSection;
  window.jumpToSection = function (id) {
    document.body.classList.remove('sidebar-open-mobile', 'book-sidebar-peek');
    return reader.isBook() ? reader.goToId(id) : origJumpToSection?.(id);
  };
  window.jumpFromSearch = function (id) {
    const overlay = document.getElementById('labOverlay');
    if (overlay) { overlay.classList.remove('open'); overlay.setAttribute('aria-hidden', 'true'); }
    document.documentElement.style.overflow = '';
    window.jumpToSection(id);
  };

  const origToggleTheme = window.toggleTheme;
  window.toggleTheme = function () {
    if (origToggleTheme) origToggleTheme();
    const t = document.documentElement.getAttribute('data-theme') === 'evening' ? 'evening' : 'day';
    if (S) S.update({ theme: t }, { silent: true });
    applyTypographyAndDensity();
  };
  window.toggleFocusMode = function () { window.StudyVaultForest?.open(); };
  const origToggleSidebar = window.toggleSidebar;
  window.toggleSidebar = function () {
    if (reader.isBook() && window.innerWidth > 1120) { document.body.classList.toggle('book-sidebar-peek'); return; }
    if (origToggleSidebar) origToggleSidebar();
  };

  window.printStandardStudyPdf = function () {
    window.closePrintPopover?.();
    const rule = document.getElementById('bookProofDynamicPageRule');
    if (rule) rule.textContent = '@page { size: A4 portrait; margin: 14mm 12mm; }';
    reader.standardPrint(() => window.print());
  };
  window.printBookModeProofPdf = function () { window.closePrintPopover?.(); reader.printProof(); };

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    const pPop = document.getElementById('printChoicePopover');
    if (pPop && !pPop.hasAttribute('hidden')) return window.closePrintPopover();
    const pop = document.getElementById('readingStudioPopover');
    if (pop && !pop.hasAttribute('hidden')) window.closeReadingPopover();
  });
  window.addEventListener('resize', () => updateResponsiveImageTokens());

  window.StudyVaultBookEngine = reader;

  document.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () {
      classifyImages();
      applyTypographyAndDensity();
      reader.boot();
    }, 20);
  });
})();
