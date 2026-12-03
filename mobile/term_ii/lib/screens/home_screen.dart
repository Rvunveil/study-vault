import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../config/vault_config.dart';
import '../models/subject_shelf.dart';
import '../models/update_manifest.dart';
import '../services/vault_service.dart';
import '../theme/term_ii_theme.dart';
import '../widgets/term_ii_mark.dart';
import 'settings_screen.dart';
import 'vault_reader_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.vault});

  final VaultService vault;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  bool _showUpcoming = false;

  void _openJournal({required String title, required String url, String? id}) {
    if (id != null) {
      widget.vault.recordOpenedSubject(id, url: url);
    }
    Navigator.of(context).push(
      PageRouteBuilder<void>(
        pageBuilder: (_, animation, _) => FadeTransition(
          opacity: CurvedAnimation(parent: animation, curve: Curves.easeOut),
          child: VaultReaderScreen(
            vault: widget.vault,
            initialTitle: title,
            initialUrl: url,
          ),
        ),
        transitionDuration: const Duration(milliseconds: 220),
      ),
    );
  }

  void _openSettings() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => SettingsScreen(vault: widget.vault),
      ),
    );
  }

  Future<void> _launchApkDownload(UpdateManifest manifest) async {
    final uri = Uri.tryParse(manifest.apkUrl);
    if (uri == null || !manifest.hasTrustedDownloadUrl) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Download link could not be verified.'),
        ),
      );
      return;
    }
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Unable to open browser for APK download.'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.vault,
      builder: (context, _) {
        final vault = widget.vault;
        if (vault.updatePhase == UpdateCheckPhase.mandatoryRequired &&
            vault.updateManifest != null) {
          return _MandatoryUpdateScreen(
            manifest: vault.updateManifest!,
            installedVersion:
                '${vault.versionName} (${vault.versionCode})',
            onDownload: () => _launchApkDownload(vault.updateManifest!),
            onRetryCheck: vault.checkForUpdates,
          );
        }

        final isDark = Theme.of(context).brightness == Brightness.dark;
        final width = MediaQuery.sizeOf(context).width;
        final isTabletWide = width >= 760;

        return Scaffold(
          body: SafeArea(
            child: Column(
              children: [
                _Masthead(
                  vault: vault,
                  onRefresh: () async {
                    final ok = await vault.refreshCatalog();
                    await vault.checkForUpdates();
                    if (!context.mounted) return;
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text(
                          ok
                              ? 'Study Vault catalog refreshed'
                              : 'Offline — showing saved Study Vault shelves',
                        ),
                      ),
                    );
                  },
                  onOpenLibraryWeb: () => _openJournal(
                    title: 'Study Vault Library',
                    url: VaultConfig.vaultBaseUrl,
                  ),
                  onOpenSettings: _openSettings,
                ),
                if (vault.shouldShowOptionalUpdateBanner)
                  _OptionalUpdateBanner(
                    manifest: vault.updateManifest!,
                    onInstall: () => _launchApkDownload(vault.updateManifest!),
                    onDismiss: vault.dismissOptionalUpdate,
                  ),
                Expanded(
                  child: SingleChildScrollView(
                    padding: EdgeInsets.symmetric(
                      horizontal: isTabletWide ? 36 : 20,
                      vertical: isTabletWide ? 28 : 20,
                    ),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 1180),
                        child: isTabletWide
                            ? Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  SizedBox(
                                    width: 340,
                                    child: _ExecutiveDeskColumn(
                                      vault: vault,
                                      isDark: isDark,
                                      onResume: () {
                                        final sub = vault.resumeSubject;
                                        if (sub != null) {
                                          _openJournal(
                                            title: sub.title,
                                            url: sub.url,
                                            id: sub.id,
                                          );
                                        } else {
                                          _openJournal(
                                            title: 'Cost & Management Accounting',
                                            url: VaultConfig.primaryEntryUrl,
                                            id: VaultConfig.defaultSubjectId,
                                          );
                                        }
                                      },
                                      onOpenLibrary: () => _openJournal(
                                        title: 'Study Vault Library',
                                        url: VaultConfig.vaultBaseUrl,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 36),
                                  Expanded(
                                    child: _SubjectLedgerColumn(
                                      vault: vault,
                                      isDark: isDark,
                                      showUpcoming: _showUpcoming,
                                      onToggleUpcoming: () => setState(
                                        () => _showUpcoming = !_showUpcoming,
                                      ),
                                      onSelectSubject: (s) => _openJournal(
                                        title: s.title,
                                        url: s.url,
                                        id: s.id,
                                      ),
                                    ),
                                  ),
                                ],
                              )
                            : Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  _ExecutiveDeskColumn(
                                    vault: vault,
                                    isDark: isDark,
                                    onResume: () {
                                      final sub = vault.resumeSubject;
                                      if (sub != null) {
                                        _openJournal(
                                          title: sub.title,
                                          url: sub.url,
                                          id: sub.id,
                                        );
                                      } else {
                                        _openJournal(
                                          title: 'Cost & Management Accounting',
                                          url: VaultConfig.primaryEntryUrl,
                                          id: VaultConfig.defaultSubjectId,
                                        );
                                      }
                                    },
                                    onOpenLibrary: () => _openJournal(
                                      title: 'Study Vault Library',
                                      url: VaultConfig.vaultBaseUrl,
                                    ),
                                  ),
                                  const SizedBox(height: 28),
                                  _SubjectLedgerColumn(
                                    vault: vault,
                                    isDark: isDark,
                                    showUpcoming: _showUpcoming,
                                    onToggleUpcoming: () => setState(
                                      () => _showUpcoming = !_showUpcoming,
                                    ),
                                    onSelectSubject: (s) => _openJournal(
                                      title: s.title,
                                      url: s.url,
                                      id: s.id,
                                    ),
                                  ),
                                ],
                              ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class _Masthead extends StatelessWidget {
  const _Masthead({
    required this.vault,
    required this.onRefresh,
    required this.onOpenLibraryWeb,
    required this.onOpenSettings,
  });

  final VaultService vault;
  final VoidCallback onRefresh;
  final VoidCallback onOpenLibraryWeb;
  final VoidCallback onOpenSettings;

  @override
  Widget build(BuildContext context) {
    final sourceLabel = switch (vault.catalogSource) {
      CatalogSource.live => 'LIVE VAULT',
      CatalogSource.cached => 'CACHED SHELF',
      CatalogSource.bundled => 'OFFLINE INDEX',
    };
    final dotColor = switch (vault.catalogSource) {
      CatalogSource.live => TermIIPalette.sageOkDark,
      CatalogSource.cached => TermIIPalette.brass,
      CatalogSource.bundled => TermIIPalette.burgundySoft,
    };

    final isCompact = MediaQuery.sizeOf(context).width < 600;

    return Container(
      height: 58,
      padding: EdgeInsets.symmetric(horizontal: isCompact ? 12 : 20),
      decoration: const BoxDecoration(
        color: TermIIPalette.charcoal,
        border: Border(
          bottom: BorderSide(color: Color(0x4FC4A46A), width: 1),
        ),
      ),
      child: Row(
        children: [
          const TermIIMark(size: 34, framed: true, darkSurface: true),
          const SizedBox(width: 12),
          const Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'TERM II',
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: 'DMSerifDisplay',
                    fontSize: 18,
                    letterSpacing: 1.5,
                    color: TermIIPalette.inkLight,
                    height: 1.1,
                  ),
                ),
                Text(
                  'THE STUDY VAULT',
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: 'Inter',
                    fontSize: 9.5,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 1.6,
                    color: TermIIPalette.brass,
                  ),
                ),
              ],
            ),
          ),
          if (!isCompact) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: TermIIPalette.charcoalElevated,
                borderRadius: BorderRadius.circular(4),
                border: Border.all(color: TermIIPalette.darkHairline),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 6,
                    height: 6,
                    decoration: BoxDecoration(
                      color: dotColor,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    sourceLabel,
                    style: const TextStyle(
                      fontFamily: 'Inter',
                      fontSize: 10,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 0.9,
                      color: TermIIPalette.inkLight,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
          ],
          IconButton(
            tooltip: 'Refresh Study Vault catalog',
            onPressed: vault.syncingCatalog ? null : onRefresh,
            icon: vault.syncingCatalog
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(
                      strokeWidth: 1.8,
                      color: TermIIPalette.brass,
                    ),
                  )
                : const Icon(
                    Icons.refresh_rounded,
                    size: 20,
                    color: TermIIPalette.inkLight,
                  ),
          ),
          if (isCompact)
            IconButton(
              tooltip: 'Open Study Vault Web Index',
              onPressed: onOpenLibraryWeb,
              icon: const Icon(
                Icons.menu_book_outlined,
                size: 20,
                color: TermIIPalette.brass,
              ),
            )
          else
            TextButton.icon(
              onPressed: onOpenLibraryWeb,
              icon: const Icon(
                Icons.menu_book_outlined,
                size: 17,
                color: TermIIPalette.brass,
              ),
              label: const Text(
                'Web Index',
                style: TextStyle(
                  color: TermIIPalette.inkLight,
                  fontSize: 12.5,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
          IconButton(
            tooltip: 'Term II Settings & Updates',
            onPressed: onOpenSettings,
            icon: const Icon(
              Icons.tune_rounded,
              size: 20,
              color: TermIIPalette.inkLight,
            ),
          ),
        ],
      ),
    );
  }
}

