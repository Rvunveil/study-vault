import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../config/vault_config.dart';
import '../models/subject_shelf.dart';
import '../models/update_manifest.dart';

enum CatalogSource { live, cached, bundled }

enum UpdateCheckPhase {
  idle,
  checking,
  upToDate,
  optionalAvailable,
  mandatoryRequired,
  unreachable,
}

class VaultService extends ChangeNotifier {
  VaultService({http.Client? httpClient})
      : _client = httpClient ?? http.Client();

  static const _kSubjectsCacheKey = 'term_ii:subjects_cache_v1';
  static const _kLastSyncedKey = 'term_ii:last_synced_iso_v1';
  static const _kWebTagKey = 'term_ii:web_shell_tag_v1';
  static const _kThemeKey = 'term_ii:theme_mode_v1';
  static const _kAutoHideFocusKey = 'term_ii:auto_hide_focus_v1';
  static const _kLastSubjectKey = 'term_ii:last_subject_id_v1';
  static const _kLastUrlKey = 'term_ii:last_vault_url_v1';
  static const _kDismissedUpdateKey = 'term_ii:dismissed_update_code_v1';
  static const _kMandatoryManifestKey = 'term_ii:verified_mandatory_v1';

  final http.Client _client;
  SharedPreferences? _prefs;
  bool _initialized = false;

  List<SubjectShelf> _subjects = const [];
  CatalogSource _catalogSource = CatalogSource.bundled;
  DateTime? _lastSyncedAt;
  String? _webShellTag;
  bool _syncingCatalog = false;
  String? _syncNotice;

  ThemeMode _themeMode = ThemeMode.system;
  bool _autoHideInFocus = true;
  String _lastSubjectId = VaultConfig.defaultSubjectId;
  String? _lastJournalUrl;

  String _versionName = '1.0.0';
  int _versionCode = 1;
  UpdateManifest? _updateManifest;
  UpdateCheckPhase _updatePhase = UpdateCheckPhase.idle;
  int _dismissedUpdateCode = 0;

  bool get isInitialized => _initialized;
  List<SubjectShelf> get subjects => _subjects;
  List<SubjectShelf> get availableSubjects =>
      _subjects.where((s) => s.isAvailable).toList(growable: false);
  List<SubjectShelf> get upcomingSubjects =>
      _subjects.where((s) => !s.isAvailable).toList(growable: false);
  CatalogSource get catalogSource => _catalogSource;
  DateTime? get lastSyncedAt => _lastSyncedAt;
  String? get webShellTag => _webShellTag;
  bool get syncingCatalog => _syncingCatalog;
  String? get syncNotice => _syncNotice;

  ThemeMode get themeMode => _themeMode;
  bool get autoHideInFocus => _autoHideInFocus;
  String get lastSubjectId => _lastSubjectId;
  String? get lastJournalUrl => _lastJournalUrl;

  String get versionName => _versionName;
  int get versionCode => _versionCode;
  UpdateManifest? get updateManifest => _updateManifest;
  UpdateCheckPhase get updatePhase => _updatePhase;

  bool get shouldShowOptionalUpdateBanner {
    final m = _updateManifest;
    return _updatePhase == UpdateCheckPhase.optionalAvailable &&
        m != null &&
        m.latestVersionCode > _dismissedUpdateCode;
  }

  SubjectShelf? get resumeSubject {
    for (final s in availableSubjects) {
      if (s.id == _lastSubjectId) return s;
    }
    return availableSubjects.isNotEmpty ? availableSubjects.first : null;
  }

