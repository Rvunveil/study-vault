import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../config/vault_config.dart';
import '../services/vault_service.dart';
import '../theme/term_ii_theme.dart';
import '../widgets/term_ii_mark.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({
    super.key,
    required this.vault,
    this.onClearHttpCache,
  });

  final VaultService vault;
  final Future<void> Function()? onClearHttpCache;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: vault,
      builder: (context, _) {
        final isDark = Theme.of(context).brightness == Brightness.dark;
        final textTheme = Theme.of(context).textTheme;
        final cardBg =
            isDark ? TermIIPalette.charcoalElevated : TermIIPalette.ivory;
        final border =
            isDark ? TermIIPalette.darkHairline : TermIIPalette.warmPaperBorder;

        return Scaffold(
          appBar: AppBar(
            title: const Row(
              children: [
                TermIIMark(size: 24, framed: false, darkSurface: true),
                SizedBox(width: 10),
                Text(
                  'Settings & Updates',
                  style: TextStyle(fontFamily: 'DMSerifDisplay', fontSize: 19),
                ),
              ],
            ),
          ),
          body: SafeArea(
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 760),
                child: ListView(
                  padding: const EdgeInsets.all(20),
                  children: [
                    _SectionHeader(label: 'APPEARANCE & READING'),
                    Material(
                      color: cardBg,
                      shape: RoundedRectangleBorder(
                        side: BorderSide(color: border),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('App Shell Theme',
                                style: textTheme.titleMedium),
                            const SizedBox(height: 10),
                            SegmentedButton<ThemeMode>(
                              segments: const [
                                ButtonSegment(
                                  value: ThemeMode.system,
                                  label: Text('System'),
                                ),
                                ButtonSegment(
                                  value: ThemeMode.dark,
                                  label: Text('Dark'),
                                ),
                                ButtonSegment(
                                  value: ThemeMode.light,
                                  label: Text('Ivory'),
                                ),
                              ],
                              selected: {vault.themeMode},
                              onSelectionChanged: (set) {
                                if (set.isNotEmpty) {
                                  vault.setThemeMode(set.first);
                                }
                              },
                            ),
                            const SizedBox(height: 16),
                            Divider(height: 1, color: border),
                            SwitchListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(
                                'Auto-hide Term II bar in Focus Mode',
                                style: textTheme.titleMedium,
                              ),
                              subtitle: Text(
                                'Hides the slim app header whenever Study Vault Focus Mode or Book Fullscreen activates.',
                                style: textTheme.bodySmall,
                              ),
                              value: vault.autoHideInFocus,
                              onChanged: vault.setAutoHideInFocus,
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 22),
                    _SectionHeader(label: 'LIVE STUDY VAULT CONTENT'),
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: cardBg,
                        border: Border.all(color: border),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _MetaRow(
                            label: 'Live Content Origin',
                            value: VaultConfig.vaultBaseUrl,
                          ),
                          const SizedBox(height: 8),
                          _MetaRow(
                            label: 'Catalog Status',
                            value: switch (vault.catalogSource) {
                              CatalogSource.live => 'Live (GitHub Pages)',
                              CatalogSource.cached => 'Cached on Device',
                              CatalogSource.bundled => 'Bundled Fallback',
                            },
                          ),
                          if (vault.webShellTag != null) ...[
                            const SizedBox(height: 8),
                            _MetaRow(
                              label: 'Web Engine Cache Tag',
                              value: vault.webShellTag!,
                            ),
                          ],
                          const SizedBox(height: 14),
                          Wrap(
                            spacing: 10,
                            runSpacing: 10,
                            children: [
                              OutlinedButton.icon(
                                onPressed: vault.syncingCatalog
                                    ? null
                                    : () async {
                                        final ok = await vault.refreshCatalog();
                                        if (!context.mounted) return;
                                        ScaffoldMessenger.of(context)
                                            .showSnackBar(
                                          SnackBar(
                                            content: Text(
                                              ok
                                                  ? 'Live Study Vault catalog updated'
                                                  : 'Unable to reach GitHub Pages',
                                            ),
                                          ),
                                        );
                                      },
                                icon: const Icon(Icons.sync_rounded, size: 17),
                                label: const Text('Sync Catalog'),
                              ),
                              if (onClearHttpCache != null)
                                OutlinedButton.icon(
                                  onPressed: () async {
                                    await onClearHttpCache!();
                                    if (!context.mounted) return;
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(
                                        content: Text(
                                          'HTTP cache refreshed; reading progress & notes preserved.',
                                        ),
                                      ),
                                    );
                                  },
                                  icon: const Icon(
                                    Icons.cleaning_services_outlined,
                                    size: 17,
                                  ),
                                  label: const Text('Refresh Web Cache'),
                                ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Text(
                            'Refreshing fetches newly deployed Study Vault updates without deleting your reading positions, S Pen highlights, or study progress.',
                            style: textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 22),
                    _SectionHeader(label: 'APK VERSION & UPDATES'),
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: cardBg,
                        border: Border.all(color: border),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _MetaRow(
                            label: 'Installed App Version',
                            value:
                                'Term II v${vault.versionName} (Build ${vault.versionCode})',
                          ),
                          const SizedBox(height: 8),
                          _MetaRow(
                            label: 'Android Application ID',
                            value: VaultConfig.packageId,
                          ),
                          const SizedBox(height: 8),
                          _MetaRow(
                            label: 'Update Status',
                            value: _describeUpdatePhase(vault),
                          ),
                          if (vault.updateManifest?.releaseNotes.isNotEmpty ==
                              true) ...[
                            const SizedBox(height: 12),
                            Text(
                              vault.updateManifest!.releaseNotes,
                              style: textTheme.bodySmall,
                            ),
                          ],
                          const SizedBox(height: 14),
                          Wrap(
                            spacing: 10,
                            runSpacing: 10,
                            children: [
                              FilledButton.icon(
                                style: FilledButton.styleFrom(
                                  backgroundColor: isDark
                                      ? TermIIPalette.brass
                                      : TermIIPalette.navy,
                                  foregroundColor: isDark
                                      ? TermIIPalette.charcoal
                                      : TermIIPalette.ivory,
                                ),
                                onPressed: vault.updatePhase ==
                                        UpdateCheckPhase.checking
                                    ? null
                                    : () async {
                                        final phase =
                                            await vault.checkForUpdates();
                                        if (!context.mounted) return;
                                        final msg = switch (phase) {
                                          UpdateCheckPhase.upToDate =>
                                            'Term II is up to date.',
                                          UpdateCheckPhase.optionalAvailable ||
                                          UpdateCheckPhase.mandatoryRequired =>
                                            'Update v${vault.updateManifest?.latestVersionName} found.',
                                          UpdateCheckPhase.unreachable =>
                                            'Update server unreachable right now.',
                                          _ => 'Update check finished.',
                                        };
                                        ScaffoldMessenger.of(context)
                                            .showSnackBar(
                                          SnackBar(content: Text(msg)),
                                        );
                                      },
                                icon: const Icon(
                                  Icons.system_update_alt_rounded,
                                  size: 17,
                                ),
                                label: const Text('Check for APK Updates'),
                              ),
                              if (vault.updateManifest != null &&
                                  (vault.updatePhase ==
                                          UpdateCheckPhase.optionalAvailable ||
                                      vault.updatePhase ==
                                          UpdateCheckPhase.mandatoryRequired))
                                OutlinedButton.icon(
                                  onPressed: () async {
                                    final m = vault.updateManifest!;
                                    if (!m.hasTrustedDownloadUrl) return;
                                    await launchUrl(
                                      Uri.parse(m.apkUrl),
                                      mode: LaunchMode.externalApplication,
                                    );
                                  },
                                  icon: const Icon(
                                    Icons.open_in_new_rounded,
                                    size: 16,
                                  ),
                                  label: Text(
                                    'Download v${vault.updateManifest!.latestVersionName}',
                                  ),
                                ),
                              OutlinedButton.icon(
                                onPressed: () => launchUrl(
                                  Uri.parse(VaultConfig.releasesUrl),
                                  mode: LaunchMode.externalApplication,
                                ),
                                icon: const Icon(
                                  Icons.receipt_long_outlined,
                                  size: 16,
                                ),
                                label: const Text('GitHub Releases'),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          Text(
                            'Direct GitHub APK updates do not install silently in the background; tapping Download opens Android’s package installer so you can review and approve the update. Content updates on Study Vault arrive automatically without requiring an APK update.',
                            style: textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  String _describeUpdatePhase(VaultService vault) {
    final m = vault.updateManifest;
    return switch (vault.updatePhase) {
      UpdateCheckPhase.idle => 'Not checked yet',
      UpdateCheckPhase.checking => 'Checking update manifest…',
      UpdateCheckPhase.upToDate =>
        'Up to date (${m?.latestVersionName ?? vault.versionName})',
      UpdateCheckPhase.optionalAvailable =>
        'Update available: v${m?.latestVersionName} (Build ${m?.latestVersionCode})',
      UpdateCheckPhase.mandatoryRequired =>
        'Mandatory update required: v${m?.latestVersionName}',
      UpdateCheckPhase.unreachable => 'Offline or update check unreachable',
    };
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color:
                  isDark ? TermIIPalette.brass : TermIIPalette.brassMuted,
            ),
      ),
    );
  }
}

class _MetaRow extends StatelessWidget {
  const _MetaRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 170,
          child: Text(label, style: textTheme.bodySmall),
        ),
        Expanded(
          child: Text(
            value,
            style: textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w500),
          ),
        ),
      ],
    );
  }
}
