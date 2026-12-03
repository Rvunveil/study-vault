import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:term_ii/config/vault_config.dart';
import 'package:term_ii/models/subject_shelf.dart';
import 'package:term_ii/models/update_manifest.dart';
import 'package:term_ii/screens/home_screen.dart';
import 'package:term_ii/screens/settings_screen.dart';
import 'package:term_ii/services/vault_service.dart';
import 'package:term_ii/theme/term_ii_theme.dart';

String _sampleSubjectsJson() => jsonEncode([
      {
        'id': 'operations-management',
        'slot': 1,
        'title': 'Operations Management',
        'category': 'Operations & Supply Chain',
        'description':
            'Q vs P inventory systems, PERT/CPM & project crashing, seasonal aggregate planning.',
        'path': 'subjects/operations-management/',
        'entry': 'Premium_Digital_Study_Journal.html',
        'status': 'available',
        'accent': '#5FB3C2',
        'cases': 6,
        'tags': ['EOQ', 'PERT', 'CPM'],
      },
      {
        'id': 'macroeconomics',
        'slot': 2,
        'title': 'Macroeconomics — Must-Do Questions',
        'category': 'Economics & Policy',
        'description':
            'Budget deficits, RBI monetary policy & MPC votes, business cycles.',
        'path': 'subjects/macroeconomics/',
        'entry': 'Macroeconomics_Premium_Study_Journal.html',
        'status': 'available',
        'accent': '#9C6ADE',
        'cases': 7,
        'tags': ['RBI', 'GDP'],
      },
      {
        'id': 'cost-management',
        'slot': 3,
        'title': 'Cost & Management Accounting',
        'category': 'Accounting',
        'description':
            'Marginal costing, CVP & break-even analysis, standard costing variances.',
        'path': 'subjects/cost-management/',
        'entry': 'Executive_Costing_Journal.html',
        'status': 'available',
        'accent': '#C4A46A',
        'cases': 6,
        'tags': ['Accounting', 'BEP'],
      },
      {
        'id': 'subject-04',
        'slot': 4,
        'title': 'Subject 04',
        'category': 'Upcoming Shelf',
        'description': 'Reserved slot in The Study Vault.',
        'path': 'subjects/subject-04/',
        'entry': 'index.html',
        'status': 'coming-soon',
        'accent': '#7041A6',
        'tags': ['Upcoming'],
      },
    ]);

