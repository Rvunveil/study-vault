import 'package:flutter/material.dart';

import '../theme/term_ii_theme.dart';
import '../widgets/term_ii_mark.dart';

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: TermIIPalette.charcoal,
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const TermIIMark(size: 88, framed: true, darkSurface: true),
                const SizedBox(height: 22),
                Text(
                  'TERM II',
                  style: Theme.of(context).textTheme.displaySmall?.copyWith(
                        color: TermIIPalette.inkLight,
                        fontSize: 30,
                        letterSpacing: 3.2,
                      ),
                ),
                const SizedBox(height: 8),
                Text(
                  'STUDY VAULT · EXECUTIVE FOLIO',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: TermIIPalette.brass,
                        letterSpacing: 2.2,
                      ),
                ),
                const SizedBox(height: 28),
                SizedBox(
                  width: 96,
                  child: LinearProgressIndicator(
                    minHeight: 2,
                    backgroundColor: TermIIPalette.darkHairline,
                    color: TermIIPalette.brass.withValues(alpha: 0.85),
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
