import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';

import 'support/pump_until.dart';

void main() {
  /// Draws [future] the way a screen does, and hands the retry to [onRetry].
  Future<void> pumpRead(
    WidgetTester tester,
    Future<String?>? future, {
    bool keepsValue = false,
    VoidCallback? onRetry,
  }) => tester.pumpWidget(
    MaterialApp(
      locale: const Locale('en'),
      supportedLocales: AppMessages.supportedLocales,
      localizationsDelegates: appLocalizationsDelegates,
      home: Scaffold(
        body: OneOffReadBuilder<String>(
          future: future,
          keepsValue: keepsValue,
          builder: (context, read) => OneOffReadBody(
            read: read,
            sectionKey: 'work',
            notFound: const Text('No such work'),
            failureCopy: (failure) => 'Failed: $failure',
            retryKey: const ValueKey('work-retry'),
            onRetry: onRetry ?? () {},
            builder: (context, value) => Text(value),
          ),
        ),
      ),
    ),
  );

  final loading = find.byKey(const ValueKey('work-loading'));
  final error = find.byKey(const ValueKey('work-error'));

  testWidgets('is loading until the read answers, then shows its value', (
    tester,
  ) async {
    final answer = Completer<String?>();
    await pumpRead(tester, answer.future);
    await tester.pump();
    expect(loading, findsOneWidget);

    answer.complete('The work');
    await tester.pump();

    expect(loading, findsNothing);
    expect(find.text('The work'), findsOneWidget);
  });

  testWidgets('is loading while nothing has been asked for', (tester) async {
    await pumpRead(tester, null);
    await tester.pump();

    expect(loading, findsOneWidget);
  });

  testWidgets('a read that answers with null is not found', (tester) async {
    await pumpRead(tester, Future.value());
    await tester.pump();

    expect(find.text('No such work'), findsOneWidget);
    expect(error, findsNothing);
  });

  testWidgets('an exception no repository names is a failure to retry', (
    tester,
  ) async {
    var retries = 0;
    final answer = Completer<String?>();
    await pumpRead(tester, answer.future, onRetry: () => retries++);
    answer.completeError(const FormatException('broken'));
    await tester.pump();

    expect(error, findsOneWidget);
    expect(find.text('Failed: FormatException: broken'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('work-retry')));
    expect(retries, 1);
  });

  testWidgets('drops the answer to a read that has been replaced', (
    tester,
  ) async {
    final first = Completer<String?>();
    final second = Completer<String?>();
    await pumpRead(tester, first.future);
    await pumpRead(tester, second.future);

    second.complete('Second');
    await tester.pump();
    first.complete('First');
    await tester.pump();

    expect(find.text('Second'), findsOneWidget);
  });

  group('a read replaced once its value is on screen', () {
    testWidgets('gives way to the loading state', (tester) async {
      await pumpRead(tester, Future.value('The work'));
      await tester.pump();
      await pumpRead(tester, Completer<String?>().future);

      expect(loading, findsOneWidget);
      expect(find.text('The work'), findsNothing);
    });

    testWidgets('leaves the value standing where it is kept', (tester) async {
      final again = Completer<String?>();
      await pumpRead(tester, Future.value('The work'), keepsValue: true);
      await tester.pump();
      await pumpRead(tester, again.future, keepsValue: true);
      expect(find.text('The work'), findsOneWidget);
      expect(loading, findsNothing);

      again.complete('The work, translated');
      await pumpUntilFound(tester, find.text('The work, translated'));
    });
  });
}
