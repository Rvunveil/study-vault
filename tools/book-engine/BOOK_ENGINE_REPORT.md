# Study Vault Reader report

## Shared reader update (v3, 3 December 2026)

- One Book Mode for Operations Management, Macroeconomics, Cost & Management and template-based subjects. Sources are in this folder; run `python tools\book-engine\build.py`.
- Own page-curl module (no third-party library), swipe and edge tap, image viewer, Focus Mode with no controls and a green edge when the timer ends.
- Last full run: 213 of 213 checks passed (`test_reader.py`, desktop Chrome, emulated tablet). A drag-release bug on touch was fixed **after** that run; the full run was then stopped at the owner's request, so the fix is unverified.
- Not tested on a physical tablet, S Pen, Samsung Internet or Firefox. No new proof PDF or ZIP was produced for v3.

The sections below describe the earlier v2 work.

---

# Executive Costing Journal: Book Mode report (Book Engine v2, 3 December 2026)

All testing was done in desktop Chrome with emulated Galaxy Tab S9 FE+ viewports. **Nothing was tested on a physical tablet, Android Chrome, Samsung Internet, Firefox or with a real S Pen.**

## 1. Root causes (from the code and `ddd.PDF`)

| Cause | Effect |
|---|---|
| Paragraphs were never split across pages; lists and tables only when very large | A block that missed by a line moved whole, leaving the lower page empty |
| Pages were deliberately filled to only 89% (Balanced) or 80% (Relaxed) | Built-in white space |
| A heading could reserve up to 62% of a page for the figure after it | Early page breaks |
| Heights were estimated in a separate column and summed | Needed safety margins |
| Odd-length chapters ended on a lone centred page | Uneven spreads |
| Book Mode moved the original nodes out of their chapters | Anything reading the chapters (such as Lab search) lost them while in Book Mode |
| The reading anchor was overwritten on each re-render, at block level only | Position could drift after repeated setting changes |
| `ddd.PDF` was printed on Letter portrait | The right-hand page is cut off on its sheets |

`ddd.PDF` was made from an older build than the HTML that was on disk (it still shows the large AI banner and V button). Both comparisons are therefore given below. The tablet screenshots mentioned in the brief were not attached.

## 2. Architecture

Custom measured-fragmentation paginator, with the four jobs kept separate:

1. **Content**: the original chapter markup is never moved or edited (verified byte-identical).
2. **Pagination**: each block is cloned into a real page box and measured. Text splits at line level (no single orphan or widow line), lists by item, tables by row with the header repeated. Headings and lead-ins travel with what follows. Figures may shrink moderately and formula groups tighten slightly rather than strand half a page. Formulas and their pink tricks stay together.
3. **Layout and page turn**: only the visible pages are built. A small two-sided CSS 3D leaf follows the finger; no third-party library.
4. **Performance**: time-sliced composition, an instant preview at the reading position, and a per-settings page cache (memory and `localStorage`).

## 3. Research

| Candidate | What was checked | Decision |
|---|---|---|
| Magazine Web Viewer (MIT) | Read `paginator.js`: CSS multi-column. Multi-column test on chapter 6: 75 columns in 45 ms | Fast, but weaker control of keep-together rules and per-page records. Not used |
| Paged.js 0.4.3 (MIT) | Run on chapter 6 with the journal CSS: threw a `TypeError` while finding a break (not debugged further) | Not used |
| Vivliostyle (AGPL-3.0, about 5.5 MB unpacked) | Licence, size, activity | Not run. Rejected on licence and weight |
| StPageFlip (MIT, last push Jan 2024) | Read input code: calls `preventDefault` on mouse down | Not run. Risk to text selection |
| openpageflip (MIT, very new) | Read controller source | Not run. A turn effect only; no pagination |
| TanStack Virtual (MIT) | Purpose and size | Solves scrolling lists; not needed when only one spread is built |
| foliate-js (MIT), epub.js | Repository survey | EPUB-oriented |
| folio.io, Book Reader | Repository survey; no clear licence | Not used |
| CalibReader, Sutra, LightReadr | Product pages only; no source | Ideas taken: outer/inner margins, finger-following turn, hide-controls reading, stable position |

Omnia Reader's page was retrieved but not reviewed. Apple Books, Kindle and Kobo were not researched separately. No dependency was added.

