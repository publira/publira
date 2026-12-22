import 'package:material_ui/material_ui.dart';

/// The style of a filled button drawn straight on the reader's black.
///
/// A disabled button takes the theme's `onSurface`, which is black under a
/// light theme and leaves nothing to read on black.
final ButtonStyle filledButtonOnBlack = FilledButton.styleFrom(
  disabledBackgroundColor: Colors.white12,
  disabledForegroundColor: Colors.white38,
);
