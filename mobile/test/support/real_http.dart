import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';

/// The binding answers every request with a 400 unless a client is created
/// under overrides of its own.
class _RealHttp extends HttpOverrides {}

/// A client whose requests leave a widget test for a real server, counting
/// the calls the app has sent and those still unanswered.
///
/// Counted here and not on the fixture server, which cannot see a request
/// that is still on its way to it.
class CountingClient extends IOClient {
  CountingClient()
    : super(HttpOverrides.runWithHttpOverrides(HttpClient.new, _RealHttp()));

  var sent = 0;
  var unanswered = 0;

  @override
  Future<http.Response> post(
    Uri url, {
    Map<String, String>? headers,
    Object? body,
    Encoding? encoding,
  }) async {
    sent++;
    unanswered++;
    try {
      return await super.post(
        url,
        headers: headers,
        body: body,
        encoding: encoding,
      );
    } finally {
      unanswered--;
    }
  }
}

/// Pumps until [shown] is on screen and every request sent through [requests]
/// is answered.
///
/// [shown] does not depend on every read of the screen. One left unanswered
/// would hold its timeout's timer past the end of the test, and could be a
/// second read the test has not counted.
Future<void> pumpUntilAnswered(
  WidgetTester tester,
  CountingClient requests, {
  required Finder shown,
}) async {
  // The requests are real asynchronous work, which only runs inside
  // [WidgetTester.runAsync]; the pump hands their answers to the screen.
  final end = DateTime.now().add(const Duration(seconds: 10));
  var settled = false;
  while (!settled && DateTime.now().isBefore(end)) {
    final sent = requests.sent;
    final answered = requests.unanswered == 0;
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump(const Duration(milliseconds: 20));
    // An answer can make the screen read more, once the pump has rebuilt it.
    settled = shown.evaluate().isNotEmpty && answered && requests.sent == sent;
  }
  expect(shown, findsOne);
  expect(settled, isTrue, reason: 'the app is still reading');
}