class _ExecutiveDeskColumn extends StatelessWidget {
  const _ExecutiveDeskColumn({
    required this.vault,
    required this.isDark,
    required this.onResume,
    required this.onOpenLibrary,
  });

  final VaultService vault;
  final bool isDark;
  final VoidCallback onResume;
  final VoidCallback onOpenLibrary;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final resume = vault.resumeSubject;
    final borderColor =
        isDark ? TermIIPalette.darkHairline : TermIIPalette.warmPaperBorder;
    final cardBg =
        isDark ? TermIIPalette.charcoalElevated : TermIIPalette.ivory;

    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: borderColor),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 24,
                height: 2,
                color: isDark
                    ? TermIIPalette.burgundySoft
                    : TermIIPalette.burgundy,
              ),
              const SizedBox(width: 8),
              Text(
                'ACADEMIC DESK',
                style: textTheme.labelSmall?.copyWith(
                  color: isDark
                      ? TermIIPalette.brass
                      : TermIIPalette.brassMuted,
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Text(
            'Prepared for focused reading.',
            style: textTheme.headlineMedium,
          ),
          const SizedBox(height: 10),
          Text(
            'Your journals remain hosted live on Study Vault so every revision, formula sheet, and layout update arrives cleanly without waiting for an app build.',
            style: textTheme.bodyMedium?.copyWith(
              color: isDark
                  ? TermIIPalette.inkMutedDark
                  : TermIIPalette.inkMutedLight,
              height: 1.55,
            ),
          ),
          const SizedBox(height: 22),
          if (resume != null) ...[
            Text(
              'CURRENT JOURNAL',
              style: textTheme.labelSmall,
            ),
            const SizedBox(height: 6),
            Text(
              resume.title,
              style: textTheme.titleMedium,
            ),
            const SizedBox(height: 14),
          ],
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor:
                    isDark ? TermIIPalette.brass : TermIIPalette.navy,
                foregroundColor:
                    isDark ? TermIIPalette.charcoal : TermIIPalette.ivory,
                padding:
                    const EdgeInsets.symmetric(horizontal: 18, vertical: 15),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
              onPressed: onResume,
              child: const Row(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      'Open Study Journal',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  SizedBox(width: 8),
                  Icon(Icons.arrow_forward_rounded, size: 18),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton(
              style: OutlinedButton.styleFrom(
                foregroundColor:
                    isDark ? TermIIPalette.inkLight : TermIIPalette.inkDark,
                side: BorderSide(color: borderColor),
                padding:
                    const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
              onPressed: onOpenLibrary,
              child: const Text('Open Full Vault Library'),
            ),
          ),
          const SizedBox(height: 20),
          Divider(height: 1, color: borderColor),
          const SizedBox(height: 14),
          Row(
            children: [
              Icon(
                Icons.verified_user_outlined,
                size: 15,
                color:
                    isDark ? TermIIPalette.brass : TermIIPalette.brassMuted,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Annotations, S Pen highlights, and reading positions stay private on this tablet.',
                  style: textTheme.bodySmall,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _SubjectLedgerColumn extends StatelessWidget {
  const _SubjectLedgerColumn({
    required this.vault,
    required this.isDark,
    required this.showUpcoming,
    required this.onToggleUpcoming,
    required this.onSelectSubject,
  });

  final VaultService vault;
  final bool isDark;
  final bool showUpcoming;
  final VoidCallback onToggleUpcoming;
  final ValueChanged<SubjectShelf> onSelectSubject;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final available = vault.availableSubjects;
    final upcoming = vault.upcomingSubjects;
    final borderColor =
        isDark ? TermIIPalette.darkHairline : TermIIPalette.warmPaperBorder;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'CASE FILES & JOURNALS',
                    style: textTheme.labelSmall?.copyWith(
                      color: isDark
                          ? TermIIPalette.brass
                          : TermIIPalette.brassMuted,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Available Subjects',
                    style: textTheme.headlineSmall,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Text(
              '${available.length} active · ${upcoming.length} reserved',
              style: textTheme.bodySmall,
            ),
          ],
        ),
        const SizedBox(height: 14),
        for (var i = 0; i < available.length; i++) ...[
          _SubjectLedgerItem(
            subject: available[i],
            isLastOpened: available[i].id == vault.lastSubjectId,
            isDark: isDark,
            onTap: () => onSelectSubject(available[i]),
          ),
          if (i < available.length - 1) const SizedBox(height: 12),
        ],
        if (upcoming.isNotEmpty) ...[
          const SizedBox(height: 22),
          InkWell(
            onTap: onToggleUpcoming,
            borderRadius: BorderRadius.circular(4),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              decoration: BoxDecoration(
                border: Border.all(color: borderColor),
                borderRadius: BorderRadius.circular(4),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'RESERVED VAULT SHELVES (SLOTS 04–09)',
                      overflow: TextOverflow.ellipsis,
                      style: textTheme.labelSmall,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Icon(
                    showUpcoming
                        ? Icons.expand_less_rounded
                        : Icons.expand_more_rounded,
                    size: 20,
                    color: textTheme.bodySmall?.color,
                  ),
                ],
              ),
            ),
          ),
          if (showUpcoming) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              decoration: BoxDecoration(
                color: isDark
                    ? TermIIPalette.charcoalElevated
                    : TermIIPalette.ivory,
                border: Border.all(color: borderColor),
                borderRadius: BorderRadius.circular(4),
              ),
              child: Column(
                children: [
                  for (var i = 0; i < upcoming.length; i++) ...[
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Row(
                        children: [
                          Text(
                            upcoming[i].slotLabel,
                            style: textTheme.labelSmall,
                          ),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Text(
                              upcoming[i].title,
                              style: textTheme.bodyMedium,
                            ),
                          ),
                          Text(
                            'Coming Soon',
                            style: textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                    if (i < upcoming.length - 1)
                      Divider(height: 1, color: borderColor),
                  ],
                ],
              ),
            ),
          ],
        ],
      ],
    );
  }
}