**Retained:** handwriting modes, font controls, settings panel, Lab, quizzes, search, Forest Focus, Scroll Mode, print menu. **Replaced:** the Book Mode paginator, renderer, turn animation, anchor handling and proof printing.

## 4. Tablet behaviour

- Two pages in landscape, one in portrait, using the measured viewport.
- Book size at 1280×800: 1268×704 CSS px (87% of the screen). **⛶ Full page** hides the bars: 1274×794.
- At 1280×700 (browser toolbar showing) the book covers 77%, with side margins so pages do not become wider than tall by much.
- Turn by swipe, page-edge tap, arrow keys or buttons. S Pen swipes turn only from the margins, so the pen can select text (coded, not tested with a pen).
- New: paper colour (Ivory, White, Sepia, Sage) in Settings.
- Samsung does not publish a CSS viewport. 1280×800 at DPR 2 is an assumption; 1463×840 at DPR 1.75 was also tested.

## 5. White space

### Same settings, previous HTML against new (1280×800, 18 px, handwriting off)

| | Previous | New |
|---|---|---|
| Book pages | 689 | 563 |
| Mean / median page fill | 74.6% / 78.6% | 89.0% / 92.4% |
| Pages under 45% | 12 | 2 |
| Pages under 50% | 23 | 5 |
| Pages at least 65% full | 80% | 96% |

### `ddd.PDF` against the new proof (Neat Notebook), read from PDF geometry

| | `ddd.PDF` | New proof |
|---|---|---|
| Pages measured | 292 (left pages only; right pages are cut off) | 555 (all) |
| Mean / median fill | 67.3% / 71.3% | 86.8% / 89.9% |
| Under 45% | 4.1% | 0.4% |
| At least 65% | 75% | 95.5% |

The two PDFs differ in build and text size, so treat this as indicative. The new proof's mean left/right difference is 9.7 points; 2.2% of spreads differ by more than 35.

Fill is **above** the 65–85% guide: pages are filled with normal margins. For more air choose **Relaxed**. Some pages stay short because a heading, formula chain or table is kept together.

## 6. Retention and reading position

- 4,415 content blocks (decorative rules excluded) paginated once, in order, in all five viewports.
- Rendered page text matched the source for 226,573 non-space characters: 100%.
- No clipped or over-wide page in any of the five viewports.
- 76 of 76 automated checks passed. Position held through 13/17/26/11/18 px, all handwriting modes, three densities, image, margin, gutter, heading, formula and table settings, header/footer toggles, rotation, Formula Lab, a quiz, Scroll ↔ Book, Forest Focus, full page and reload.

## 7. Performance (desktop Chrome; CPU ×4 approximates a slower device)

| Measure | Result |
|---|---|
| Open Book Mode: first spread / whole book (1280×800) | 0.40 s / 2.0 s (previous build: about 2.7 s to open) |
| Font, handwriting, density change: numbered spread / finished | 0.7–1.1 s / 1.4–2.2 s |
| Returning to a cached layout | a few ms to render |
| Cold repagination, CPU ×1: preview / numbered / finished | 6 ms / 0.7 s / 1.5 s |
| Cold repagination, CPU ×4: preview / numbered / finished | 26 ms / 4.1 s / 9.4 s; longest task 71 ms |
| Page turn: input to second frame, median / max | 19 ms / 33 ms |
| Turn animation frame gap (headless) | 16.7 ms |
| Elements on the visible spread (sample) | 83 |
| Elements in the whole document | 39,872 (previously 39,668): **not reduced**, because the chapters stay in the page for search and the Lab |
| JavaScript heap | 17 MB |

## 8. Limitations

- Real-device behaviour, S Pen, Samsung Internet and Firefox are unverified.
- The first composition for a new settings combination takes several seconds on a slow tablet. Until it finishes you see the pages at your position, and page turning waits.
- Page numbers change when layout settings change; your position is kept by passage.
- The proof PDF needs **Landscape** in the print dialog. Printing the whole book from the app is a very large job; it was generated here in batches.
- The other subjects' journals carry their own copy of the settings code and will probably reset the new paper colour to Ivory if they save preferences.
- If you saved this subject for offline use, remove and re-add it to get the new file.
- Not published to GitHub Pages.

## 9. Rebuild and retest

```powershell
python tools\book-engine\build.py
python tools\book-engine\test_book.py "$env:TEMP\book-test"
```
