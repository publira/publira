import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/sensitive_clipboard.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  const channel = MethodChannel('test/sensitive_clipboard');
  late List<MethodCall> calls;

  setUp(() {
    calls = [];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return null;
    });
  });

  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    messenger
      ..setMockMethodCallHandler(channel, null)
      ..setMockMethodCallHandler(SystemChannels.platform, null);
  });

  group('on Android and iOS', () {
    const native = TargetPlatformVariant({
      TargetPlatform.android,
      TargetPlatform.iOS,
    });

    testWidgets('copies through the native side, which marks the value', (
      tester,
    ) async {
      final clipboard = SensitiveClipboard(channel: channel);

      await clipboard.copy('JBSWY3DPEHPK3PXP');
      await clipboard.clear();

      expect(calls.map((call) => call.method), ['copy', 'clear']);
      expect(calls.first.arguments, {
        'text': 'JBSWY3DPEHPK3PXP',
        'lifetimeMillis': 60000,
      });
    }, variant: native);

    testWidgets('a clear asked for while the copy is on its way to the '
        'platform takes off what that copy puts there', (tester) async {
      final reply = Completer<void>();
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        if (call.method == 'copy') {
          await reply.future;
        }
        return null;
      });
      final clipboard = SensitiveClipboard(channel: channel);

      final copying = clipboard.copy('JBSWY3DPEHPK3PXP');
      final clearing = clipboard.clear();
      await tester.pump();
      expect(calls.map((call) => call.method), ['copy']);

      reply.complete();
      await copying;
      await clearing;
      // At once, rather than when the lifetime has passed.
      expect(calls.map((call) => call.method), ['copy', 'clear']);
      await tester.pump(const Duration(minutes: 2));
      expect(calls.map((call) => call.method), ['copy', 'clear']);
    }, variant: native);

    testWidgets('asks for the clear once the lifetime has passed', (
      tester,
    ) async {
      final clipboard = SensitiveClipboard(channel: channel);

      await clipboard.copy('JBSWY3DPEHPK3PXP');
      await tester.pump(const Duration(seconds: 59));
      expect(calls.map((call) => call.method), ['copy']);

      await tester.pump(const Duration(seconds: 1));
      expect(calls.map((call) => call.method), ['copy', 'clear']);
    }, variant: native);

    testWidgets('asks for nothing when nothing was copied, or it was '
        'already cleared', (tester) async {
      final clipboard = SensitiveClipboard(channel: channel);

      await clipboard.clear();
      expect(calls, isEmpty);

      await clipboard.copy('JBSWY3DPEHPK3PXP');
      await clipboard.clear();
      await tester.pump(const Duration(minutes: 2));
      expect(calls.map((call) => call.method), ['copy', 'clear']);
    }, variant: native);
  });

  group('elsewhere', () {
    String? clipboardText;

    setUp(() {
      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      clipboardText = null;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        switch (call.method) {
          case 'Clipboard.setData':
            clipboardText =
                (call.arguments as Map<Object?, Object?>)['text'] as String?;
          case 'Clipboard.getData':
            return {'text': clipboardText};
        }
        return null;
      });
    });

    test('copies and clears through the ordinary clipboard', () async {
      final clipboard = SensitiveClipboard(channel: channel);

      await clipboard.copy('JBSWY3DPEHPK3PXP');
      expect(clipboardText, 'JBSWY3DPEHPK3PXP');

      await clipboard.clear();
      expect(clipboardText, isEmpty);
      expect(calls, isEmpty);
    });

    test('leaves what the reader copied since', () async {
      final clipboard = SensitiveClipboard(channel: channel);

      await clipboard.copy('JBSWY3DPEHPK3PXP');
      clipboardText = 'something else';
      await clipboard.clear();

      expect(clipboardText, 'something else');
    });
  });
}
