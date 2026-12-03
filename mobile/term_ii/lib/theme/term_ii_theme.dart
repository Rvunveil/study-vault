import 'package:flutter/material.dart';

class TermIIPalette {
  const TermIIPalette._();

  // Brand & Executive Stationery Core
  static const Color charcoal = Color(0xFF17191E);
  static const Color charcoalElevated = Color(0xFF1F232B);
  static const Color charcoalCard = Color(0xFF232731);
  static const Color navy = Color(0xFF202C3C);

  static const Color ivory = Color(0xFFFCFAF5);
  static const Color linen = Color(0xFFF5F0E6);
  static const Color warmPaperBorder = Color(0xFFDDD3BF);
  static const Color darkHairline = Color(0xFF2E3440);

  static const Color brass = Color(0xFFC4A46A);
  static const Color brassMuted = Color(0xFF9D7F49);
  static const Color burgundy = Color(0xFF702638);
  static const Color burgundySoft = Color(0xFFA2455B);

  static const Color inkDark = Color(0xFF17191E);
  static const Color inkMutedLight = Color(0xFF5D616B);
  static const Color inkLight = Color(0xFFF3ECE0);
  static const Color inkMutedDark = Color(0xFFA7A196);
  static const Color sageOk = Color(0xFF2E7250);
  static const Color sageOkDark = Color(0xFF6AB28B);
}

class TermIITheme {
  const TermIITheme._();

  static ThemeData light() {
    const scheme = ColorScheme.light(
      primary: TermIIPalette.navy,
      onPrimary: TermIIPalette.ivory,
      secondary: TermIIPalette.burgundy,
      onSecondary: TermIIPalette.ivory,
      tertiary: TermIIPalette.brassMuted,
      surface: TermIIPalette.ivory,
      onSurface: TermIIPalette.inkDark,
      outline: TermIIPalette.warmPaperBorder,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      colorScheme: scheme,
      scaffoldBackgroundColor: TermIIPalette.linen,
      fontFamily: 'Inter',
      dividerColor: TermIIPalette.warmPaperBorder,
      textTheme: _textTheme(
        displayColor: TermIIPalette.inkDark,
        bodyColor: TermIIPalette.inkDark,
        mutedColor: TermIIPalette.inkMutedLight,
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: TermIIPalette.charcoal,
        foregroundColor: TermIIPalette.ivory,
        elevation: 0,
        scrolledUnderElevation: 0,
      ),
      snackBarTheme: const SnackBarThemeData(
        backgroundColor: TermIIPalette.charcoal,
        contentTextStyle: TextStyle(color: TermIIPalette.ivory, fontSize: 13.5),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  static ThemeData dark() {
    const scheme = ColorScheme.dark(
      primary: TermIIPalette.brass,
      onPrimary: TermIIPalette.charcoal,
      secondary: TermIIPalette.burgundySoft,
      onSecondary: TermIIPalette.ivory,
      tertiary: TermIIPalette.brass,
      surface: TermIIPalette.charcoalElevated,
      onSurface: TermIIPalette.inkLight,
      outline: TermIIPalette.darkHairline,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: TermIIPalette.charcoal,
      fontFamily: 'Inter',
      dividerColor: TermIIPalette.darkHairline,
      textTheme: _textTheme(
        displayColor: TermIIPalette.inkLight,
        bodyColor: TermIIPalette.inkLight,
        mutedColor: TermIIPalette.inkMutedDark,
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: TermIIPalette.charcoal,
        foregroundColor: TermIIPalette.inkLight,
        elevation: 0,
        scrolledUnderElevation: 0,
      ),
      snackBarTheme: const SnackBarThemeData(
        backgroundColor: TermIIPalette.charcoalCard,
        contentTextStyle:
            TextStyle(color: TermIIPalette.inkLight, fontSize: 13.5),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  static TextTheme _textTheme({
    required Color displayColor,
    required Color bodyColor,
    required Color mutedColor,
  }) {
    return TextTheme(
      displaySmall: TextStyle(
        fontFamily: 'DMSerifDisplay',
        fontSize: 32,
        height: 1.15,
        color: displayColor,
        letterSpacing: 0.2,
      ),
      headlineMedium: TextStyle(
        fontFamily: 'DMSerifDisplay',
        fontSize: 24,
        height: 1.2,
        color: displayColor,
      ),
      headlineSmall: TextStyle(
        fontFamily: 'DMSerifDisplay',
        fontSize: 20,
        height: 1.25,
        color: displayColor,
      ),
      titleMedium: TextStyle(
        fontFamily: 'Inter',
        fontSize: 15.5,
        fontWeight: FontWeight.w600,
        color: bodyColor,
      ),
      bodyLarge: TextStyle(
        fontFamily: 'Lora',
        fontSize: 15.5,
        height: 1.55,
        color: bodyColor,
      ),
      bodyMedium: TextStyle(
        fontFamily: 'Inter',
        fontSize: 14,
        height: 1.5,
        color: bodyColor,
      ),
      bodySmall: TextStyle(
        fontFamily: 'Inter',
        fontSize: 12.5,
        height: 1.4,
        color: mutedColor,
      ),
      labelLarge: TextStyle(
        fontFamily: 'Inter',
        fontSize: 13.5,
        fontWeight: FontWeight.w600,
        letterSpacing: 0.2,
        color: bodyColor,
      ),
      labelSmall: TextStyle(
        fontFamily: 'Inter',
        fontSize: 11,
        fontWeight: FontWeight.w600,
        letterSpacing: 1.1,
        color: mutedColor,
      ),
    );
  }
}
