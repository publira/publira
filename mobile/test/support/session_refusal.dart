import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_scope.dart';

/// Has the app under test hear that the API refused the token it holds, the
/// way its API client tells it of a refused request, through the scope above
/// the widget [at] finds.
///
/// The fake repositories answer as if the API had refused the session without
/// an API client in front of them, so a test that has one do so tells the app
/// itself.
Future<void> refuseHeldToken(WidgetTester tester, Finder at) async {
  final auth = AuthScope.of(tester.element(at));
  auth.reportRefusedToken(auth.accessToken);
  await tester.pump();
}
