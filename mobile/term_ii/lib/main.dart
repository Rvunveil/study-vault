import 'dart:async';

import 'package:flutter/material.dart';

import 'screens/home_screen.dart';
import 'screens/splash_screen.dart';
import 'services/vault_service.dart';
import 'theme/term_ii_theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const TermIIApp());
}

class TermIIApp extends StatefulWidget {
  const TermIIApp({super.key});

  @override
  State<TermIIApp> createState() => _TermIIAppState();
}

class _TermIIAppState extends State<TermIIApp> {
  final VaultService _vault = VaultService();
  bool _minSplashElapsed = false;

  @override
  void initState() {
    super.initState();
    unawaited(_boot());
  }

  Future<void> _boot() async {
    await Future.wait([
      _vault.initialize(),
      Future<void>.delayed(const Duration(milliseconds: 520)),
    ]);
    if (mounted) {
      setState(() => _minSplashElapsed = true);
    }
  }

  @override
  void dispose() {
    _vault.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _vault,
      builder: (context, _) {
        final ready = _vault.isInitialized && _minSplashElapsed;
        return MaterialApp(
          title: 'Term II',
          debugShowCheckedModeBanner: false,
          theme: TermIITheme.light(),
          darkTheme: TermIITheme.dark(),
          themeMode: _vault.themeMode,
          home: AnimatedSwitcher(
            duration: const Duration(milliseconds: 280),
            child: ready
                ? HomeScreen(key: const ValueKey('home'), vault: _vault)
                : const SplashScreen(key: ValueKey('splash')),
          ),
        );
      },
    );
  }
}
