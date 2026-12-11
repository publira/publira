import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const _nativeChannel = MethodChannel('dev.publira.app/sensitive_clipboard');

/// Copies a value that stands in for the reader, such as an authenticator's
/// setup key or recovery codes, for no longer than it takes to paste it.
///
/// On Android, through the app's own `android/` sources, the clip is marked
/// sensitive, so the system's copy confirmation shows it masked and keyboards
/// keep it out of their clipboard histories. On iOS, through `ios/`, it stays
/// on this device rather than reaching the reader's others through Universal
/// Clipboard, and expires after [lifetime] even while the app is suspended.
/// Elsewhere it is an ordinary copy.
///
/// [clear] takes the value back off the clipboard while it is still the one
/// [copy] put there, and leaves whatever the reader copied since. [copy] asks
/// for it once [lifetime] has passed; a screen asks for it too when it stops
/// showing the value. Each call waits for the ones before it, so a [clear]
/// asked for while a [copy] is still on its way to the platform takes off
/// what that copy puts there.
class SensitiveClipboard {
  SensitiveClipboard({
    this.lifetime = const Duration(minutes: 1),
    this._channel = _nativeChannel,
  });

  /// How long a copy stays on the clipboard: long enough to switch to an
  /// authenticator or a password manager and paste it there.
  final Duration lifetime;

  final MethodChannel _channel;
  Timer? _expiry;

  /// The value of the last [copy], until [clear] has taken it off.
  String? _held;

  /// The last call, which the next one waits for.
  Future<void> _queue = Future.value();

  static bool get _native =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS);

  Future<void> copy(String text) => _enqueue(() => _copy(text));

  Future<void> clear() => _enqueue(_clear);

  Future<void> _enqueue(Future<void> Function() call) {
    final done = _queue.then((_) => call());
    // A call that failed still lets the next one run.
    _queue = done.then((_) {}, onError: (Object _) {});
    return done;
  }

  Future<void> _copy(String text) async {
    _expiry?.cancel();
    if (_native) {
      await _channel.invokeMethod<void>('copy', {
        'text': text,
        'lifetimeMillis': lifetime.inMilliseconds,
      });
    } else {
      await Clipboard.setData(ClipboardData(text: text));
    }
    _held = text;
    _expiry = Timer(lifetime, () => unawaited(clear()));
  }

  Future<void> _clear() async {
    _expiry?.cancel();
    _expiry = null;
    final held = _held;
    _held = null;
    if (held == null) {
      return;
    }
    if (_native) {
      // The native side tells its own clip apart without reading the text
      // back, and waits for the window focus Android reads the clipboard
      // with.
      await _channel.invokeMethod<void>('clear');
      return;
    }
    // A browser asks the reader before it lets a page read the clipboard,
    // which a clear nobody asked for must not do.
    if (kIsWeb) {
      return;
    }
    final current = await Clipboard.getData(Clipboard.kTextPlain);
    if (current?.text == held) {
      await Clipboard.setData(const ClipboardData(text: ''));
    }
  }
}