class _SubjectLedgerItem extends StatelessWidget {
  const _SubjectLedgerItem({
    required this.subject,
    required this.isLastOpened,
    required this.isDark,
    required this.onTap,
  });

  final SubjectShelf subject;
  final bool isLastOpened;
  final bool isDark;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final bg = isDark ? TermIIPalette.charcoalElevated : TermIIPalette.ivory;
    final border =
        isDark ? TermIIPalette.darkHairline : TermIIPalette.warmPaperBorder;
    final ruleColor = isLastOpened
        ? (isDark ? TermIIPalette.brass : TermIIPalette.burgundy)
        : (isDark ? TermIIPalette.darkHairline : TermIIPalette.warmPaperBorder);

    return Material(
      color: bg,
      borderRadius: BorderRadius.circular(4),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(4),
        child: Container(
          decoration: BoxDecoration(
            border: Border.all(color: border),
            borderRadius: BorderRadius.circular(4),
          ),
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  width: 4,
                  decoration: BoxDecoration(
                    color: ruleColor,
                    borderRadius: const BorderRadius.horizontal(
                      left: Radius.circular(3),
                    ),
                  ),
                ),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                'FOLIO ${subject.slotLabel} · ${subject.category.toUpperCase()}',
                                overflow: TextOverflow.ellipsis,
                                style: textTheme.labelSmall?.copyWith(
                                  color: isDark
                                      ? TermIIPalette.brass
                                      : TermIIPalette.brassMuted,
                                ),
                              ),
                            ),
                            if (subject.cases != null) ...[
                              const SizedBox(width: 8),
                              Text(
                                '${subject.cases} Cases',
                                style: textTheme.bodySmall,
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                subject.title,
                                style: textTheme.headlineSmall,
                              ),
                            ),
                            const SizedBox(width: 12),
                            Icon(
                              Icons.arrow_forward_rounded,
                              size: 18,
                              color: isDark
                                  ? TermIIPalette.brass
                                  : TermIIPalette.navy,
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Text(
                          subject.description,
                          style: textTheme.bodyMedium?.copyWith(
                            color: isDark
                                ? TermIIPalette.inkMutedDark
                                : TermIIPalette.inkMutedLight,
                          ),
                        ),
                        if (isLastOpened || subject.tags.isNotEmpty) ...[
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              if (isLastOpened)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 3,
                                  ),
                                  decoration: BoxDecoration(
                                    color: (isDark
                                            ? TermIIPalette.burgundySoft
                                            : TermIIPalette.burgundy)
                                        .withValues(alpha: 0.14),
                                    borderRadius: BorderRadius.circular(3),
                                  ),
                                  child: Text(
                                    'LAST OPENED',
                                    style: textTheme.labelSmall?.copyWith(
                                      fontSize: 10,
                                      color: isDark
                                          ? TermIIPalette.inkLight
                                          : TermIIPalette.burgundy,
                                    ),
                                  ),
                                ),
                              for (final tag in subject.tags.take(4))
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 3,
                                  ),
                                  decoration: BoxDecoration(
                                    border: Border.all(color: border),
                                    borderRadius: BorderRadius.circular(3),
                                  ),
                                  child: Text(
                                    tag,
                                    style: textTheme.bodySmall?.copyWith(
                                      fontSize: 11,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _OptionalUpdateBanner extends StatelessWidget {
  const _OptionalUpdateBanner({
    required this.manifest,
    required this.onInstall,
    required this.onDismiss,
  });

  final UpdateManifest manifest;
  final VoidCallback onInstall;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
      decoration: BoxDecoration(
        color: isDark
            ? TermIIPalette.charcoalCard
            : const Color(0xFFEFE7D6),
        border: Border(
          bottom: BorderSide(
            color: isDark
                ? TermIIPalette.darkHairline
                : TermIIPalette.warmPaperBorder,
          ),
        ),
      ),
      child: Row(
        children: [
          Icon(
            Icons.system_update_alt_rounded,
            size: 18,
            color: isDark ? TermIIPalette.brass : TermIIPalette.burgundy,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              'Term II v${manifest.latestVersionName} is available on GitHub Releases.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
          ),
          TextButton(
            onPressed: onDismiss,
            child: const Text('Later'),
          ),
          const SizedBox(width: 4),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor:
                  isDark ? TermIIPalette.brass : TermIIPalette.navy,
              foregroundColor:
                  isDark ? TermIIPalette.charcoal : TermIIPalette.ivory,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            ),
            onPressed: onInstall,
            child: const Text('Get Update'),
          ),
        ],
      ),
    );
  }
}