  Future<void> initialize({bool syncOnline = true}) async {
    if (_initialized) return;
    _prefs = await SharedPreferences.getInstance();

    try {
      final info = await PackageInfo.fromPlatform();
      if (info.version.isNotEmpty) _versionName = info.version;
      _versionCode = int.tryParse(info.buildNumber) ?? 1;
    } catch (_) {
      // Safe fallback in headless unit tests
    }

    _themeMode = _decodeTheme(_prefs?.getString(_kThemeKey));
    _autoHideInFocus = _prefs?.getBool(_kAutoHideFocusKey) ?? true;
    _lastSubjectId =
        _prefs?.getString(_kLastSubjectKey) ?? VaultConfig.defaultSubjectId;
    _lastJournalUrl = _prefs?.getString(_kLastUrlKey);
    _webShellTag = _prefs?.getString(_kWebTagKey);
    _dismissedUpdateCode = _prefs?.getInt(_kDismissedUpdateKey) ?? 0;

    final iso = _prefs?.getString(_kLastSyncedKey);
    if (iso != null) _lastSyncedAt = DateTime.tryParse(iso);

    // Load cached or bundled subject catalog immediately so UI never stalls
    final cachedJson = _prefs?.getString(_kSubjectsCacheKey);
    if (cachedJson != null && cachedJson.isNotEmpty) {
      try {
        _subjects = parseSubjectsList(cachedJson);
        _catalogSource = CatalogSource.cached;
      } catch (_) {
        await _loadBundledSubjects();
      }
    } else {
      await _loadBundledSubjects();
    }

    // Apply previously verified mandatory update policy if the installed APK is still below minimum
    final savedMandatoryRaw = _prefs?.getString(_kMandatoryManifestKey);
    if (savedMandatoryRaw != null && savedMandatoryRaw.isNotEmpty) {
      try {
        final saved = UpdateManifest.fromJson(
          jsonDecode(savedMandatoryRaw) as Map<String, dynamic>,
        );
        if (saved.evaluateAgainst(_versionCode) ==
            UpdateStatus.mandatoryRequired) {
          _updateManifest = saved;
          _updatePhase = UpdateCheckPhase.mandatoryRequired;
        } else {
          await _prefs?.remove(_kMandatoryManifestKey);
        }
      } catch (_) {}
    }

    _initialized = true;
    notifyListeners();

    if (syncOnline) {
      // Non-blocking background checks for live catalog + APK update manifest
      unawaited(refreshAllOnline());
    }
  }

  Future<void> _loadBundledSubjects() async {
    try {
      final raw = await rootBundle.loadString('assets/fallback/subjects.json');
      _subjects = parseSubjectsList(raw);
      _catalogSource = CatalogSource.bundled;
    } catch (_) {
      _subjects = const [];
    }
  }

  static List<SubjectShelf> parseSubjectsList(String rawJson) {
    final decoded = jsonDecode(rawJson);
    if (decoded is! List) {
      throw const FormatException('Expected JSON array for subjects');
    }
    final list = decoded
        .whereType<Map<String, dynamic>>()
        .map(SubjectShelf.fromJson)
        .toList(growable: false);
    if (list.isEmpty) {
      throw const FormatException('Subjects list cannot be empty');
    }
    return list;
  }

  Future<void> refreshAllOnline() async {
    await Future.wait([
      refreshCatalog(),
      checkForUpdates(),
    ]);
  }

  Future<bool> refreshCatalog() async {
    if (_syncingCatalog) return false;
    _syncingCatalog = true;
    _syncNotice = null;
    notifyListeners();

    try {
      final uri = Uri.parse(VaultConfig.subjectsManifestUrl).replace(
        queryParameters: {'_t': '${DateTime.now().millisecondsSinceEpoch}'},
      );
      final resp = await _client.get(
        uri,
        headers: const {'Cache-Control': 'no-cache'},
      ).timeout(const Duration(seconds: 7));

      if (resp.statusCode == 200) {
        final parsed = parseSubjectsList(resp.body);
        _subjects = parsed;
        _catalogSource = CatalogSource.live;
        _lastSyncedAt = DateTime.now();
        await _prefs?.setString(_kSubjectsCacheKey, resp.body);
        await _prefs?.setString(
            _kLastSyncedKey, _lastSyncedAt!.toIso8601String());

        // Read lightweight sw.js shell cache version string for transparency
        await _fetchWebShellTag();

        _syncNotice = 'Synced live from Study Vault';
        return true;
      }
      _syncNotice = 'Server returned HTTP ${resp.statusCode}; using local shelf';
      return false;
    } catch (_) {
      if (_catalogSource == CatalogSource.live) {
        _catalogSource = CatalogSource.cached;
      }
      _syncNotice = 'Offline — using saved Study Vault catalog';
      return false;
    } finally {
      _syncingCatalog = false;
      notifyListeners();
    }
  }

