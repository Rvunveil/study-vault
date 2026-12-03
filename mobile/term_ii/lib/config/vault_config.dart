class VaultConfig {
  VaultConfig._();

  static const String appName = 'Term II';
  static const String monogram = 'II';
  static const String packageId = 'io.rvunveil.term_ii';

  static const String repoUrl = 'https://github.com/Rvunveil/study-vault';
  static const String releasesUrl =
      'https://github.com/Rvunveil/study-vault/releases';

  static const String vaultBaseUrl = 'https://rvunveil.github.io/study-vault/';
  static const String subjectsManifestUrl =
      'https://rvunveil.github.io/study-vault/subjects.json';
  static const String serviceWorkerUrl =
      'https://rvunveil.github.io/study-vault/sw.js';
  static const String updateManifestUrl =
      'https://rvunveil.github.io/study-vault/mobile/update-manifest.json';

  static const String primaryEntryUrl =
      'https://rvunveil.github.io/study-vault/subjects/cost-management/Executive_Costing_Journal.html';

  static const String defaultSubjectId = 'cost-management';

  /// Determines whether [uri] belongs inside Term II's in-app WebView
  /// rather than handing off to the Android system browser.
  static bool isAllowedInAppUri(Uri uri) {
    final scheme = uri.scheme.toLowerCase();
    if (scheme == 'about' || scheme == 'data' || scheme == 'blob') {
      return true;
    }
    if (scheme != 'https') {
      return false;
    }
    if (uri.host.toLowerCase() != 'rvunveil.github.io') {
      return false;
    }
    final path = uri.path;
    return path == '/study-vault' || path.startsWith('/study-vault/');
  }

  static String subjectUrl(String relativePath, String entryFile) {
    final normalizedPath =
        relativePath.endsWith('/') ? relativePath : '$relativePath/';
    return '$vaultBaseUrl$normalizedPath$entryFile';
  }
}
