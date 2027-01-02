import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/navigation/app_tabs.dart';

/// Reads a list of the reader's own episodes again once what they did in an
/// episode may have moved it: on the way back from a screen it opened, where
/// they may have read or bought one, and when a reading position or a finish
/// is written or taken out of their history.
///
/// The viewer sends what the reader read without waiting for it, the last page
/// as it goes away, so a write can land after the reader is back on the list.
mixin RereadOnReturn<W extends StatefulWidget> on State<W> {
  CatalogRepository? _listenedTo;
  StreamSubscription<void>? _progressWrites;

  /// How many screens opened from here the reader has not come back from yet.
  /// What is read in them is read back once, on the return, rather than at
  /// every page turned.
  var _screensOpen = 0;

  /// Whether this screen is the one the reader sees: its tab is on screen, and
  /// nothing covers it there.
  var _active = true;

  /// Whether something was read elsewhere since the list was.
  var _stale = false;

  /// Reads the list again behind the rows on screen. Does nothing while there
  /// is no reader to read it for.
  @protected
  Future<void> reread();

  /// Opens [location], and reads the list again once the reader is back.
  @protected
  Future<void> openAndReread(String location) async {
    _screensOpen++;
    try {
      await context.pushInTab<void>(location);
    } finally {
      _screensOpen--;
    }
    if (mounted && _screensOpen == 0) {
      await _rereadNow();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final catalog = CatalogScope.of(context);
    _active =
        AppTabScope.isActive(context) &&
        (ModalRoute.isCurrentOf(context) ?? true);
    if (!identical(catalog, _listenedTo)) {
      _listenedTo = catalog;
      unawaited(_progressWrites?.cancel());
      _progressWrites = catalog.readingProgressWrites.listen(
        (_) => _onProgressWritten(),
      );
    }
    if (_active && _stale && _screensOpen == 0) {
      unawaited(_rereadNow());
    }
  }

  @override
  void dispose() {
    unawaited(_progressWrites?.cancel());
    super.dispose();
  }

  Future<void> _rereadNow() {
    _stale = false;
    return reread();
  }

  void _onProgressWritten() {
    if (_screensOpen > 0) {
      return;
    }
    if (_active) {
      unawaited(_rereadNow());
    } else {
      _stale = true;
    }
  }
}
