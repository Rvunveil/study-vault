# Subject Integration Guide (Slots 04–09+ & Future Updates)

When adding a new HTML study journal (e.g. **"Add this as Subject 04"**) in **The Study Vault**:

## 1. Automatic Global Settings Inheritance (Zero Manual Reconfiguration)
Every subject journal hosted under `subjects/<subject-id>/` connects automatically to the central **Study Vault Global Settings (`studyvault:preferences:v1`)**, **Unified 6-Section Settings UI**, **Content-Aware Book Engine**, and **Forest Focus Sanctuary**:

1. Set `<body data-vault-subject="<subject-id>">` (e.g. `data-vault-subject="subject-04"`).
2. Add before `</head>`:
   ```html
   <link rel="stylesheet" href="../../assets/css/studyvault-hw-fonts.css">
   <link rel="stylesheet" href="../../assets/css/studyvault-settings.css">
   <link rel="stylesheet" href="../../assets/css/studyvault-forest.css">
   <link rel="stylesheet" href="../../assets/css/studyvault-book.css">
   ```
3. Add before `</body>`:
   ```html
   <script src="../../assets/js/vault-bridge.js" defer></script>
   <script src="../../assets/js/studyvault-settings.js" defer></script>
   <script src="../../assets/js/studyvault-settings-ui.js" defer></script>
   <script src="../../assets/js/studyvault-forest.js" defer></script>
   <script src="../../assets/js/studyvault-book.js" defer></script>
   <script src="../../assets/js/studyvault-adapter.js" defer></script>
   ```
   See `subjects/_template/future-subject-adapter.html` for a complete ready-to-run reference.

## 2. Adding the Subject Card to `subjects.json`
1. Copy the HTML (and companion `assets/` folder if any) into `subjects/<subject-id>/`.
2. Update the matching slot in `subjects.json` (`"id"`, `"title"`, `"category"`, `"description"`, `"path"`, `"entry"`, `"cover"`, `"accent"`, `"tags"`, `"status": "available"`).
3. Push to `main` — GitHub Actions validates `subjects.json` and deploys automatically.

## 3. Global vs Subject-Specific Boundary
- **Global (`studyvault:preferences:v1`)**: Handwriting ON/OFF & 3 personalities (`Focus-Friendly`, `Neat Notebook`, `Expressive Studygram`), Body/Heading/Formula/Table/Caption sizes, Line/Letter/Paragraph spacing, Scroll/Book Mode, Page Density & Margins, Image & Table styles, Theme (Day/Evening), Focus Timer & Sound defaults.
- **Strictly Isolated Per Subject**: `studyvault:progress:v1:<subject-id>`, `studyvault:anchor:v1:<subject-id>`, and each journal's native Formula Lab / Flashcard FSRS / Quiz history keys (`om_executive_journal_v1`, `macro_study_learning_v1`, `exec_costing_journal_v1`).