  Future<void> _fetchWebShellTag() async {
    try {
      final uri = Uri.parse(VaultConfig.serviceWorkerUrl).replace(
        queryParameters: {'_t': '${DateTime.now().millisecondsSinceEpoch}'},
      );
      final resp = await _client.get(
        uri,
        headers: const {'Cache-Control': 'no-cache'},
      ).timeout(const Duration(seconds: 5));
      if (resp.statusCode == 200) {
        final match = RegExp(r"SHELL_CACHE\s*=\s*'([^']+)'").firstMatch(resp.body);
        if (match != null && match.group(1) != null) {
          _webShellTag = match.group(1);
          await _prefs?.setString(_kWebTagKey, _webShellTag!);
        }
      }
    } catch (_) {}
  }

  Future<UpdateCheckPhase> checkForUpdates() async {
    final priorMandatory = _updatePhase == UpdateCheckPhase.mandatoryRequired;
    _updatePhase = UpdateCheckPhase.checking;
    notifyListeners();

    try {
      final uri = Uri.parse(VaultConfig.updateManifestUrl).replace(
        queryParameters: {'_t': '${DateTime.now().millisecondsSinceEpoch}'},
      );
      final resp = await _client.get(
        uri,
        headers: const {'Cache-Control': 'no-cache'},
      ).timeout(const Duration(seconds: 6));

      if (resp.statusCode == 200) {
        final jsonMap = jsonDecode(resp.body) as Map<String, dynamic>;
        final manifest = UpdateManifest.fromJson(jsonMap);
        _updateManifest = manifest;

        final evaluated = manifest.evaluateAgainst(_versionCode);
        switch (evaluated) {
          case UpdateStatus.upToDate:
            _updatePhase = UpdateCheckPhase.upToDate;
            await _prefs?.remove(_kMandatoryManifestKey);
          case UpdateStatus.optionalAvailable:
            _updatePhase = UpdateCheckPhase.optionalAvailable;
            await _prefs?.remove(_kMandatoryManifestKey);
          case UpdateStatus.mandatoryRequired:
            _updatePhase = UpdateCheckPhase.mandatoryRequired;
            if (manifest.hasTrustedDownloadUrl) {
              await _prefs?.setString(
                _kMandatoryManifestKey,
                jsonEncode(manifest.toJson()),
              );
            }
        }
        notifyListeners();
        return _updatePhase;
      }
    } catch (_) {
      // Unreachable update server must never brick the app unless an already
      // persisted verified mandatory policy explicitly requires updating.
    }

    _updatePhase = priorMandatory && _updateManifest != null
        ? UpdateCheckPhase.mandatoryRequired
        : UpdateCheckPhase.unreachable;
    notifyListeners();
    return _updatePhase;
  }

  Future<void> dismissOptionalUpdate() async {
    final code = _updateManifest?.latestVersionCode ?? 0;
    if (code > 0) {
      _dismissedUpdateCode = code;
      await _prefs?.setInt(_kDismissedUpdateKey, code);
      notifyListeners();
    }
  }

  Future<void> recordOpenedSubject(String subjectId, {String? url}) async {
    _lastSubjectId = subjectId;
    await _prefs?.setString(_kLastSubjectKey, subjectId);
    if (url != null && url.isNotEmpty) {
      _lastJournalUrl = url;
      await _prefs?.setString(_kLastUrlKey, url);
    }
    notifyListeners();
  }

  Future<void> recordLastUrl(String url) async {
    if (url.isEmpty) return;
    _lastJournalUrl = url;
    await _prefs?.setString(_kLastUrlKey, url);
  }

  Future<void> setThemeMode(ThemeMode mode) async {
    _themeMode = mode;
    await _prefs?.setString(_kThemeKey, _encodeTheme(mode));
    notifyListeners();
  }

  Future<void> setAutoHideInFocus(bool value) async {
    _autoHideInFocus = value;
    await _prefs?.setBool(_kAutoHideFocusKey, value);
    notifyListeners();
  }

  static ThemeMode _decodeTheme(String? raw) {
    return switch (raw) {
      'dark' => ThemeMode.dark,
      'light' => ThemeMode.light,
      _ => ThemeMode.system,
    };
  }

  static String _encodeTheme(ThemeMode mode) {
    return switch (mode) {
      ThemeMode.dark => 'dark',
      ThemeMode.light => 'light',
      ThemeMode.system => 'system',
    };
  }

  @override
  void dispose() {
    _client.close();
    super.dispose();
  }
}
