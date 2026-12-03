import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import '../config/vault_config.dart';
import '../services/vault_service.dart';
import '../theme/term_ii_theme.dart';
import '../widgets/term_ii_mark.dart';
import 'settings_screen.dart';

class VaultReaderScreen extends StatefulWidget {
  const VaultReaderScreen({
    super.key,
    required this.vault,
    required this.initialTitle,
    required this.initialUrl,
  });

  final VaultService vault;
  final String initialTitle;
  final String initialUrl;

  @override
  State<VaultReaderScreen> createState() => _VaultReaderScreenState();
}

class _VaultReaderScreenState extends State<VaultReaderScreen> {
  late final WebViewController _controller;
  double _progress = 0;
  bool _isLoading = true;
  bool _hasError = false;
  String? _errorDescription;
  String _currentUrl = '';
  String _pageTitle = '';
  bool _manualFullscreen = false;
  bool _webImmersive = false;

  @override
  void initState() {
    super.initState();
    _currentUrl = widget.initialUrl;
    _pageTitle = widget.initialTitle;
    _initWebView();
  }

  void _initWebView() {
    const params = PlatformWebViewControllerCreationParams();
    final controller = WebViewController.fromPlatformCreationParams(params);

    controller
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(TermIIPalette.charcoal)
      ..addJavaScriptChannel(
        'TermIIFocusBridge',
        onMessageReceived: (message) {
          final immersive = message.message == 'immersive';
          if (immersive != _webImmersive && mounted) {
            setState(() => _webImmersive = immersive);
            _syncSystemChrome();
          }
        },
      )
      ..setNavigationDelegate(
        NavigationDelegate(
          onProgress: (progress) {
            if (!mounted) return;
            setState(() {
              _progress = progress / 100.0;
              _isLoading = progress < 100;
            });
          },
          onPageStarted: (url) {
            if (!mounted) return;
            setState(() {
              _currentUrl = url;
              _hasError = false;
              _errorDescription = null;
              _isLoading = true;
            });
          },
          onPageFinished: (url) async {
            if (!mounted) return;
            _currentUrl = url;
            unawaited(widget.vault.recordLastUrl(url));
            final rawTitle = await _controller.getTitle();
            if (!mounted) return;
            setState(() {
              _isLoading = false;
              if (rawTitle != null && rawTitle.trim().isNotEmpty) {
                _pageTitle = _cleanTitle(rawTitle);
              }
            });
            await _installPassiveFocusObserver();
          },
          onWebResourceError: (error) {
            if (error.isForMainFrame != true || !mounted) return;
            setState(() {
              _isLoading = false;
              _hasError = true;
              _errorDescription = error.description.isNotEmpty
                  ? error.description
                  : 'Unable to reach Study Vault on GitHub Pages.';
            });
          },
          onNavigationRequest: (request) {
            final uri = Uri.tryParse(request.url);
            if (uri == null) return NavigationDecision.prevent;
            if (VaultConfig.isAllowedInAppUri(uri)) {
              return NavigationDecision.navigate;
            }
            unawaited(_openExternalUri(uri));
            return NavigationDecision.prevent;
          },
        ),
      );

    final platform = controller.platform;
    if (platform is AndroidWebViewController) {
      // Preserve Study Vault's native mobile responsiveness, audio focus noise,
      // S Pen highlighting, and A-/A+ text scaling without injecting conflicting zoom scaling.
      platform.setUseWideViewPort(true);
      platform.setMediaPlaybackRequiresUserGesture(false);
      platform.setTextZoom(100);
    }

    _controller = controller;
    _controller.loadRequest(Uri.parse(widget.initialUrl));
  }

  Future<void> _installPassiveFocusObserver() async {
    // Observes Study Vault's own Focus / Book Fullscreen DOM flags without modifying content or gestures.
    const js = r'''
      (function () {
        if (window.__termIIObserverInstalled) return;
        window.__termIIObserverInstalled = true;
        function sync() {
          try {
            var active = document.documentElement.getAttribute('data-sv-focus') === 'active' ||
                         document.body.classList.contains('bk-immersive');
            if (window.TermIIFocusBridge) {
              window.TermIIFocusBridge.postMessage(active ? 'immersive' : 'normal');
            }
          } catch (e) {}
        }
        var obs = new MutationObserver(sync);
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-sv-focus'] });
        if (document.body) {
          obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
        sync();
      })();
    ''';
    try {
      await _controller.runJavaScript(js);
    } catch (_) {}
  }

