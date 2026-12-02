# Subject Integration Guide (Slots 03–09+)

When adding a new subject HTML journal to **The Study Vault**:

1. **Create Subject Folder**: e.g. `subjects/subject-03/` (or a descriptive slug like `subjects/economics/`).
2. **Optimize & Place Files**:
   - Save the journal as `index.html` inside that folder.
   - Extract any embedded base64 images to `subjects/<id>/assets/images/*.webp` and add `loading="lazy"` on below-the-fold `<img>` tags.
   - Link shared vendor assets with relative paths (`../../assets/vendor/google-fonts.css`, `../../assets/vendor/katex/katex.min.css`, `../../assets/vendor/katex/katex.min.js`, `../../assets/vendor/katex/auto-render.min.js`).
3. **Add Library Home & Progress Bridge**:
   - Add `<a href="../../index.html">← Vault</a>` into the subject's top bar without obstructing existing controls.
   - Add `data-vault-subject="<id>"` to `<body>` and `<script src="../../assets/js/vault-bridge.js" defer></script>`.
4. **Update `subjects.json`**:
   - Copy `sample-subject-entry.json`, set `"id"`, `"title"`, `"category"`, `"description"`, `"path"`, `"cover"`, `"accent"`, `"tags"`, and set `"status": "available"`.
5. **Verify**:
   - Confirm no broken relative links or missing images.
   - Commit and push to `main` — GitHub Actions deploys automatically.
