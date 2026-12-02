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
    ├── operations-management/          # Slot 01 · Premium_Digital_Study_Journal.html (original, unmodified)
    ├── macroeconomics/                 # Slot 02 · Macroeconomics_Premium_Study_Journal.html + assets/ (original, unmodified)
    ├── cost-management/                # Slot 03 · Executive_Costing_Journal.html (original, unmodified)
    ├── subject-04/ ... subject-09/     # Slots 04–09 (Coming Soon placeholders)
    └── _template/                      # Reusable integration guide & sample entry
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

## How to Add or Update Subjects (Slots 04–09 & Future Updates)

Adding a new untouched HTML journal (or replacing an existing subject with a newer version) requires **no edits** to the HTML journal itself or to `library.js`:

1. **Create or update the subject folder**, e.g. `subjects/subject-04/` or an existing `subjects/<slug>/`:
   - Place the untouched HTML journal inside that folder keeping its exact filename, and copy any companion `assets/` directory with identical relative paths.
2. **Update `subjects.json`**:
   - Locate the matching slot (e.g. `"id": "subject-04"`), update `"title"`, `"category"`, `"description"`, `"path"`, `"entry"` (the exact `.html` filename), `"cover"`, `"accent"`, `"tags"`, and change `"status"` from `"coming-soon"` to `"available"`.
   - For future updates to an existing subject, replace the HTML (and `assets/` if changed) at its existing `subjects/<slug>/` path—never duplicate the card and keep Git history intact.
   - See `subjects/_template/sample-subject-entry.json` and `subjects/_template/README_SUBJECT_INTEGRATION.md`.
3. **Commit and push to `main`** — GitHub Actions automatically validates `subjects.json` and deploys the updated Study Vault.

---

## Preserving Study Progress & Offline Mode

- **Per-Subject Isolation**: Every journal keeps its own native `localStorage` keys (`exec_costing_journal_v1`, `om_executive_journal_v1`), while `vault-bridge.js` writes a separate summary under `studyvault:progress:v1:<subject-id>`.
- **Browser/Device Scope**: Static GitHub Pages has no backend database; progress is saved locally per browser/device. Use **Export Vault Backup JSON** on the homepage (or inside a journal's Memory Lab) to back up or move progress between your Samsung Galaxy Tab S9 FE+ and desktop browser.
- **Opt-In Offline Caching**: On the homepage, click **Make Offline (~MB)** on any available subject card to cache only that subject's files via the Service Worker Cache API, or click **Offline Ready ✓ (Remove)** to free space.