  String _cleanTitle(String raw) {
    final trimmed = raw.trim();
    if (trimmed.contains('—')) {
      return trimmed.split('—').first.trim();
    }
    return trimmed;
  }

  Future<void> _openExternalUri(Uri uri) async {
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not open ${uri.host.isEmpty ? uri.toString() : uri.host}')),
      );
    }
  }

  bool get _hideTopBar =>
      _manualFullscreen || (_webImmersive && widget.vault.autoHideInFocus);

  void _syncSystemChrome() {
    if (_hideTopBar) {
      SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    } else {
      SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    }
  }

  @override
  void dispose() {
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    super.dispose();
  }

  Future<void> _handleBackNavigation() async {
    if (_manualFullscreen) {
      setState(() => _manualFullscreen = false);
      _syncSystemChrome();
      return;
    }
    if (await _controller.canGoBack()) {
      await _controller.goBack();
      return;
    }
    if (mounted) {
      Navigator.of(context).pop();
    }
  }

  Future<void> _refreshPage() async {
    setState(() {
      _hasError = false;
      _errorDescription = null;
      _isLoading = true;
    });
    // Reloads live web content without clearing WebView localStorage or IndexedDB user annotations.
    await _controller.reload();
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_handleBackNavigation());
      },
      child: Scaffold(
        backgroundColor: TermIIPalette.charcoal,
        body: SafeArea(
          top: !_hideTopBar,
          bottom: !_hideTopBar,
          child: Column(
            children: [
              if (!_hideTopBar)
                _ReaderTopBar(
                  title: _pageTitle,
                  isLoading: _isLoading,
                  progress: _progress,
                  onBackToFolio: () => Navigator.of(context).pop(),
                  onOpenIndex: () {
                    setState(() {
                      _hasError = false;
                      _isLoading = true;
                    });
                    _controller.loadRequest(Uri.parse(VaultConfig.vaultBaseUrl));
                  },
                  onRefresh: _refreshPage,
                  onToggleFullscreen: () {
                    setState(() => _manualFullscreen = !_manualFullscreen);
                    _syncSystemChrome();
                  },
                  onOpenSettings: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => SettingsScreen(
                        vault: widget.vault,
                        onClearHttpCache: () async {
                          await _controller.clearCache();
                          await _controller.reload();
                        },
                      ),
                    ),
                  ),
                ),
              Expanded(
                child: Stack(
                  children: [
                    // No Flutter gesture detectors wrap WebViewWidget so Book Mode
                    // horizontal curls, S Pen highlighting, and pinch-zoom behave natively.
                    WebViewWidget(controller: _controller),
                    if (_hasError)
                      _OfflineErrorView(
                        url: _currentUrl,
                        reason: _errorDescription ??
                            'Network connection interrupted.',
                        onRetry: _refreshPage,
                        onOpenIndex: () {
                          setState(() => _hasError = false);
                          _controller
                              .loadRequest(Uri.parse(VaultConfig.vaultBaseUrl));
                        },
                        onBackFolio: () => Navigator.of(context).pop(),
                      ),
                    if (_manualFullscreen && !_webImmersive)
                      Positioned(
                        top: 10,
                        right: 12,
                        child: Tooltip(
                          message: 'Show Term II reader bar',
                          child: Material(
                            color: TermIIPalette.charcoal.withValues(alpha: 0.72),
                            borderRadius: BorderRadius.circular(18),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(18),
                              onTap: () {
                                setState(() => _manualFullscreen = false);
                                _syncSystemChrome();
                              },
                              child: const Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 6,
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    TermIIMark(
                                      size: 16,
                                      framed: false,
                                      darkSurface: true,
                                    ),
                                    SizedBox(width: 6),
                                    Icon(
                                      Icons.fullscreen_exit_rounded,
                                      size: 15,
                                      color: TermIIPalette.brass,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ReaderTopBar extends StatelessWidget {
  const _ReaderTopBar({
    required this.title,
    required this.isLoading,
    required this.progress,
    required this.onBackToFolio,
    required this.onOpenIndex,
    required this.onRefresh,
    required this.onToggleFullscreen,
    required this.onOpenSettings,
  });

  final String title;
  final bool isLoading;
  final double progress;
  final VoidCallback onBackToFolio;
  final VoidCallback onOpenIndex;
  final VoidCallback onRefresh;
  final VoidCallback onToggleFullscreen;
  final VoidCallback onOpenSettings;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          height: 44,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: const BoxDecoration(
            color: TermIIPalette.charcoal,
            border: Border(
              bottom: BorderSide(color: TermIIPalette.darkHairline),
            ),
          ),
          child: Row(
            children: [
              InkWell(
                onTap: onBackToFolio,
                borderRadius: BorderRadius.circular(4),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.arrow_back_rounded,
                        size: 17,
                        color: TermIIPalette.brass,
                      ),
                      SizedBox(width: 8),
                      TermIIMark(size: 20, framed: false, darkSurface: true),
                      SizedBox(width: 6),
                      Text(
                        'Folio',
                        style: TextStyle(
                          fontFamily: 'Inter',
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: TermIIPalette.inkLight,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              Container(
                width: 1,
                height: 18,
                margin: const EdgeInsets.symmetric(horizontal: 8),
                color: TermIIPalette.darkHairline,
              ),
              Expanded(
                child: Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontFamily: 'DMSerifDisplay',
                    fontSize: 14.5,
                    color: TermIIPalette.inkLight,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Open Study Vault Web Index',
                onPressed: onOpenIndex,
                icon: const Icon(
                  Icons.library_books_outlined,
                  size: 18,
                  color: TermIIPalette.inkMutedDark,
                ),
              ),
              IconButton(
                tooltip: 'Refresh live page',
                onPressed: onRefresh,
                icon: const Icon(
                  Icons.refresh_rounded,
                  size: 18,
                  color: TermIIPalette.inkLight,
                ),
              ),
              IconButton(
                tooltip: 'Fullscreen reading',
                onPressed: onToggleFullscreen,
                icon: const Icon(
                  Icons.fullscreen_rounded,
                  size: 20,
                  color: TermIIPalette.brass,
                ),
              ),
              IconButton(
                tooltip: 'Term II Settings',
                onPressed: onOpenSettings,
                icon: const Icon(
                  Icons.tune_rounded,
                  size: 18,
                  color: TermIIPalette.inkMutedDark,
                ),
              ),
            ],
          ),
        ),
        if (isLoading)
          LinearProgressIndicator(
            value: progress > 0.05 ? progress : null,
            minHeight: 2,
            backgroundColor: TermIIPalette.charcoal,
            color: TermIIPalette.brass,
          ),
      ],
    );
  }
}

class _OfflineErrorView extends StatelessWidget {
  const _OfflineErrorView({
    required this.url,
    required this.reason,
    required this.onRetry,
    required this.onOpenIndex,
    required this.onBackFolio,
  });

  final String url;
  final String reason;
  final VoidCallback onRetry;
  final VoidCallback onOpenIndex;
  final VoidCallback onBackFolio;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Container(
      color: TermIIPalette.charcoal,
      alignment: Alignment.center,
      padding: const EdgeInsets.all(28),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 460),
        child: Container(
          padding: const EdgeInsets.all(26),
          decoration: BoxDecoration(
            color: TermIIPalette.charcoalElevated,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: TermIIPalette.darkHairline),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const TermIIMark(size: 56, framed: true, darkSurface: true),
              const SizedBox(height: 18),
              Text(
                'Journal Temporarily Unavailable',
                textAlign: TextAlign.center,
                style: textTheme.headlineSmall?.copyWith(
                  color: TermIIPalette.inkLight,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                '$reason\nYour saved notes, highlights, and reading positions remain intact.',
                textAlign: TextAlign.center,
                style: textTheme.bodyMedium?.copyWith(
                  color: TermIIPalette.inkMutedDark,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                url,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: textTheme.bodySmall?.copyWith(fontSize: 11),
              ),
              const SizedBox(height: 20),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(
                    backgroundColor: TermIIPalette.brass,
                    foregroundColor: TermIIPalette.charcoal,
                    padding: const EdgeInsets.symmetric(vertical: 13),
                  ),
                  onPressed: onRetry,
                  icon: const Icon(Icons.refresh_rounded, size: 18),
                  label: const Text('Retry Live Connection'),
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: TermIIPalette.inkLight,
                        side: const BorderSide(
                          color: TermIIPalette.darkHairline,
                        ),
                      ),
                      onPressed: onOpenIndex,
                      child: const Text('Vault Index'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: TermIIPalette.inkLight,
                        side: const BorderSide(
                          color: TermIIPalette.darkHairline,
                        ),
                      ),
                      onPressed: onBackFolio,
                      child: const Text('Back to Folio'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
