import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/offline/backup_exclusion.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('test/backup_exclusion');
  final directory = Directory('/app/Library/Application Support/offline');
  late List<MethodCall> calls;

  setUp(() {
    calls = [];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return null;
        });
  });

  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('iOS is asked to keep the directory out of backups', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;

    await excludeFromBackup(directory, channel: channel);

    expect(calls, hasLength(1));
    expect(calls.single.method, 'exclude');
    expect(calls.single.arguments, directory.path);
  });

  test('Android is asked nothing, since the manifest keeps the whole app '
      'out of backups', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;

    await excludeFromBackup(directory, channel: channel);

    expect(calls, isEmpty);
  });

  test('iOS refusing the mark reaches the caller', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          channel,
          (call) async => throw PlatformException(code: 'exclude_failed'),
        );

    await expectLater(
      excludeFromBackup(directory, channel: channel),
      throwsA(isA<PlatformException>()),
    );
  });
}
