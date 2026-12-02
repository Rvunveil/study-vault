# The Study Vault

> *"One library. Nine subjects. One place to master everything."*

A lightweight, static, multi-subject digital university library built for **GitHub Pages** and optimised for the **Samsung Galaxy Tab S9 FE+** (landscape and portrait) as well as desktop and mobile browsers.

---

## Architecture Overview

Each academic subject lives in its own independent directory under `subjects/<subject-id>/` so opening the homepage (`index.html`) loads **only** the lightweight library shell (`~30 KB` + `subjects.json` + small SVG covers) and **never** downloads the full multi-megabyte study journals until you open one.

```text
study-vault/
├── index.html                          # Central Study Vault homepage
├── 404.html                            # Subpath-aware fallback page
├── subjects.json                       # Central 9-slot registry (edit this to add subjects!)
├── manifest.webmanifest                # Optional PWA installability
├── sw.js                               # Lightweight shell + opt-in per-subject offline cache
├── .nojekyll                           # Ensures GitHub Pages serves all files as-is
├── robots.txt
├── .github/workflows/deploy.yml        # Official GitHub Actions Pages deployment
├── assets/
│   ├── css/ (library.css, responsive.css)
│   ├── js/  (progress.js, subjects.js, library.js, vault-bridge.js)
│   ├── data/ (search-index.json, offline-manifests.json)
│   ├── images/subject-covers/          # Custom bookplate SVG covers
│   ├── icons/vault-icon.svg
│   └── vendor/                         # Locally bundled Google Fonts + KaTeX 0.16.11
└── subjects/
    ├── cost-management/                # Slot 01 (Available)
    ├── operations-management/          # Slot 02 (Available)
    ├── subject-03/ ... subject-09/     # Slots 03–09 (Coming Soon placeholders)
    └── _template/                      # Reusable integration template
```

---

## How to Deploy to GitHub & Enable GitHub Pages

1. **Create a GitHub repository** (for example `study-vault`, **Public** if using a GitHub Free account).
2. **Push the folder contents** to the `main` branch:
   ```bash
   cd study-vault
   git init -b main
   git add .
   git commit -m "Deploy The Study Vault"
   git remote add origin https://github.com/<your-username>/study-vault.git
   git push -u origin main
   ```
3. **Enable GitHub Pages via GitHub Actions**:
   - Open your repository on GitHub → **Settings** → **Pages**.
   - Under **Build and deployment → Source**, select **GitHub Actions**.
4. **Automatic Deployment**:
   - `.github/workflows/deploy.yml` validates `index.html`, `subjects.json`, and `.nojekyll`, uploads the artifact, and publishes your live site at:
     `https://<your-username>.github.io/<repo-name>/`

---

## How to Add Future Subjects (Slots 03–09 and Beyond)

Adding a new completed subject HTML journal requires **no changes** to `index.html` or `library.js`:

1. **Create or replace the subject folder**, e.g. `subjects/subject-03/` (or rename to `subjects/economics/`):
   - Place the journal as `index.html` inside that folder and keep its extracted WebP images inside `subjects/<id>/assets/images/`.
   - Use relative paths (`./assets/...` for subject files; `../../assets/vendor/...` if reusing shared KaTeX/fonts).
   - Optionally add a `← Vault` link (`href="../../index.html"`) in the journal's top bar and include `<script src="../../assets/js/vault-bridge.js" defer></script>` plus `<body data-vault-subject="<id>">` so the library tracks reading progress.
2. **Update `subjects.json`**:
   - Locate the matching slot (e.g. `"id": "subject-03"`), update `"title"`, `"category"`, `"description"`, `"path"`, `"cover"`, `"accent"`, `"tags"`, and change `"status"` from `"coming-soon"` to `"available"`.
   - See `subjects/_template/sample-subject-entry.json` for a ready-to-copy JSON template.
3. **(Optional) Update `assets/data/search-index.json` & `offline-manifests.json`** if you want global on-demand search and offline size badges for the new subject.
4. **Commit and push to `main`** — GitHub Actions automatically updates the live site!

---

## Preserving Study Progress & Offline Mode

- **Per-Subject Isolation**: Every journal keeps its own native `localStorage` keys (`exec_costing_journal_v1`, `om_executive_journal_v1`), while `vault-bridge.js` writes a separate summary under `studyvault:progress:v1:<subject-id>`.
- **Browser/Device Scope**: Static GitHub Pages has no backend database; progress is saved locally per browser/device. Use **Export Vault Backup JSON** on the homepage (or inside a journal's Memory Lab) to back up or move progress between your Samsung Galaxy Tab S9 FE+ and desktop browser.
- **Opt-In Offline Caching**: On the homepage, click **Make Offline (~MB)** on any available subject card to cache only that subject's files via the Service Worker Cache API, or click **Offline Ready ✓ (Remove)** to free space.
