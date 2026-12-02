# Subject Integration Guide (Slots 04–09+ & Future Updates)

When adding a new untouched study HTML journal (or updating an existing one) in **The Study Vault**:

## Adding a New Subject (Slots 04–09)
1. **Create Subject Folder**: e.g. `subjects/finance/` (or use `subjects/subject-04/`).
2. **Copy Original Files Without Editing**:
   - Place the untouched HTML journal inside that folder preserving its exact original filename.
   - If the journal relies on local relative assets (`assets/images/...`, `assets/fonts/...`, `assets/katex/...`), copy that accompanying directory alongside the HTML with identical relative paths.
3. **Update `subjects.json`**:
   - Copy `sample-subject-entry.json`, set `"id"`, `"title"`, `"category"`, `"description"`, `"path"`, `"entry"` (exact HTML filename), `"cover"`, `"accent"`, `"tags"`, and `"status": "available"`.
4. **Verify & Push**:
   - Ensure Git stores `.html` and assets cleanly (covered by `.gitattributes` `binary` rule).
   - Commit and push to `main` — GitHub Actions deploys automatically.

## Updating an Existing Subject (Zero-Edit Replacement)
When replacing an existing subject with a newer version of its HTML file:
1. Overwrite only the target subject's HTML file (and its accompanying `assets/` folder if updated) inside its existing `subjects/<slug>/` directory.
2. Keep the exact filename (or update `"entry"` in `subjects.json` if the filename changed) without duplicating its card or altering other subjects.
3. Commit cleanly (never rewrite/force-push Git history so older versions stay recoverable) and verify SHA-256 parity after pushing.
