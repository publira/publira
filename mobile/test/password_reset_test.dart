import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/pump_until.dart';

void main() {
  const email = 'member@example.com';
  const newPassword = 'replaced-password';
  const token = 'good-token';

  late FakeAuthRepository repository;
  late InMemorySessionStore store;
  late AuthController auth;
  late FakeCatalogRepository catalog;

  setUp(() {
    repository = FakeAuthRepository()..resetTokens = {token};
    store = InMemorySessionStore();
    auth = fakeAuthController(repository: repository, store: store);
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.resetPassword,
  }) async {
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: initialLocation),
        catalog: catalog,
        auth: auth,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  Future<void> fillNewPassword(
    WidgetTester tester, {
    String password = newPassword,
    String? confirmPassword,
  }) async {
    await tester.enterText(
      find.byKey(const ValueKey('confirm-password-password')),
      password,
    );
    await tester.enterText(
      find.byKey(const ValueKey('confirm-password-password-confirm')),
      confirmPassword ?? password,
    );
    await tester.tap(find.byKey(const ValueKey('confirm-password-submit')));
  }

  testWidgets('sign-in leads to the reset form with the address typed', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppRoutes.signIn);
    await tester.enterText(find.byKey(const ValueKey('sign-in-email')), email);

    await tester.tap(find.byKey(const ValueKey('sign-in-forgot-password')));
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('reset-password-submit')),
    );

    expect(find.text(email), findsOneWidget);
  });

  testWidgets('an accepted request names the address the link went to', (
    tester,
  ) async {
    await pumpApp(tester);

    await tester.enterText(
      find.byKey(const ValueKey('reset-password-email')),
      email,
    );
    await tester.tap(find.byKey(const ValueKey('reset-password-submit')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reset-password-sent')),
    );

    expect(repository.requestedPasswordResets, [email]);
    expect(find.text('Sent to: $email'), findsOneWidget);
  });

  testWidgets('a refused request keeps the form and says why', (tester) async {
    repository.requestResetFailure = const AuthFailure(
      AuthFailureKind.rateLimited,
    );
    await pumpApp(
      tester,
      initialLocation: AppRoutes.resetPasswordPath(email: email),
    );

    await tester.tap(find.byKey(const ValueKey('reset-password-submit')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reset-password-error')),
    );

    expect(
      find.text(
        'Too many requests in a short time. Please wait a moment and try again.',
      ),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('reset-password-submit')), findsOneWidget);
  });

  testWidgets('a reset link sets the new password and offers sign-in', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

    await fillNewPassword(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('confirm-password-done')),
    );
    expect(repository.resetPassword, newPassword);

    await tester.tap(find.byKey(const ValueKey('confirm-password-sign-in')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));
  });

  testWidgets('mismatched passwords are refused before the API is called', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

    await fillNewPassword(tester, confirmPassword: 'something-else');
    await pumpUntilFound(
      tester,
      find.text(
        'The passwords do not match. Enter the same password in both fields.',
      ),
    );

    expect(repository.resetPassword, isNull);
  });

  group('the password length', () {
    final passwordField = find.byKey(
      const ValueKey('confirm-password-password'),
    );
    const tooShort = 'This password is too short. Use at least 8 characters.';

    testWidgets('is stated beneath the password before anything is typed', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');
      await pumpUntilFound(tester, passwordField);

      expect(
        find.descendant(
          of: passwordField,
          matching: find.text('Use at least 8 characters.'),
        ),
        findsOneWidget,
      );
      expect(find.text('Use at least 8 characters.'), findsOneWidget);
    });

    testWidgets('refuses 7 characters before the API is called', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

      await fillNewPassword(tester, password: 'seven77');
      await pumpUntilFound(
        tester,
        find.descendant(of: passwordField, matching: find.text(tooShort)),
      );

      expect(repository.resetPassword, isNull);
    });

    testWidgets('refuses more than 72 bytes before the API is called', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

      // 25 characters, but 75 bytes.
      await fillNewPassword(tester, password: 'パスワード' * 5);
      await pumpUntilFound(
        tester,
        find.descendant(
          of: passwordField,
          matching: find.textContaining('This password is too long.'),
        ),
      );

      expect(repository.resetPassword, isNull);
    });

    testWidgets('the API refused is said on the password field, and the form '
        'stays for another', (tester) async {
      repository.confirmResetFailure = const AuthFailure(
        AuthFailureKind.passwordTooLong,
      );
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

      await fillNewPassword(tester);
      await pumpUntilFound(
        tester,
        find.descendant(
          of: passwordField,
          matching: find.textContaining('This password is too long.'),
        ),
      );

      expect(
        find.byKey(const ValueKey('confirm-password-error')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('confirm-password-submit')),
        findsOneWidget,
      );
    });
  });

  testWidgets('a password the API refused as too common is said on its field, '
      'and the form stays for another', (tester) async {
    repository.confirmResetFailure = const AuthFailure(
      AuthFailureKind.passwordTooCommon,
    );
    await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

    await fillNewPassword(tester, password: 'password');
    await pumpUntilFound(
      tester,
      find.descendant(
        of: find.byKey(const ValueKey('confirm-password-password')),
        matching: find.text(
          'This password is too common to use, or is your email address. '
          'Enter a different one.',
        ),
      ),
    );

    expect(find.byKey(const ValueKey('confirm-password-error')), findsNothing);
    expect(
      find.byKey(const ValueKey('confirm-password-submit')),
      findsOneWidget,
    );
  });

  testWidgets('an expired link leads to a fresh reset request', (tester) async {
    repository.confirmResetFailure = const AuthFailure(
      AuthFailureKind.linkExpired,
    );
    await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

    await fillNewPassword(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('confirm-password-link-error')),
    );
    expect(find.text('This reset link has expired.'), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey('confirm-password-request-again')),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reset-password-submit')),
    );
  });

  testWidgets('a link the API never issued leads to a fresh request', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: '/confirm-password?token=unknown');

    await fillNewPassword(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('confirm-password-link-error')),
    );

    expect(find.text('This reset link is not valid.'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('confirm-password-request-again')),
      findsOneWidget,
    );
  });

  testWidgets('a link that lost its token offers no form at all', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppRoutes.confirmPassword);

    expect(find.text('This reset link is not valid.'), findsOneWidget);
    expect(find.byKey(const ValueKey('confirm-password-submit')), findsNothing);
  });

  testWidgets('an unreachable API keeps the form to submit again', (
    tester,
  ) async {
    repository.confirmResetFailure = const AuthFailure(AuthFailureKind.network);
    await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

    await fillNewPassword(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('confirm-password-error')),
    );
    expect(
      find.text('Could not connect to the server. Please try again later.'),
      findsOneWidget,
    );

    repository.confirmResetFailure = null;
    await tester.tap(find.byKey(const ValueKey('confirm-password-submit')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('confirm-password-done')),
    );
  });

  testWidgets('a refusal for too many attempts says to wait', (tester) async {
    repository.confirmResetFailure = const AuthFailure(
      AuthFailureKind.rateLimited,
    );
    await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

    await fillNewPassword(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('confirm-password-error')),
    );

    expect(
      find.text(
        'Too many requests in a short time. Please wait a moment and try again.',
      ),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('confirm-password-submit')),
      findsOneWidget,
    );
  });

  group('a session the device already holds', () {
    setUp(() {
      store = InMemorySessionStore(session: fakeSession);
      auth = fakeAuthController(
        repository: repository,
        store: store,
        session: fakeSession,
      );
    });

    testWidgets('is dropped once the reset has ended it', (tester) async {
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

      await fillNewPassword(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('confirm-password-done')),
      );

      expect(auth.isSignedIn, isFalse);
      expect(store.session, isNull);
      // The reader replaced the password themselves, so they are not told
      // their session expired.
      expect(auth.acknowledgeExpiry(), isFalse);
      // Nor is it recorded as a sign-out: the API ended the session itself.
      expect(repository.signedOut, isEmpty);
    });

    testWidgets('is kept when it belongs to another account', (tester) async {
      repository.refreshFailureAfterReset = null;
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

      await fillNewPassword(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('confirm-password-done')),
      );

      expect(auth.isSignedIn, isTrue);
      expect(store.session?.accessToken, fakeSession.accessToken);
    });

    testWidgets('is kept when it could not be checked', (tester) async {
      repository.refreshFailureAfterReset = const AuthFailure(
        AuthFailureKind.network,
      );
      await pumpApp(tester, initialLocation: '/confirm-password?token=$token');

      await fillNewPassword(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('confirm-password-done')),
      );

      expect(auth.isSignedIn, isTrue);
    });
  });
}
