import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/v1/domain.pb.dart' as pb;
import 'package:publira/api/retry_after.dart';

import 'proto_response.dart';

/// What the app says of a request refused for a rate limit.
const rateLimitCopy =
    'Too many requests in a short time. Please wait a moment and try again.';

/// The wait [rateLimitedClient] and the failures of the widget tests name.
const rateLimitWait = Duration(seconds: 30);

/// A client of an API that finds the tenant and answers every other call
/// `resource_exhausted`, naming [rateLimitWait].
ConnectClient rateLimitedClient() => ConnectClient(
  baseUrl: 'https://example.test',
  accessToken: () => 'access-token',
  httpClient: MockClient((request) async {
    if (request.url.path.endsWith('/GetTenantByDomain')) {
      return protoResponse(
        pb.GetTenantByDomainResponse(tenantId: 'TENANT000001'),
      );
    }
    return http.Response(
      '{"code":"resource_exhausted","message":"too many requests"}',
      HttpStatus.tooManyRequests,
      headers: {'retry-after': '${rateLimitWait.inSeconds}'},
    );
  }),
);

/// Matches a call that fails with a [T] of [kind] carrying [rateLimitWait].
Matcher failsRateLimited<T extends RetryAfterFailure>(
  Object kind,
  Object Function(T failure) kindOf,
) => throwsA(
  isA<T>()
      .having(kindOf, 'kind', kind)
      .having((failure) => failure.retryAfter, 'retryAfter', rateLimitWait),
);

/// Expects [button], just drawn beside a failure naming [rateLimitWait], to be
/// held back until that wait has passed.
Future<void> expectHeldForRateLimit(WidgetTester tester, Finder button) async {
  VoidCallback? onPressed() =>
      tester.widget<ButtonStyleButton>(button).onPressed;

  expect(onPressed(), isNull);
  // Short of the wait by more than a route takes to settle.
  await tester.pump(rateLimitWait - const Duration(seconds: 5));
  expect(onPressed(), isNull);
  await tester.pump(const Duration(seconds: 5));
  expect(onPressed(), isNotNull);
}