Future<VaultService> _createReadyVault({
  bool optionalUpdate = false,
  bool mandatoryUpdate = false,
}) async {
  final client = MockClient((request) async {
    final path = request.url.path;
    if (path.endsWith('/subjects.json')) {
      return http.Response.bytes(
        utf8.encode(_sampleSubjectsJson()),
        200,
        headers: const {'content-type': 'application/json; charset=utf-8'},
      );
    }
    if (path.endsWith('/sw.js')) {
      return http.Response(
        "const SHELL_CACHE = 'study-vault-shell-v8';",
        200,
      );
    }
    if (path.endsWith('/mobile/update-manifest.json')) {
      return http.Response.bytes(
        utf8.encode(
          jsonEncode({
            'appName': 'Term II',
            'packageId': VaultConfig.packageId,
            'latestVersionName':
                optionalUpdate || mandatoryUpdate ? '1.2.0' : '1.0.0',
            'latestVersionCode': optionalUpdate || mandatoryUpdate ? 2 : 1,
            'minSupportedVersionCode': mandatoryUpdate ? 2 : 1,
            'mandatory': mandatoryUpdate,
            'apkUrl': 'https://github.com/Rvunveil/study-vault/releases/latest',
            'releaseNotes': 'Release 1.2.0 highlights.',
          }),
        ),
        200,
        headers: const {'content-type': 'application/json; charset=utf-8'},
      );
    }
    return http.Response('Not found', 404);
  });
  final vault = VaultService(httpClient: client);
  await vault.initialize(syncOnline: false);
  await vault.refreshAllOnline();
  return vault;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues(<String, Object>{});
  });

  group('VaultConfig URL allowlist', () {
    test('permits Study Vault pages and WebView internal schemes', () {
      expect(
        VaultConfig.isAllowedInAppUri(
          Uri.parse(VaultConfig.primaryEntryUrl),
        ),
        isTrue,
      );
      expect(
        VaultConfig.isAllowedInAppUri(Uri.parse(VaultConfig.vaultBaseUrl)),
        isTrue,
      );
      expect(
        VaultConfig.isAllowedInAppUri(Uri.parse('about:blank')),
        isTrue,
      );
      expect(
        VaultConfig.isAllowedInAppUri(
          Uri.parse('blob:https://rvunveil.github.io/abc-123'),
        ),
        isTrue,
      );
    });

    test('blocks external domains, HTTP downgrade, and prefix spoofing', () {
      expect(
        VaultConfig.isAllowedInAppUri(Uri.parse('https://example.com/study')),
        isFalse,
      );
      expect(
        VaultConfig.isAllowedInAppUri(
          Uri.parse('http://rvunveil.github.io/study-vault/'),
        ),
        isFalse,
      );
      expect(
        VaultConfig.isAllowedInAppUri(
          Uri.parse('https://rvunveil.github.io/study-vault-phish/'),
        ),
        isFalse,
      );
    });
  });

  group('UpdateManifest evaluation and trust rules', () {
    test('evaluates upToDate, optionalAvailable, and mandatoryRequired', () {
      const current = UpdateManifest(
        appName: 'Term II',
        packageId: VaultConfig.packageId,
        latestVersionName: '1.0.0',
        latestVersionCode: 1,
        minSupportedVersionCode: 1,
        mandatory: false,
        apkUrl: 'https://github.com/Rvunveil/study-vault/releases/latest',
        releaseNotes: 'Initial release.',
      );
      expect(current.evaluateAgainst(1), UpdateStatus.upToDate);
      expect(current.hasTrustedDownloadUrl, isTrue);

      const optional = UpdateManifest(
        appName: 'Term II',
        packageId: VaultConfig.packageId,
        latestVersionName: '1.1.0',
        latestVersionCode: 2,
        minSupportedVersionCode: 1,
        mandatory: false,
        apkUrl:
            'https://github.com/Rvunveil/study-vault/releases/download/term-ii-v1.1.0/term-ii-v1.1.0-release.apk',
        releaseNotes: 'S Pen stability polish.',
      );
      expect(optional.evaluateAgainst(1), UpdateStatus.optionalAvailable);

      const forcedMin = UpdateManifest(
        appName: 'Term II',
        packageId: VaultConfig.packageId,
        latestVersionName: '2.0.0',
        latestVersionCode: 4,
        minSupportedVersionCode: 3,
        mandatory: false,
        apkUrl:
            'https://objects.githubusercontent.com/github-production-release-asset/term-ii.apk',
        releaseNotes: 'Security baseline bump.',
      );
      expect(forcedMin.evaluateAgainst(2), UpdateStatus.mandatoryRequired);
      expect(forcedMin.hasTrustedDownloadUrl, isTrue);
    });

    test('rejects untrusted or insecure APK download URLs', () {
      const badHost = UpdateManifest(
        appName: 'Term II',
        packageId: VaultConfig.packageId,
        latestVersionName: '1.2.0',
        latestVersionCode: 2,
        minSupportedVersionCode: 1,
        mandatory: false,
        apkUrl: 'https://evil-cdn.example.com/term-ii.apk',
        releaseNotes: '',
      );
      expect(badHost.hasTrustedDownloadUrl, isFalse);

      const insecureHttp = UpdateManifest(
        appName: 'Term II',
        packageId: VaultConfig.packageId,
        latestVersionName: '1.2.0',
        latestVersionCode: 2,
        minSupportedVersionCode: 1,
        mandatory: false,
        apkUrl: 'http://github.com/Rvunveil/study-vault/releases/latest',
        releaseNotes: '',
      );
      expect(insecureHttp.hasTrustedDownloadUrl, isFalse);
    });
  });

  group('SubjectShelf catalog parsing', () {
    test('parses Study Vault subjects accurately', () {
      final list = VaultService.parseSubjectsList(_sampleSubjectsJson());
      expect(list.length, 4);
      final available = list.where((s) => s.isAvailable).toList();
      expect(available.length, 3);

      final SubjectShelf costing =
          available.firstWhere((s) => s.id == 'cost-management');
      expect(costing.url, VaultConfig.primaryEntryUrl);
      expect(costing.slotLabel, '03');
      expect(costing.cases, 6);
    });
  });

  group('VaultService live sync and update lifecycle', () {
    test('syncs subjects, checks optional update, and allows dismissal',
        () async {
      final client = MockClient((request) async {
        final path = request.url.path;
        if (path.endsWith('/subjects.json')) {
          return http.Response.bytes(
            utf8.encode(_sampleSubjectsJson()),
            200,
            headers: const {'content-type': 'application/json; charset=utf-8'},
          );
        }
        if (path.endsWith('/sw.js')) {
          return http.Response(
            "const SHELL_CACHE = 'study-vault-shell-v9';",
            200,
          );
        }
        if (path.endsWith('/mobile/update-manifest.json')) {
          return http.Response.bytes(
            utf8.encode(
              jsonEncode({
                'appName': 'Term II',
                'packageId': VaultConfig.packageId,
                'latestVersionName': '1.2.0',
                'latestVersionCode': 2,
                'minSupportedVersionCode': 1,
                'mandatory': false,
                'apkUrl':
                    'https://github.com/Rvunveil/study-vault/releases/latest',
                'releaseNotes': 'Faster shelf refresh.',
              }),
            ),
            200,
            headers: const {'content-type': 'application/json; charset=utf-8'},
          );
        }
        return http.Response('Not found', 404);
      });

      final vault = VaultService(httpClient: client);
      await vault.initialize(syncOnline: false);
      await vault.refreshAllOnline();

      expect(vault.catalogSource, CatalogSource.live);
      expect(vault.availableSubjects.length, 3);
      expect(vault.webShellTag, 'study-vault-shell-v9');
      expect(vault.updatePhase, UpdateCheckPhase.optionalAvailable);
      expect(vault.shouldShowOptionalUpdateBanner, isTrue);

      await vault.dismissOptionalUpdate();
      expect(vault.shouldShowOptionalUpdateBanner, isFalse);
      vault.dispose();
    });

    test('persists mandatory update gate cleanly across offline restarts',
        () async {
      final onlineClient = MockClient((request) async {
        final path = request.url.path;
        if (path.endsWith('/subjects.json')) {
          return http.Response(_sampleSubjectsJson(), 200);
        }
        if (path.endsWith('/sw.js')) {
          return http.Response('', 200);
        }
        if (path.endsWith('/mobile/update-manifest.json')) {
          return http.Response(
            jsonEncode({
              'appName': 'Term II',
              'packageId': VaultConfig.packageId,
              'latestVersionName': '2.0.0',
              'latestVersionCode': 3,
              'minSupportedVersionCode': 2,
              'mandatory': true,
              'apkUrl':
                  'https://github.com/Rvunveil/study-vault/releases/latest',
              'releaseNotes': 'Mandatory update.',
            }),
            200,
          );
        }
        return http.Response('Not found', 404);
      });

      final vaultOnline = VaultService(httpClient: onlineClient);
      await vaultOnline.initialize(syncOnline: false);
      await vaultOnline.refreshAllOnline();
      expect(vaultOnline.updatePhase, UpdateCheckPhase.mandatoryRequired);
      vaultOnline.dispose();

      // Simulate an offline restart with failing HTTP client
      final offlineClient = MockClient(
        (_) async => throw Exception('No network'),
      );
      final vaultOffline = VaultService(httpClient: offlineClient);
      await vaultOffline.initialize(syncOnline: false);
      expect(vaultOffline.updatePhase, UpdateCheckPhase.mandatoryRequired);
      await vaultOffline.refreshAllOnline();
      // Persisted mandatory policy stays enforced offline
      expect(vaultOffline.updatePhase, UpdateCheckPhase.mandatoryRequired);
      vaultOffline.dispose();
    });
  });

  group('Term II UI rendering across tablet and phone viewports', () {
    testWidgets(
      'HomeScreen renders executive shelf and optional update banner on tablet landscape (1280x800)',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 800);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final vault =
            await tester.runAsync(() => _createReadyVault(optionalUpdate: true));
        expect(vault, isNotNull);
        addTearDown(vault!.dispose);

        await tester.pumpWidget(
          MaterialApp(
            theme: TermIITheme.light(),
            home: HomeScreen(vault: vault),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('TERM II'), findsOneWidget);
        expect(find.text('Cost & Management Accounting'), findsWidgets);
        expect(find.text('Operations Management'), findsWidgets);
        expect(find.text('Macroeconomics — Must-Do Questions'), findsWidgets);
        expect(
          find.textContaining('Term II v1.2.0 is available'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'HomeScreen renders cleanly in portrait phone layout (400x800)',
      (tester) async {
        tester.view.physicalSize = const Size(400, 800);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final vault = await tester.runAsync(() => _createReadyVault());
        expect(vault, isNotNull);
        addTearDown(vault!.dispose);

        await tester.pumpWidget(
          MaterialApp(
            theme: TermIITheme.dark(),
            home: HomeScreen(vault: vault),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('TERM II'), findsOneWidget);
        expect(find.text('Cost & Management Accounting'), findsWidgets);
      },
    );

    testWidgets(
      'HomeScreen blocks reading flow when mandatory update is required',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 800);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final vault = await tester.runAsync(
          () => _createReadyVault(mandatoryUpdate: true),
        );
        expect(vault, isNotNull);
        addTearDown(vault!.dispose);

        await tester.pumpWidget(
          MaterialApp(
            theme: TermIITheme.light(),
            home: HomeScreen(vault: vault),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Update Required'), findsOneWidget);
        expect(find.text('Download v1.2.0'), findsOneWidget);
      },
    );

    testWidgets(
      'SettingsScreen displays version, Study Vault URL and update controls',
      (tester) async {
        tester.view.physicalSize = const Size(1000, 800);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final vault = await tester.runAsync(() => _createReadyVault());
        expect(vault, isNotNull);
        addTearDown(vault!.dispose);

        await tester.pumpWidget(
          MaterialApp(
            theme: TermIITheme.light(),
            home: SettingsScreen(vault: vault),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Settings & Updates'), findsOneWidget);
        expect(find.textContaining(VaultConfig.vaultBaseUrl), findsOneWidget);
        expect(find.text('Check for APK Updates'), findsOneWidget);
      },
    );
  });
}
