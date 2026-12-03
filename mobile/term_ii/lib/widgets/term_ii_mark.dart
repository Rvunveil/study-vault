import 'package:flutter/material.dart';

import '../theme/term_ii_theme.dart';

/// Bespoke architectural Roman-numeral **II** mark for Term II.
class TermIIMark extends StatelessWidget {
  const TermIIMark({
    super.key,
    this.size = 40,
    this.framed = true,
    this.darkSurface = true,
  });

  final double size;
  final bool framed;
  final bool darkSurface;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Term II emblem',
      child: SizedBox(
        width: size,
        height: size,
        child: CustomPaint(
          painter: _TermIIMarkPainter(
            framed: framed,
            darkSurface: darkSurface,
          ),
        ),
      ),
    );
  }
}

class _TermIIMarkPainter extends CustomPainter {
  const _TermIIMarkPainter({
    required this.framed,
    required this.darkSurface,
  });

  final bool framed;
  final bool darkSurface;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.shortestSide;
    final rect = Offset.zero & size;

    if (framed) {
      final radius = Radius.circular(s * 0.20);
      final bg = darkSurface ? TermIIPalette.charcoal : TermIIPalette.ivory;
      final border =
          darkSurface ? TermIIPalette.brass : TermIIPalette.warmPaperBorder;
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect, radius),
        Paint()..color = bg,
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect.deflate(s * 0.045), Radius.circular(s * 0.16)),
        Paint()
          ..color = border.withValues(alpha: darkSurface ? 0.65 : 1.0)
          ..style = PaintingStyle.stroke
          ..strokeWidth = (s * 0.032).clamp(1.0, 2.5),
      );
    }

    final cx = size.width / 2;
    final cy = size.height * 0.47;
    final numeralH = s * (framed ? 0.48 : 0.62);
    final top = cy - numeralH / 2;
    final bot = cy + numeralH / 2;
    final serifH = (numeralH * 0.095).clamp(1.5, 8.0);
    final pillarW = (s * (framed ? 0.08 : 0.105)).clamp(2.0, 12.0);
    final serifExt = pillarW * 0.56;
    final gap = s * (framed ? 0.105 : 0.13);

    final primaryTone =
        darkSurface ? TermIIPalette.brass : TermIIPalette.charcoal;
    final highlightTone = darkSurface
        ? const Color(0xFFDABE86)
        : const Color(0xFF2B313B);

    final fillPaint = Paint()..color = primaryTone;
    final topPaint = Paint()..color = highlightTone;

    for (final sign in const [-1.0, 1.0]) {
      final px = cx + sign * (gap / 2 + pillarW / 2);
      // Pillar shaft
      canvas.drawRect(
        Rect.fromLTRB(px - pillarW / 2, top, px + pillarW / 2, bot),
        fillPaint,
      );
      // Top serif
      canvas.drawRect(
        Rect.fromLTRB(
          px - pillarW / 2 - serifExt,
          top,
          px + pillarW / 2 + serifExt,
          top + serifH,
        ),
        topPaint,
      );
      // Bottom serif
      canvas.drawRect(
        Rect.fromLTRB(
          px - pillarW / 2 - serifExt,
          bot - serifH,
          px + pillarW / 2 + serifExt,
          bot,
        ),
        fillPaint,
      );
    }

    // Subtle oxblood burgundy ledger rule beneath the numerals
    final barY = bot + numeralH * 0.16;
    final barW = s * (framed ? 0.34 : 0.44);
    final barH = (s * 0.034).clamp(1.5, 4.0);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromCenter(center: Offset(cx, barY), width: barW, height: barH),
        Radius.circular(barH / 2),
      ),
      Paint()
        ..color =
            darkSurface ? TermIIPalette.burgundySoft : TermIIPalette.burgundy,
    );
  }

  @override
  bool shouldRepaint(covariant _TermIIMarkPainter oldDelegate) =>
      oldDelegate.framed != framed || oldDelegate.darkSurface != darkSurface;
}
