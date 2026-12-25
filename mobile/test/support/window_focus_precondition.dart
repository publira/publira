import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

/// Fails when the app does not get Android's window focus within [timeout],
/// as under a system dialog.
///
/// The test binding delivers taps and frames inside the app, so without this
/// a run under a dialog passes until a test reads the clipboard, which Android
/// refuses to an app that has no focus. The refusal is also how the missing
/// focus is found: Flutter reports an app `resumed` when it has yet to get the
/// focus once.
Future<void> expectWindowFocus({
  Duration timeout = const Duration(seconds: 20),
}) async {
  if (defaultTargetPlatform != TargetPlatform.android) {
    return;
  }
  const probe = 'publira-window-focus';
  await Clipboard.setData(const ClipboardData(text: probe));
  final waited = Stopwatch()..start();
  while ((await Clipboard.getData(Clipboard.kTextPlain))?.text != probe) {
    if (waited.elapsed >= timeout) {
      fail(
        'The app has no window focus as the tests start, so Android refuses it '
        'the clipboard: the device is locked, or another window, such as a '
        'system dialog, is over the app',
      );
    }
    await Future<void>.delayed(const Duration(milliseconds: 100));
  }
  await Clipboard.setData(const ClipboardData(text: ''));
}
