import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/reader_age.dart';
import 'package:publira/auth/sign_up_requirements.dart';
import 'package:publira/pages/published_page.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_page_repository.dart';
import 'support/pump_until.dart';
import 'support/rate_limit.dart';

void main() {
  const email = 'new@example.com';
  const password = 'newpassword';

  late FakeAuthRepository repository;
  late AuthController auth;
  late FakeCatalogRepository catalog;

  setUp(() {
    repository = FakeAuthRepository();
    auth = fakeAuthController(repository: repository);
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.signUp,
  }) async {
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: initialLocation),
        catalog: catalog,
        auth: auth,
        pages: FakePageRepository(
          pages: const [
            PublishedPage(
              slug: '/legal/terms',
              title: 'Terms of service',
              contentMarkdown: 'The terms you agree to.',
              locale: 'en',
            ),
          ],
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  Future<void> fillSignUpForm(
    WidgetTester tester, {
    String name = 'New Reader',
    String email = email,
    String password = password,
    String? confirmPassword,
  }) async {
    await tester.enterText(find.byKey(const ValueKey('sign-up-name')), name);
    await tester.enterText(find.byKey(const ValueKey('sign-up-email')), email);
    await tester.enterText(
      find.byKey(const ValueKey('sign-up-password')),
      password,
    );
    await tester.enterText(
      find.byKey(const ValueKey('sign-up-password-confirm')),
      confirmPassword ?? password,
    );
    final submit = find.byKey(const ValueKey('sign-up-submit'));
    // Let the scroll a focused field starts finish before aiming at the
    // button below it.
    await pumpUntilNoPendingFrameCallbacks(tester);
    await tester.ensureVisible(submit);
    await tester.pump();
    await tester.tap(submit);
  }

  testWidgets('the sign-in screen leads to the sign-up form', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.signIn);

    await tester.tap(find.byKey(const ValueKey('sign-in-to-sign-up')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-submit')));

    expect(find.byKey(const ValueKey('sign-up-email')), findsOneWidget);
  });

  testWidgets('the name is asked for as a display name others see', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-submit')));

    final field = find.byKey(const ValueKey('sign-up-name'));
    Finder inField(String text) =>
        find.descendant(of: field, matching: find.text(text));
    expect(inField('Display name'), findsOneWidget);
    expect(
      inField(
        'Shown beside your comments, where anyone can see it. '
        'You can change it later on the Account screen.',
      ),
      findsOneWidget,
    );

    final submit = find.byKey(const ValueKey('sign-up-submit'));
    await tester.ensureVisible(submit);
    await tester.pump();
    await tester.tap(submit);
    await tester.pump();

    expect(inField('Enter a display name.'), findsOneWidget);
  });

  testWidgets('each password field is revealed on its own', (tester) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-submit')));

    final passwordField = find.byKey(const ValueKey('sign-up-password'));
    final confirmField = find.byKey(const ValueKey('sign-up-password-confirm'));
    bool obscured(Finder field) => tester
        .widget<EditableText>(
          find.descendant(of: field, matching: find.byType(EditableText)),
        )
        .obscureText;

    await tester.tap(
      find.descendant(of: passwordField, matching: find.byType(IconButton)),
    );
    await tester.pump();

    expect(obscured(passwordField), isFalse);
    expect(obscured(confirmField), isTrue);
  });

  testWidgets('an accepted sign-up waits for the confirmation email', (
    tester,
  ) async {
    await pumpApp(tester);

    await fillSignUpForm(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-pending')));

    final sent = repository.lastSignUp!;
    expect(sent.name, 'New Reader');
    expect(sent.email, email);
    expect(sent.password, password);
    expect(sent.birthDate, isEmpty);
    expect(sent.agreedPageVersionIds, isEmpty);
    expect(find.text('Sent to: $email'), findsOneWidget);
  });

  group('where the tenant names its terms and privacy policy', () {
    setUp(() {
      repository
        ..termsPage = const LegalPage(
          slug: '/legal/terms',
          title: 'Terms of service',
          versionId: 'terms-v2',
        )
        ..privacyPage = const LegalPage(
          slug: '/privacy',
          title: 'Privacy policy',
          versionId: 'privacy-v1',
        );
    });

    testWidgets('the pages are read in the app\'s language', (tester) async {
      tester.platformDispatcher.localesTestValue = const [Locale('ja')];
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );

      expect(repository.signUpRequirementsLocales, ['ja']);
    });

    testWidgets('the pages are read again when the device changes language', (
      tester,
    ) async {
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );

      repository.termsPage = const LegalPage(
        slug: '/legal/terms',
        title: 'Terms of service (ko)',
        versionId: 'terms-ko-v1',
      );
      tester.platformDispatcher.localesTestValue = const [Locale('ko')];
      await pumpUntilFound(tester, find.text('Terms of service (ko)'));

      expect(repository.signUpRequirementsLocales, ['en', 'ko']);
    });

    testWidgets('a sign-up without the consent is refused', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );

      await fillSignUpForm(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent-error')),
      );

      expect(
        find.text('Agree to the listed pages to create an account.'),
        findsOneWidget,
      );
      expect(repository.lastSignUp, isNull);
    });

    testWidgets('a sign-up with the consent carries the versions shown', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );

      await tester.ensureVisible(find.byKey(const ValueKey('sign-up-consent')));
      await tester.tap(find.byKey(const ValueKey('sign-up-consent')));
      await fillSignUpForm(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-pending')),
      );

      expect(repository.lastSignUp!.agreedPageVersionIds, [
        'terms-v2',
        'privacy-v1',
      ]);
      // Read again on sending, in the language the form was read in.
      expect(repository.signUpRequirementsLocales, ['en', 'en']);
    });

    testWidgets('a page named for both roles is agreed to once', (
      tester,
    ) async {
      repository.privacyPage = repository.termsPage;
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );

      expect(find.text('Terms of service'), findsOneWidget);

      await tester.ensureVisible(find.byKey(const ValueKey('sign-up-consent')));
      await tester.tap(find.byKey(const ValueKey('sign-up-consent')));
      await fillSignUpForm(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-pending')),
      );

      expect(repository.lastSignUp!.agreedPageVersionIds, ['terms-v2']);
    });

    testWidgets('a page republished before sending is agreed to again', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );
      await tester.ensureVisible(find.byKey(const ValueKey('sign-up-consent')));
      await tester.tap(find.byKey(const ValueKey('sign-up-consent')));

      repository.termsPage = const LegalPage(
        slug: '/legal/terms',
        title: 'Terms of service',
        versionId: 'terms-v3',
      );
      await fillSignUpForm(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent-changed')),
      );

      expect(repository.lastSignUp, isNull);
      expect(
        tester
            .widget<CheckboxListTile>(
              find.byKey(const ValueKey('sign-up-consent')),
            )
            .value,
        isFalse,
      );

      await tester.ensureVisible(find.byKey(const ValueKey('sign-up-consent')));
      await tester.tap(find.byKey(const ValueKey('sign-up-consent')));
      final submit = find.byKey(const ValueKey('sign-up-submit'));
      await tester.ensureVisible(submit);
      await tester.pump();
      await tester.tap(submit);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-pending')),
      );

      expect(repository.lastSignUp!.agreedPageVersionIds, [
        'terms-v3',
        'privacy-v1',
      ]);
    });

    testWidgets('a form whose pages could not be read asks for the consent '
        'before anything is sent', (tester) async {
      repository.birthDateFailure = const AuthFailure(AuthFailureKind.network);
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-submit')),
      );
      expect(repository.signUpRequirementsLocales, ['en']);
      expect(find.byKey(const ValueKey('sign-up-consent')), findsNothing);

      repository.birthDateFailure = null;
      await fillSignUpForm(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent-changed')),
      );

      expect(repository.lastSignUp, isNull);
      final consent = find.byKey(const ValueKey('sign-up-consent'));
      expect(tester.widget<CheckboxListTile>(consent).value, isFalse);

      await tester.ensureVisible(consent);
      await tester.tap(consent);
      final submit = find.byKey(const ValueKey('sign-up-submit'));
      await tester.ensureVisible(submit);
      await tester.pump();
      await tester.tap(submit);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-pending')),
      );

      expect(repository.lastSignUp!.agreedPageVersionIds, [
        'terms-v2',
        'privacy-v1',
      ]);
    });

    testWidgets('a sign-up whose pages cannot be read again is not sent', (
      tester,
    ) async {
      await pumpApp(tester);
      final consent = find.byKey(const ValueKey('sign-up-consent'));
      await pumpUntilFound(tester, consent);
      await tester.ensureVisible(consent);
      await tester.tap(consent);

      repository.birthDateFailure = const AuthFailure(AuthFailureKind.network);
      await fillSignUpForm(tester);
      final error = find.byKey(const ValueKey('sign-up-error'));
      await pumpUntilFound(tester, error);

      expect(
        find.descendant(
          of: error,
          matching: find.text(
            'Could not connect to the server. Please try again later.',
          ),
        ),
        findsOneWidget,
      );
      expect(repository.lastSignUp, isNull);
    });

    testWidgets('a page opens in the app and leads back to the form', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );
      await tester.enterText(
        find.byKey(const ValueKey('sign-up-name')),
        'New Reader',
      );

      final link = find.byKey(
        const ValueKey('sign-up-legal-page-/legal/terms'),
      );
      await tester.ensureVisible(link);
      await tester.tap(link);
      await pumpUntilRouteSettled(tester, find.text('The terms you agree to.'));

      await tester.pageBack();
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('sign-up-consent')),
      );

      expect(find.text('New Reader'), findsOneWidget);
    });
  });

  testWidgets('a birth date is offered where the tenant checks ages', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('sign-up-birth-date')),
    );

    expect(find.text('Date of birth'), findsOneWidget);
  });

  testWidgets('no birth date is asked for where the tenant checks none', (
    tester,
  ) async {
    repository.verification = AgeVerification.none;
    await pumpApp(tester);
    // The form is already up; the tenant answer lands a frame or two later.
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byKey(const ValueKey('sign-up-birth-date')), findsNothing);
  });

  testWidgets('no consent is asked for where the tenant names no page', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('sign-up-birth-date')),
    );

    expect(find.byKey(const ValueKey('sign-up-consent')), findsNothing);
  });

  testWidgets('mismatched passwords are refused before the API is called', (
    tester,
  ) async {
    await pumpApp(tester);

    await fillSignUpForm(tester, confirmPassword: 'something-else');
    await pumpUntilFound(
      tester,
      find.text(
        'The passwords do not match. Enter the same password in both fields.',
      ),
    );

    expect(repository.lastSignUp, isNull);
  });

  group('the password length', () {
    final passwordField = find.byKey(const ValueKey('sign-up-password'));

    testWidgets('is stated beneath the password before anything is typed', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-submit')),
      );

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
      await pumpApp(tester);

      await fillSignUpForm(tester, password: 'seven77');
      await pumpUntilFound(
        tester,
        find.descendant(
          of: passwordField,
          matching: find.text(
            'This password is too short. Use at least 8 characters.',
          ),
        ),
      );

      expect(repository.lastSignUp, isNull);
    });

    testWidgets('refuses more than 72 bytes before the API is called', (
      tester,
    ) async {
      await pumpApp(tester);

      // 25 characters, but 75 bytes.
      await fillSignUpForm(tester, password: 'パスワード' * 5);
      await pumpUntilFound(
        tester,
        find.descendant(
          of: passwordField,
          matching: find.textContaining('This password is too long.'),
        ),
      );

      expect(repository.lastSignUp, isNull);
    });

    testWidgets('the API refused is said on the password field', (
      tester,
    ) async {
      repository.signUpFailure = const AuthFailure(
        AuthFailureKind.passwordTooShort,
      );
      await pumpApp(tester);

      await fillSignUpForm(tester);
      await pumpUntilFound(
        tester,
        find.descendant(
          of: passwordField,
          matching: find.text(
            'This password is too short. Use at least 8 characters.',
          ),
        ),
      );

      expect(repository.lastSignUp?.password, password);
      expect(find.byKey(const ValueKey('sign-up-error')), findsNothing);
    });
  });

  testWidgets('a password the API refused as too common is said on its field', (
    tester,
  ) async {
    repository.signUpFailure = const AuthFailure(
      AuthFailureKind.passwordTooCommon,
    );
    await pumpApp(tester);

    await fillSignUpForm(tester, password: 'password');
    await pumpUntilFound(
      tester,
      find.descendant(
        of: find.byKey(const ValueKey('sign-up-password')),
        matching: find.text(
          'This password is too common to use, or is your email address. '
          'Enter a different one.',
        ),
      ),
    );

    expect(repository.lastSignUp?.password, 'password');
    expect(find.byKey(const ValueKey('sign-up-error')), findsNothing);
  });

  testWidgets('a password refused beside one address is sent again beside '
      'another', (tester) async {
    repository.signUpFailure = const AuthFailure(
      AuthFailureKind.passwordTooCommon,
    );
    await pumpApp(tester);

    const other = 'other@example.com';
    await fillSignUpForm(tester, email: other, password: other);
    await pumpUntilFound(
      tester,
      find.textContaining('This password is too common to use'),
    );

    repository.signUpFailure = null;
    await fillSignUpForm(tester, password: other);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-pending')));
  });

  testWidgets('a refused sign-up keeps the form and says why', (tester) async {
    repository.signUpFailure = const AuthFailure(AuthFailureKind.rateLimited);
    await pumpApp(tester);

    await fillSignUpForm(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-error')));

    expect(
      find.text(
        'Too many requests in a short time. Please wait a moment and try again.',
      ),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('sign-up-submit')), findsOneWidget);
  });

  group('an address the tenant does not accept', () {
    for (final (kind, copy) in [
      (
        AuthFailureKind.emailRefused,
        'This site does not accept this email address. '
            'Use another email address.',
      ),
      (
        AuthFailureKind.emailDisposableDomain,
        'This site does not accept addresses from disposable email services. '
            'Use another email address.',
      ),
    ]) {
      testWidgets('asks for another address (${kind.name})', (tester) async {
        repository.signUpFailure = AuthFailure(kind);
        await pumpApp(tester);

        await fillSignUpForm(tester);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-up-error')),
        );

        expect(find.text(copy), findsOneWidget);
        expect(find.byKey(const ValueKey('sign-up-submit')), findsOneWidget);
      });
    }
  });

  testWidgets('the pending state asks for another confirmation email', (
    tester,
  ) async {
    await pumpApp(tester);
    await fillSignUpForm(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-pending')));

    await tester.tap(find.byKey(const ValueKey('sign-up-pending-resend')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('sign-up-pending-resent')),
    );

    expect(repository.requestedVerifications, [email]);
  });

  testWidgets('a resend the API refuses says so and leaves the way back', (
    tester,
  ) async {
    repository.requestVerificationFailure = const AuthFailure(
      AuthFailureKind.network,
    );
    await pumpApp(tester);
    await fillSignUpForm(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-up-pending')));

    await tester.tap(find.byKey(const ValueKey('sign-up-pending-resend')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('sign-up-pending-error')),
    );

    expect(
      find.text('Could not connect to the server. Please try again later.'),
      findsOneWidget,
    );
  });

  testWidgets('a confirmation link confirms the address and offers sign-in', (
    tester,
  ) async {
    repository.verificationTokens = {'good-token'};
    await pumpApp(tester, initialLocation: '/verify?token=good-token');
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('verify-email-verified')),
    );

    await tester.tap(find.byKey(const ValueKey('verify-email-sign-in')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));

    expect(find.byKey(const ValueKey('sign-in-email')), findsOneWidget);
  });

  testWidgets('an expired link leads to a fresh confirmation email', (
    tester,
  ) async {
    repository.verifyEmailFailure = const AuthFailure(
      AuthFailureKind.linkExpired,
    );
    await pumpApp(tester, initialLocation: '/verify?token=stale-token');
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('verify-email-error')),
    );

    expect(find.text('This confirmation link has expired.'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('verify-email-resend')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('resend-verification-submit')),
    );
  });

  testWidgets('a link that lost its token never reaches the API', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppRoutes.verifyEmail);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('verify-email-error')),
    );

    expect(find.text('This confirmation link is not valid.'), findsOneWidget);
    expect(find.byKey(const ValueKey('verify-email-resend')), findsOneWidget);
  });

  testWidgets('an unreachable API leaves the link to be spent again', (
    tester,
  ) async {
    repository.verifyEmailFailure = const AuthFailure(AuthFailureKind.network);
    await pumpApp(tester, initialLocation: '/verify?token=good-token');
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('verify-email-error')),
    );

    expect(find.byKey(const ValueKey('verify-email-retry')), findsOneWidget);

    repository
      ..verifyEmailFailure = null
      ..verificationTokens = {'good-token'};
    await tester.tap(find.byKey(const ValueKey('verify-email-retry')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('verify-email-verified')),
    );
  });

  testWidgets('a rate limit leaves the link to be spent again', (tester) async {
    repository.verifyEmailFailure = const AuthFailure(
      AuthFailureKind.rateLimited,
    );
    await pumpApp(tester, initialLocation: '/verify?token=good-token');
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('verify-email-error')),
    );

    expect(find.text(rateLimitCopy), findsOneWidget);
    expect(find.byKey(const ValueKey('verify-email-retry')), findsOneWidget);
    expect(find.byKey(const ValueKey('verify-email-resend')), findsNothing);
  });

  testWidgets('the resend form reports that the request was taken', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppRoutes.resendVerification);

    await tester.enterText(
      find.byKey(const ValueKey('resend-verification-email')),
      email,
    );
    await tester.tap(find.byKey(const ValueKey('resend-verification-submit')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('resend-verification-sent')),
    );

    expect(repository.requestedVerifications, [email]);
  });

  testWidgets('sign-in offers a new link for an address never confirmed', (
    tester,
  ) async {
    repository.signInFailure = const AuthFailure(
      AuthFailureKind.emailNotVerified,
    );
    await pumpApp(tester, initialLocation: AppRoutes.signIn);
    await tester.enterText(find.byKey(const ValueKey('sign-in-email')), email);
    await tester.enterText(
      find.byKey(const ValueKey('sign-in-password')),
      password,
    );
    await tester.tap(find.byKey(const ValueKey('sign-in-submit')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('sign-in-resend-verification')),
    );

    await tester.ensureVisible(
      find.byKey(const ValueKey('sign-in-resend-verification')),
    );
    await tester.tap(find.byKey(const ValueKey('sign-in-resend-verification')));
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('resend-verification-submit')),
    );

    // The address the refused attempt used, so it is not typed twice.
    expect(find.text(email), findsOneWidget);
  });
}
