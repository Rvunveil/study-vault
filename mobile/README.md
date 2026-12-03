# Term II — Android Tablet Companion for The Study Vault

**Term II** (`io.rvunveil.term_ii`) is the native Flutter/Dart Android companion app for [The Study Vault](https://rvunveil.github.io/study-vault/), tailored for wide-screen tablet reading and S Pen annotation on devices such as the **Samsung Galaxy Tab S9 FE+**.

---

## Why Flutter WebView Shell Instead of Trusted Web Activity (TWA)?

1. **Custom Executive Shell & Brand Identity**: A bespoke Flutter shell provides the obsidian & warm brass **II** monogram splash, crisp stationery landing shelf, offline/retry handling, and update gate—none of which can replace the native browser frame before content paints in a TWA.
2. **GitHub Pages Subpath Compatibility**: The Study Vault is hosted under `https://rvunveil.github.io/study-vault/`, whereas TWA Digital Asset Links (`/.well-known/assetlinks.json`) require root domain control (`https://rvunveil.github.io/.well-known/assetlinks.json`), which lives outside this repository.
3. **Full Preservation of Web Capabilities**: `webview_flutter` + `webview_flutter_android` preserves DOM `localStorage` (`studyvault:preferences:v1`, `studyvault:progress:v1:*`, `studyvault:highlights:v1:*`, subject stores), `IndexedDB`, wide-viewport layout, two-way Book Mode page-turn swipes, Forest Focus Mode ambient audio, and Samsung S Pen highlighting without duplicating any journal HTML.
4. **Domain Boundary Safety**: In-app navigation is strictly allowlisted to `https://rvunveil.github.io/study-vault/...`; external links (such as GitHub Releases) hand off cleanly to the system browser.

---

## Project Layout

```text
study-vault/
├── mobile/
│   ├── README.md                        # This setup, signing, and release guide
│   ├── update-manifest.json             # Remote APK version check manifest (GitHub Pages)
│   └── term_ii/
│       ├── lib/
│       │   ├── config/vault_config.dart # Live Study Vault URLs & allowlist
│       │   ├── models/                  # SubjectShelf & UpdateManifest models
│       │   ├── services/vault_service.dart
│       │   ├── theme/term_ii_theme.dart # Obsidian / Ivory / Warm Brass stationery tokens
│       │   ├── widgets/term_ii_mark.dart# Bespoke Roman-numeral II emblem painter
│       │   └── screens/                 # Splash, Home Shelf, Live WebView Reader, Settings
│       ├── android/                     # Adaptive & legacy II icons, obsidian splash, Gradle signing
│       └── test/term_ii_test.dart       # Unit & tablet/phone widget tests
└── .github/workflows/android-release.yml
```

---

## Local Build & Verification Commands

Run from `mobile/term_ii`:

```bash
flutter pub get
flutter analyze --no-fatal-infos
flutter test
flutter build apk --debug
flutter build apk --release
```

Generated APKs land in `mobile/term_ii/build/app/outputs/flutter-apk/`:
- `app-debug.apk` — Immediate sideload/testing APK.
- `app-release.apk` — Production APK (signed with your release keystore when configured; otherwise falls back to debug signing only for local verification).

---

## Release Keystore Setup (Required for Production Releases)

Never commit `.jks`, `.keystore`, `.p12`, or `key.properties` files to Git (all are ignored in `mobile/term_ii/.gitignore`).

### 1. Generate an Upload / Release Keystore Locally

```bash
keytool -genkey -v \
  -keystore upload-keystore.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias term_ii
```

Store `upload-keystore.jks` safely in your password manager (never inside the repository).

### 2. Local Release Signing (Optional for local builds)

Create `mobile/term_ii/android/key.properties` (git-ignored):

```properties
storePassword=YOUR_STORE_PASSWORD
keyPassword=YOUR_KEY_PASSWORD
keyAlias=term_ii
storeFile=../upload-keystore.jks
```

### 3. GitHub Actions Automated Signed Release

Add four repository secrets in **GitHub → Settings → Secrets and variables → Actions**:

| Secret Name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64 encoding of `upload-keystore.jks` (`base64 -w 0 upload-keystore.jks` on Linux/macOS or `[Convert]::ToBase64String([IO.File]::ReadAllBytes("upload-keystore.jks"))` in PowerShell) |
| `ANDROID_STORE_PASSWORD` | Your keystore password |
| `ANDROID_KEY_ALIAS` | `term_ii` |
| `ANDROID_KEY_PASSWORD` | Your key password |

---

## Publishing a New App Update

1. Increment `version` in `mobile/term_ii/pubspec.yaml` (for example `1.1.0+2`, where `+2` is `versionCode`).
2. Commit and push a release tag matching `term-ii-v*` (for example `git tag term-ii-v1.1.0 && git push origin term-ii-v1.1.0`).
3. Wait for the **Build and Release Term II Android APK** GitHub Action to attach the signed APK to GitHub Releases.
4. Update `mobile/update-manifest.json` (`latestVersionName`, `latestVersionCode`, `minSupportedVersionCode`, `mandatory`, `apkUrl`, `releaseNotes`) and push to `main` so existing Term II installs detect the update from `https://rvunveil.github.io/study-vault/mobile/update-manifest.json`.

---

## Installing on Samsung Galaxy Tab S9 FE+

1. Transfer `Term_II-v1.0.0-debug.apk` (or signed release APK from GitHub Releases) to your tablet.
2. Tap the APK in **My Files** (enable **Install unknown apps** for My Files/Chrome if prompted by One UI).
3. Launch **Term II** — Cost & Management Accounting is featured ready-to-read alongside Operations Management and Macroeconomics.
4. Tap **Sync Catalog** in the masthead or **Settings & Updates** whenever new subjects go live in The Study Vault.

### Current Limitations & Owner Action Checklist
- **Release Signing Keystore**: Until `ANDROID_KEYSTORE_BASE64` and matching passwords are added to GitHub Secrets, local/CI `app-release.apk` falls back to the Android debug signing key. Do not mix debug-signed and release-signed upgrades on the same device without uninstalling first.
- **Physical Device Check**: Tested via automated Flutter unit/widget tests (`1280×800` tablet & `400×800` portrait) and local Android build; physical Samsung Galaxy Tab S9 FE+ S Pen hardware validation requires sideloading onto your tablet.
