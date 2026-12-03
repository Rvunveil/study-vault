enum UpdateStatus {
  upToDate,
  optionalAvailable,
  mandatoryRequired,
}

class UpdateManifest {
  const UpdateManifest({
    required this.appName,
    required this.packageId,
    required this.latestVersionName,
    required this.latestVersionCode,
    required this.minSupportedVersionCode,
    required this.mandatory,
    required this.apkUrl,
    required this.releaseNotes,
  });

  final String appName;
  final String packageId;
  final String latestVersionName;
  final int latestVersionCode;
  final int minSupportedVersionCode;
  final bool mandatory;
  final String apkUrl;
  final String releaseNotes;

  UpdateStatus evaluateAgainst(int installedVersionCode) {
    if (installedVersionCode < minSupportedVersionCode) {
      return UpdateStatus.mandatoryRequired;
    }
    if (latestVersionCode > installedVersionCode) {
      return mandatory
          ? UpdateStatus.mandatoryRequired
          : UpdateStatus.optionalAvailable;
    }
    return UpdateStatus.upToDate;
  }

  bool get hasTrustedDownloadUrl {
    final uri = Uri.tryParse(apkUrl);
    if (uri == null || uri.scheme.toLowerCase() != 'https') {
      return false;
    }
    final host = uri.host.toLowerCase();
    return host == 'github.com' ||
        host.endsWith('.github.com') ||
        host == 'rvunveil.github.io' ||
        host == 'objects.githubusercontent.com';
  }

  factory UpdateManifest.fromJson(Map<String, dynamic> json) {
    return UpdateManifest(
      appName: (json['appName'] ?? 'Term II').toString(),
      packageId: (json['packageId'] ?? 'io.rvunveil.term_ii').toString(),
      latestVersionName: (json['latestVersionName'] ?? '1.0.0').toString(),
      latestVersionCode: (json['latestVersionCode'] as num?)?.toInt() ?? 1,
      minSupportedVersionCode:
          (json['minSupportedVersionCode'] as num?)?.toInt() ?? 1,
      mandatory: json['mandatory'] == true,
      apkUrl: (json['apkUrl'] ??
              'https://github.com/Rvunveil/study-vault/releases/latest')
          .toString(),
      releaseNotes: (json['releaseNotes'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'appName': appName,
        'packageId': packageId,
        'latestVersionName': latestVersionName,
        'latestVersionCode': latestVersionCode,
        'minSupportedVersionCode': minSupportedVersionCode,
        'mandatory': mandatory,
        'apkUrl': apkUrl,
        'releaseNotes': releaseNotes,
      };
}
