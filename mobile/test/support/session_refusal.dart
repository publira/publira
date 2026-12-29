import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';

import 'pump_until.dart';
import 'tap.dart';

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

/// Waits for the app's notice that the session ended, and signs in from it as
/// far as the form.
Future<void> openSignInFromEndedSessionNotice(WidgetTester tester) async {
  await pumpUntilFound(
    tester,
    find.text('Your session is no longer valid. Please sign in again.'),
  );
  // The notice slides in, and its button is out of reach until it has.
  await tapReachable(
    tester,
    find.descendant(of: find.byType(SnackBar), matching: find.text('Sign in')),
  );
  await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));
}