class _MandatoryUpdateScreen extends StatelessWidget {
  const _MandatoryUpdateScreen({
    required this.manifest,
    required this.installedVersion,
    required this.onDownload,
    required this.onRetryCheck,
  });

  final UpdateManifest manifest;
  final String installedVersion;
  final VoidCallback onDownload;
  final VoidCallback onRetryCheck;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Scaffold(
      backgroundColor: TermIIPalette.charcoal,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const TermIIMark(size: 64, framed: true, darkSurface: true),
                  const SizedBox(height: 20),
                  Text(
                    'Update Required',
                    style: textTheme.headlineMedium?.copyWith(
                      color: TermIIPalette.inkLight,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    'Installed build $installedVersion is below the minimum supported Term II version (Build ${manifest.minSupportedVersionCode}). Download v${manifest.latestVersionName} and approve Android’s package installer to continue.',
                    textAlign: TextAlign.center,
                    style: textTheme.bodyMedium?.copyWith(
                      color: TermIIPalette.inkMutedDark,
                    ),
                  ),
                  if (manifest.releaseNotes.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: TermIIPalette.charcoalElevated,
                        border: Border.all(color: TermIIPalette.darkHairline),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Text(
                        manifest.releaseNotes,
                        style: textTheme.bodySmall?.copyWith(
                          color: TermIIPalette.inkLight,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 22),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: TermIIPalette.brass,
                        foregroundColor: TermIIPalette.charcoal,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      onPressed: onDownload,
                      icon: const Icon(Icons.download_rounded),
                      label: Text('Download v${manifest.latestVersionName}'),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextButton(
                    onPressed: onRetryCheck,
                    child: const Text('Re-check Version Status'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
