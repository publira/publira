import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/window_focus_precondition.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  late String clipboard;
  late int reads;

  /// Answers as Android does, refusing the first [refusals] reads.
  void answerClipboard({required int refusals}) {
    clipboard = '';
    reads = 0;
    binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        switch (call.method) {
          case 'Clipboard.setData':
            clipboard =
                (call.arguments as Map<Object?, Object?>)['text']! as String;
            return null;
          case 'Clipboard.getData':
            reads++;
            return reads > refusals ? {'text': clipboard} : null;
        }
        return null;
      },
    );
  }

  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      null,
    );
  });

  test('passes and leaves the clipboard empty when it is readable', () async {
    answerClipboard(refusals: 0);
    await expectWindowFocus();
    expect(reads, 1);
    expect(clipboard, isEmpty);
  });

  test('waits for the window focus', () async {
    answerClipboard(refusals: 2);
    await expectWindowFocus();
    expect(reads, 3);
  });

  test('names the missing focus when another window keeps it', () async {
    answerClipboard(refusals: 1000);
    await expectLater(
      expectWindowFocus(timeout: const Duration(milliseconds: 50)),
      throwsA(
        isA<TestFailure>().having(
          (failure) => failure.message,
          'message',
          contains('no window focus'),
        ),
      ),
    );
  });

  test('asks nothing of a platform other than Android', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.linux;
    answerClipboard(refusals: 1000);
    await expectWindowFocus();
    expect(reads, 0);
  });
}
