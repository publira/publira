import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/sign_up_requirements.dart';
import 'package:publira/auth/step_confirmation.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_contact_repository.dart';
import 'support/pump_until.dart';
import 'support/tap.dart';

void main() {
  group('offeredProviders', () {
    const both = SignInProviders(
      apple: true,
      appleBundleIdentifier: 'com.example.reader',
      google: GoogleSignInClients(
        webClientId: 'web-client',
        iosClientId: 'ios-client',
      ),
    );

    List<IdentityProvider> offered(
      SignInProviders providers,
      TargetPlatform platform, {
      String bundleIdentifier = 'com.example.reader',
      String googleIosClientId = 'ios-client',
    }) => offeredProviders(
      providers,
      platform: platform,
      bundleIdentifier: bundleIdentifier,
      googleIosClientId: googleIosClientId,
    );

    test('iOS offers Apple, and Google through the client the build '
        'registered', () {
      expect(offered(both, TargetPlatform.iOS), [
        IdentityProvider.apple,
        IdentityProvider.google,
      ]);
      expect(
        offered(both, TargetPlatform.iOS, googleIosClientId: 'other-client'),
        [IdentityProvider.apple],
      );
      expect(offered(both, TargetPlatform.iOS, googleIosClientId: ''), [
        IdentityProvider.apple,
      ]);
    });

    test('iOS offers Apple only to the app the tenant names, never to the '
        'dev flavor', () {
      expect(
        offered(
          both,
          TargetPlatform.iOS,
          bundleIdentifier: 'com.example.reader.dev',
        ),
        isEmpty,
      );
      expect(
        offered(
          const SignInProviders(
            apple: true,
            google: GoogleSignInClients(iosClientId: 'ios-client'),
          ),
          TargetPlatform.iOS,
        ),
        isEmpty,
      );
    });

    test('iOS offers no Google without Apple beside it', () {
      expect(
        offered(
          const SignInProviders(
            google: GoogleSignInClients(iosClientId: 'ios-client'),
          ),
          TargetPlatform.iOS,
        ),
        isEmpty,
      );
    });

    test('Android offers Google through the web client alone', () {
      expect(offered(both, TargetPlatform.android), [IdentityProvider.google]);
      expect(
        offered(
          const SignInProviders(
            apple: true,
            google: GoogleSignInClients(iosClientId: 'ios-client'),
          ),
          TargetPlatform.android,
        ),
        isEmpty,
      );
    });

    const android = SignInProviders(
      apple: true,
      appleServicesId: 'com.example.reader.web',
      androidApplicationId: 'com.example.reader',
      google: GoogleSignInClients(webClientId: 'web-client'),
    );

    test('Android offers Apple through the Services ID to the app the tenant '
        'names and its dev flavor', () {
      expect(offered(android, TargetPlatform.android), [
        IdentityProvider.apple,
        IdentityProvider.google,
      ]);
      expect(
        offered(
          android,
          TargetPlatform.android,
          bundleIdentifier: 'com.example.reader.dev',
        ),
        [IdentityProvider.apple, IdentityProvider.google],
      );
      expect(
        offered(
          android,
          TargetPlatform.android,
          bundleIdentifier: 'com.example.other',
        ),
        [IdentityProvider.google],
      );
    });

    test('Android offers no Apple without a Services ID or an Android app '
        'to hand the answer to', () {
      expect(
        offered(
          const SignInProviders(
            apple: true,
            appleBundleIdentifier: 'com.example.reader',
            androidApplicationId: 'com.example.reader',
          ),
          TargetPlatform.android,
        ),
        isEmpty,
      );
      expect(
        offered(
          const SignInProviders(
            apple: true,
            appleServicesId: 'com.example.reader.web',
          ),
          TargetPlatform.android,
        ),
        isEmpty,
      );
    });

    test('Android offers Microsoft wherever the tenant does, and iOS only '
        'beside Apple', () {
      const microsoft = SignInProviders(microsoftClientId: 'microsoft-client');
      const besideApple = SignInProviders(
        apple: true,
        appleBundleIdentifier: 'com.example.reader',
        microsoftClientId: 'microsoft-client',
      );

      expect(offered(microsoft, TargetPlatform.android), [
        IdentityProvider.microsoft,
      ]);
      expect(offered(microsoft, TargetPlatform.iOS), isEmpty);
      expect(offered(besideApple, TargetPlatform.iOS), [
        IdentityProvider.apple,
        IdentityProvider.microsoft,
      ]);
    });

    test('other platforms offer none', () {
      expect(offered(both, TargetPlatform.linux), isEmpty);
    });
  });

  late FakeAuthRepository repository;
  late AuthController auth;
  late FakeProviderSignIn providerSignIn;
  late GoRouter router;

  setUp(() {
    repository = FakeAuthRepository()
      ..signInProviders = const SignInProviders(
        apple: true,
        google: GoogleSignInClients(webClientId: 'web-client'),
      );
    providerSignIn = FakeProviderSignIn();
    auth = fakeAuthController(repository: repository);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.signIn,
    ProviderSignIn? signIn,
    bool withSignIn = true,
  }) async {
    await tester.pumpWidget(
      PubliraApp(
        router: router = createAppRouter(initialLocation: initialLocation),
        catalog: FakeCatalogRepository(
          series: fixtureSeries,
          details: fixtureDetails(),
          episodes: fixtureEpisodes(),
        ),
        auth: auth,
        providerSignIn: withSignIn ? signIn ?? providerSignIn : null,
        contact: FakeContactRepository(),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  final googleButton = find.byKey(const ValueKey('sign-in-with-google'));

  group('the sign-in screen', () {
    testWidgets('offers a button per provider under the form', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, googleButton);

      expect(find.text('Continue with Apple'), findsOneWidget);
      expect(find.text('Continue with Google'), findsOneWidget);
      expect(find.text('or'), findsOneWidget);
    });

    testWidgets('offers Microsoft in words alone and signs in with it', (
      tester,
    ) async {
      providerSignIn.providers = const [IdentityProvider.microsoft];
      await pumpApp(tester);
      final button = find.byKey(const ValueKey('sign-in-with-microsoft'));
      await pumpUntilFound(tester, button);
      expect(find.text('Continue with Microsoft'), findsOneWidget);
      expect(
        find.descendant(of: button, matching: find.byType(Image)),
        findsNothing,
      );

      await tapVisible(tester, button);
      await pumpUntilTrue(tester, () => auth.isSignedIn);

      expect(providerSignIn.requested, [IdentityProvider.microsoft]);
    });

    testWidgets('offers none where this run has no provider sign-in', (
      tester,
    ) async {
      await pumpApp(tester, withSignIn: false);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-in-submit')),
      );

      expect(googleButton, findsNothing);
      expect(find.text('or'), findsNothing);
    });

    testWidgets('offers none where the device offers none of the tenant\'s', (
      tester,
    ) async {
      providerSignIn.providers = const [];
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-in-submit')),
      );
      await tester.pump(const Duration(milliseconds: 50));

      expect(googleButton, findsNothing);
    });

    testWidgets('signs in with the token the provider issued and leaves the '
        'form', (tester) async {
      await pumpApp(tester, initialLocation: AppRoutes.catalog);
      unawaited(router.push(AppRoutes.signIn));
      await pumpUntilFound(tester, googleButton);

      await tapVisible(tester, googleButton);
      await pumpUntilTrue(tester, () => auth.isSignedIn);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
      );

      expect(providerSignIn.requested, [IdentityProvider.google]);
      final call = repository.providerSignIns.single;
      expect(call.credential.idToken, 'google-id-token-1');
      expect(call.credential.nonce, 'google-nonce-1');
      expect(call.agreedPageVersionIds, isEmpty);
      expect(router.state.uri.path, AppRoutes.catalog);
    });

    testWidgets('a closed provider sheet leaves the form as it was', (
      tester,
    ) async {
      providerSignIn.failure = const ProviderSignInCancelled();
      await pumpApp(tester);
      await pumpUntilFound(tester, googleButton);

      await tapVisible(tester, googleButton);
      await tester.pump(const Duration(milliseconds: 50));

      expect(
        find.byKey(const ValueKey('provider-sign-in-error')),
        findsNothing,
      );
      expect(repository.providerSignIns, isEmpty);
      expect(auth.isSignedIn, isFalse);
    });

    testWidgets('an account the API will not sign in says to use the email '
        'address', (tester) async {
      repository.providerSignInFailures.add(
        const AuthFailure(AuthFailureKind.providerRefused),
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, googleButton);

      await tapVisible(tester, googleButton);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('provider-sign-in-error')),
      );

      expect(
        find.text(
          'This account cannot sign in here. Sign in with your email address '
          'instead.',
        ),
        findsOneWidget,
      );
      expect(auth.isSignedIn, isFalse);
    });

    testWidgets('a suspended account says so and is led to the contact form', (
      tester,
    ) async {
      repository.providerSignInFailures.add(
        const AuthFailure(AuthFailureKind.accountSuspended),
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, googleButton);

      await tapVisible(tester, googleButton);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('provider-sign-in-error')),
      );

      expect(
        find.text(
          'This account has been suspended and cannot sign in. Contact the '
          'people who run this site for details.',
        ),
        findsOneWidget,
      );
      expect(
        find.text(
          'This account cannot sign in here. Sign in with your email address '
          'instead.',
        ),
        findsNothing,
      );
      expect(auth.isSignedIn, isFalse);

      await tapVisible(
        tester,
        find.byKey(const ValueKey('provider-sign-in-contact')),
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('contact-submit')),
      );

      expect(router.state.uri.path, AppRoutes.accountContact);
    });

    for (final (kind, copy) in const [
      (
        AuthFailureKind.rateLimited,
        'Too many requests in a short time. Please wait a moment and try '
            'again.',
      ),
      (
        AuthFailureKind.network,
        'Could not connect to the server. Please try again later.',
      ),
    ]) {
      testWidgets('a sign-in that fails as ${kind.name} says why', (
        tester,
      ) async {
        repository.providerSignInFailures.add(AuthFailure(kind));
        await pumpApp(tester);
        await pumpUntilFound(tester, googleButton);

        await tapVisible(tester, googleButton);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('provider-sign-in-error')),
        );

        expect(find.text(copy), findsOneWidget);
        expect(auth.isSignedIn, isFalse);
      });
    }

    testWidgets('a provider that fails on the device says it is not available '
        'and sends nothing', (tester) async {
      providerSignIn.failure = const ProviderSignInFailure('no token');
      await pumpApp(tester);
      await pumpUntilFound(tester, googleButton);

      await tapVisible(tester, googleButton);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('provider-sign-in-error')),
      );

      expect(
        find.text('This sign-in method is not available right now.'),
        findsOneWidget,
      );
      expect(repository.providerSignIns, isEmpty);
      expect(auth.isSignedIn, isFalse);
    });
  });

  group('a first sign-in the tenant asks consent for', () {
    const terms = LegalPage(
      slug: '/terms',
      title: 'Terms of Service',
      versionId: 'terms-v1',
    );

    testWidgets('asks for the consent before sending when the pages could not '
        'be read at first', (tester) async {
      repository
        ..termsPage = terms
        ..birthDateFailure = const AuthFailure(AuthFailureKind.network)
        ..providerSignInFailures.add(
          const AuthFailure(AuthFailureKind.consentRequired),
        );
      await pumpApp(tester);
      await pumpUntilFound(tester, googleButton);
      await tapVisible(tester, googleButton);
      final submit = find.byKey(const ValueKey('continue-sign-up-submit'));
      await pumpUntilRouteSettled(tester, submit);
      final consent = find.byKey(const ValueKey('sign-up-consent'));
      expect(repository.signUpRequirementsLocales, ['en']);
      expect(consent, findsNothing);

      repository.birthDateFailure = null;
      await tapVisible(tester, submit);
      await pumpUntilFound(tester, consent);

      expect(repository.providerSignIns, hasLength(1));
      expect(tester.widget<CheckboxListTile>(consent).value, isFalse);

      await tapVisible(tester, consent);
      await tapVisible(tester, submit);
      await pumpUntilTrue(tester, () => auth.isSignedIn);

      expect(repository.providerSignIns.last.agreedPageVersionIds, [
        'terms-v1',
      ]);
    });

    testWidgets('continues on a screen that sends the same token with the '
        'consent', (tester) async {
      repository
        ..termsPage = terms
        ..providerSignInFailures.add(
          const AuthFailure(AuthFailureKind.consentRequired),
        );
      await pumpApp(tester, initialLocation: AppRoutes.catalog);
      unawaited(router.push(AppRoutes.signIn));
      await pumpUntilFound(tester, googleButton);

      await tapVisible(tester, googleButton);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('continue-sign-up-submit')),
      );
      expect(find.text('Finish signing up'), findsOneWidget);

      await tapVisible(
        tester,
        find.byKey(const ValueKey('continue-sign-up-submit')),
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-up-consent-error')),
      );
      expect(repository.providerSignIns, hasLength(1));

      await tapVisible(tester, find.byKey(const ValueKey('sign-up-consent')));
      await tapVisible(
        tester,
        find.byKey(const ValueKey('continue-sign-up-submit')),
      );
      await pumpUntilTrue(tester, () => auth.isSignedIn);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
      );

      expect(repository.providerSignIns, hasLength(2));
      final [first, second] = repository.providerSignIns;
      expect(second.credential, same(first.credential));
      expect(second.agreedPageVersionIds, ['terms-v1']);
      expect(router.state.uri.path, AppRoutes.catalog);
    });

    const republishedTerms = LegalPage(
      slug: '/terms',
      title: 'Terms of Service',
      versionId: 'terms-v2',
    );
    const consentChangedCopy =
        'The pages to agree to have been updated. Read them and agree again.';
    final submit = find.byKey(const ValueKey('continue-sign-up-submit'));
    final startAgain = find.byKey(
      const ValueKey('continue-sign-up-start-again'),
    );
    final error = find.byKey(const ValueKey('continue-sign-up-error'));
    final consent = find.byKey(const ValueKey('sign-up-consent'));

    /// Signs in with Google, on the way to the announcements, and gives the
    /// consent asked for, which is left to the test to send.
    Future<void> agreeToTerms(WidgetTester tester) async {
      repository
        ..termsPage = terms
        ..providerSignInFailures.add(
          const AuthFailure(AuthFailureKind.consentRequired),
        );
      await pumpApp(
        tester,
        initialLocation: AppRoutes.signInPath(
          returnTo: AppRoutes.announcements,
        ),
      );
      await pumpUntilFound(tester, googleButton);
      await tapVisible(tester, googleButton);
      await pumpUntilRouteSettled(tester, consent);
      await tapVisible(tester, consent);
    }

    /// Agrees to the terms put in place of the ones already agreed to, and
    /// expects the account to be created with those.
    Future<void> agreeToRepublishedTerms(WidgetTester tester) async {
      expect(tester.widget<CheckboxListTile>(consent).value, isFalse);
      expect(startAgain, findsNothing);

      await tapVisible(tester, consent);
      await tapVisible(tester, submit);
      await pumpUntilTrue(tester, () => auth.isSignedIn);

      final sent = repository.providerSignIns;
      expect(sent.last.credential, same(sent.first.credential));
      expect(sent.last.agreedPageVersionIds, ['terms-v2']);
    }

    for (final (kind, copy) in const [
      (
        AuthFailureKind.network,
        'Could not connect to the server. Please try again later.',
      ),
      (
        AuthFailureKind.rateLimited,
        'Too many requests in a short time. Please wait a moment and try '
            'again.',
      ),
      (
        AuthFailureKind.birthDateInvalid,
        'Enter your date of birth as a past calendar date.',
      ),
    ]) {
      testWidgets('keeps the token after the ${kind.name} failure and sends it '
          'again', (tester) async {
        await agreeToTerms(tester);
        repository.providerSignInFailures.add(AuthFailure(kind));

        await tapVisible(tester, submit);
        await pumpUntilFound(tester, error);

        expect(
          find.descendant(of: error, matching: find.text(copy)),
          findsOneWidget,
        );
        expect(startAgain, findsNothing);
        expect(auth.isSignedIn, isFalse);

        await tapVisible(tester, submit);
        await pumpUntilTrue(tester, () => auth.isSignedIn);

        final [first, _, last] = repository.providerSignIns;
        expect(last.credential, same(first.credential));
        expect(last.agreedPageVersionIds, ['terms-v1']);
      });
    }

    for (final (kind, copy) in const [
      (AuthFailureKind.invalidInput, 'The sign-in took too long. Start again.'),
      (
        AuthFailureKind.providerRefused,
        'This account cannot sign in here. Sign in with your email address '
            'instead.',
      ),
    ]) {
      testWidgets('takes the token for spent after the ${kind.name} failure '
          'and only offers a fresh sign-in', (tester) async {
        await agreeToTerms(tester);
        repository.providerSignInFailures.add(AuthFailure(kind));

        await tapVisible(tester, submit);
        await pumpUntilFound(tester, error);

        expect(
          find.descendant(of: error, matching: find.text(copy)),
          findsOneWidget,
        );
        expect(submit, findsNothing);
        expect(auth.isSignedIn, isFalse);

        await tapVisible(tester, startAgain);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        expect(
          router.state.uri.toString(),
          AppRoutes.signInPath(returnTo: AppRoutes.announcements),
        );
      });
    }

    testWidgets('asks again for terms republished before sending', (
      tester,
    ) async {
      await agreeToTerms(tester);
      repository.termsPage = republishedTerms;

      await tapVisible(tester, submit);
      final changed = find.byKey(const ValueKey('sign-up-consent-changed'));
      await pumpUntilFound(tester, changed);

      expect(
        find.descendant(of: changed, matching: find.text(consentChangedCopy)),
        findsOneWidget,
      );
      expect(repository.providerSignIns, hasLength(1));
      await agreeToRepublishedTerms(tester);
    });

    testWidgets('asks again for terms republished while sending', (
      tester,
    ) async {
      await agreeToTerms(tester);
      final gate = repository.providerSignInGate = Completer<void>();
      repository.providerSignInFailures.add(
        const AuthFailure(AuthFailureKind.consentRequired),
      );

      await tapVisible(tester, submit);
      await pumpUntilTrue(tester, () => repository.providerSignIns.length == 2);
      repository.termsPage = republishedTerms;
      gate.complete();
      await pumpUntilFound(tester, error);
      await tester.pump();

      expect(
        find.descendant(of: error, matching: find.text(consentChangedCopy)),
        findsOneWidget,
      );
      await agreeToRepublishedTerms(tester);
    });

    testWidgets('moves on to the code of an account that holds an '
        'authenticator by then', (tester) async {
      await agreeToTerms(tester);
      repository.mfaEnabled = true;

      await tapVisible(tester, submit);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('two-step-submit')),
      );

      expect(submit, findsNothing);
      expect(auth.isSignedIn, isFalse);

      await tester.enterText(
        find.byKey(const ValueKey('two-step-code')),
        FakeAuthRepository.mfaCode,
      );
      await tapVisible(tester, find.byKey(const ValueKey('two-step-submit')));
      await pumpUntilTrue(tester, () => auth.isSignedIn);
      await tester.pump();

      expect(router.state.uri.path, AppRoutes.announcements);
    });

    testWidgets('reached without a token offers a fresh sign-in', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: AppRoutes.continueSignUp);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('continue-sign-up-expired')),
      );

      await tester.tap(
        find.byKey(const ValueKey('continue-sign-up-start-again')),
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('sign-in-submit')),
      );
    });
  });

  group('linked accounts', () {
    final google = LinkedIdentity(
      provider: IdentityProvider.google,
      email: 'member@gmail.example',
      linkedAt: DateTime.utc(2026, 1, 2),
    );

    setUp(() {
      auth = fakeAuthController(session: fakeSession, repository: repository);
    });

    testWidgets('lists each linked account and unlinks one', (tester) async {
      repository.identities = [google];
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-google')),
      );

      expect(find.text('Google'), findsOneWidget);
      expect(find.textContaining('member@gmail.example'), findsOneWidget);

      await tester.tap(
        find.byKey(const ValueKey('linked-account-unlink-google')),
      );
      // Nothing is unlinked until the password the dialog asks for is given.
      final password = find.byKey(const ValueKey('step-confirmation-password'));
      await pumpUntilFound(tester, password);
      expect(repository.identities, [google]);
      await tester.enterText(password, 'memberpass');
      await tester.tap(find.byKey(const ValueKey('step-confirmation-submit')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-link-google')),
      );

      expect(find.text('The account was unlinked.'), findsOneWidget);
      expect(repository.identities, isEmpty);
      expect(
        repository.stepConfirmations.single,
        isA<ConfirmedByPassword>().having(
          (confirmation) => confirmation.password,
          'password',
          'memberpass',
        ),
      );
    });

    testWidgets('a linked account that carries no address shows only when it '
        'was linked', (tester) async {
      repository.identities = [
        LinkedIdentity(
          provider: IdentityProvider.microsoft,
          email: '',
          linkedAt: DateTime.utc(2026, 1, 2),
        ),
      ];
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      final row = find.byKey(const ValueKey('linked-account-microsoft'));
      await pumpUntilFound(tester, row);

      expect(
        find.descendant(of: row, matching: find.text('Microsoft')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: row, matching: find.textContaining('\n')),
        findsNothing,
      );
    });

    testWidgets('a list that could not be read offers a retry', (tester) async {
      repository
        ..identities = [google]
        ..identitiesFailure = const AuthFailure(AuthFailureKind.network);
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-accounts-error')),
      );

      expect(find.text('Could not load your linked accounts.'), findsOneWidget);

      repository.identitiesFailure = null;
      await tester.tap(find.byKey(const ValueKey('linked-accounts-retry')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-unlink-google')),
      );

      expect(find.byKey(const ValueKey('linked-accounts-error')), findsNothing);
    });

    for (final (kind, copy) in const [
      (
        AuthFailureKind.rateLimited,
        'Too many requests in a short time. Please wait a moment and try '
            'again.',
      ),
      (
        AuthFailureKind.network,
        'Could not connect to the server. Please try again later.',
      ),
      (
        AuthFailureKind.lastSignInMethod,
        'Your account has no password or passkey, so the last linked account '
            'stays linked.',
      ),
    ]) {
      testWidgets('an unlink that fails as ${kind.name} says why', (
        tester,
      ) async {
        repository
          ..identities = [google]
          ..unlinkFailure = AuthFailure(kind);
        await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('linked-account-unlink-google')),
        );

        await tester.tap(
          find.byKey(const ValueKey('linked-account-unlink-google')),
        );
        final password = find.byKey(
          const ValueKey('step-confirmation-password'),
        );
        await pumpUntilFound(tester, password);
        await tester.enterText(password, 'memberpass');
        await tester.tap(
          find.byKey(const ValueKey('step-confirmation-submit')),
        );
        await pumpUntilFound(tester, find.text(copy));

        expect(repository.identities, [google]);
      });
    }

    testWidgets('offers to link each provider the device offers that the '
        'account has none of', (tester) async {
      repository.identities = [google];
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-link-apple')),
      );

      expect(
        find.byKey(const ValueKey('linked-account-link-microsoft')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('linked-account-unlink-google')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('linked-account-link-google')),
        findsNothing,
      );
    });

    testWidgets('offers no link where this run has no provider sign-in', (
      tester,
    ) async {
      await pumpApp(
        tester,
        initialLocation: AppRoutes.accountLinkedAccounts,
        withSignIn: false,
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-accounts-empty')),
      );

      expect(find.text('Link'), findsNothing);
    });

    testWidgets('links a provider with a fresh sign-in and lists it', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-link-google')),
      );

      await tester.tap(
        find.byKey(const ValueKey('linked-account-link-google')),
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-unlink-google')),
      );

      expect(providerSignIn.requested, [IdentityProvider.google]);
      expect(repository.linkCredentials.single.idToken, 'google-id-token-1');
      expect(
        find.text(
          'Your Google account was linked. You can now sign in with it.',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('linked@google.example'), findsOneWidget);
    });

    testWidgets('keeps every row still until the accounts are read again', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-link-google')),
      );
      final reread = repository.identitiesGate = Completer<void>();

      await tester.tap(
        find.byKey(const ValueKey('linked-account-link-google')),
      );
      await pumpUntilFound(
        tester,
        find.text(
          'Your Google account was linked. You can now sign in with it.',
        ),
      );

      for (final key in const ['link-google', 'link-apple']) {
        final button = tester.widget<TextButton>(
          find.byKey(ValueKey('linked-account-$key')),
        );
        expect(button.onPressed, isNull, reason: key);
      }

      reread.complete();
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-unlink-google')),
      );
      final unlink = tester.widget<TextButton>(
        find.byKey(const ValueKey('linked-account-unlink-google')),
      );
      expect(unlink.onPressed, isNotNull);
      expect(repository.linkCredentials, hasLength(1));
    });

    testWidgets('a closed provider sheet links nothing and says nothing', (
      tester,
    ) async {
      providerSignIn.failure = const ProviderSignInCancelled();
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-link-google')),
      );

      await tester.tap(
        find.byKey(const ValueKey('linked-account-link-google')),
      );
      await tester.pump(const Duration(milliseconds: 50));

      expect(repository.linkCredentials, isEmpty);
      expect(find.byType(SnackBar), findsNothing);
      final link = tester.widget<TextButton>(
        find.byKey(const ValueKey('linked-account-link-google')),
      );
      expect(link.onPressed, isNotNull);
    });

    for (final (kind, copy) in const [
      (
        AuthFailureKind.linkedToAnotherAccount,
        'This Google account is already linked to another account. Unlink it '
            'from that account first.',
      ),
      (
        AuthFailureKind.providerAlreadyLinked,
        'Your account already has a Google account linked. Unlink it first to '
            'link another one.',
      ),
      (
        AuthFailureKind.invalidInput,
        'Could not confirm your sign-in with Google. Try again.',
      ),
      (
        AuthFailureKind.providerRefused,
        'This sign-in method is not available right now.',
      ),
      (
        AuthFailureKind.rateLimited,
        'Too many requests in a short time. Please wait a moment and try '
            'again.',
      ),
      (
        AuthFailureKind.network,
        'Could not connect to the server. Please try again later.',
      ),
    ]) {
      testWidgets('a link that fails as ${kind.name} says why', (tester) async {
        repository.linkFailure = AuthFailure(kind);
        await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('linked-account-link-google')),
        );

        await tester.tap(
          find.byKey(const ValueKey('linked-account-link-google')),
        );
        await pumpUntilFound(tester, find.text(copy));

        expect(repository.identities, isEmpty);
        expect(
          find.byKey(const ValueKey('linked-account-link-google')),
          findsOneWidget,
        );
      });
    }

    testWidgets('a provider that fails on the device links nothing and says it '
        'is not available', (tester) async {
      providerSignIn.failure = const ProviderSignInFailure('no token');
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-account-link-google')),
      );

      await tester.tap(
        find.byKey(const ValueKey('linked-account-link-google')),
      );
      await pumpUntilFound(
        tester,
        find.text('This sign-in method is not available right now.'),
      );

      expect(repository.linkCredentials, isEmpty);
    });

    testWidgets('keeps the last one of an account without a password', (
      tester,
    ) async {
      repository
        ..identities = [google]
        ..hasPassword = false;
      await pumpApp(tester, initialLocation: AppRoutes.accountLinkedAccounts);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('linked-accounts-last')),
      );

      final unlink = tester.widget<TextButton>(
        find.byKey(const ValueKey('linked-account-unlink-google')),
      );
      expect(unlink.onPressed, isNull);
    });
  });

  group('the email address and password of an account without a password', () {
    setUp(() {
      auth = fakeAuthController(session: fakeSession, repository: repository);
      repository
        ..hasPassword = false
        ..identities = const [
          LinkedIdentity(
            provider: IdentityProvider.google,
            email: 'member@gmail.example',
          ),
        ];
    });

    final googleConfirm = find.byKey(
      const ValueKey('change-email-with-google'),
    );

    testWidgets('an email change confirms with a fresh sign-in to the linked '
        'provider', (tester) async {
      await pumpApp(tester, initialLocation: AppRoutes.accountEmail);
      await pumpUntilFound(tester, googleConfirm);

      expect(find.byKey(const ValueKey('change-email-password')), findsNothing);
      // Apple is offered by the device but not linked to this account.
      expect(
        find.byKey(const ValueKey('change-email-with-apple')),
        findsNothing,
      );

      await tester.enterText(
        find.byKey(const ValueKey('change-email-new')),
        'moved@example.com',
      );
      await tester.tap(googleConfirm);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-email-requested')),
      );

      expect(providerSignIn.requested, [IdentityProvider.google]);
      final call = repository.emailChanges.single;
      expect(call.currentEmail, repository.email);
      expect(call.newEmail, 'moved@example.com');
      expect(call.currentPassword, isEmpty);
      expect(call.credential?.idToken, 'google-id-token-1');
      expect(auth.isSignedIn, isTrue);
    });

    testWidgets('an address the form refuses never opens the provider', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: AppRoutes.accountEmail);
      await pumpUntilFound(tester, googleConfirm);

      await tester.enterText(
        find.byKey(const ValueKey('change-email-new')),
        repository.email,
      );
      await tester.tap(googleConfirm);
      await tester.pump();

      expect(
        find.text('Enter an address different from your current one.'),
        findsOneWidget,
      );
      expect(providerSignIn.requested, isEmpty);
      expect(repository.emailChanges, isEmpty);
    });

    testWidgets('a closed provider sheet leaves the email form as it was', (
      tester,
    ) async {
      providerSignIn.failure = const ProviderSignInCancelled();
      await pumpApp(tester, initialLocation: AppRoutes.accountEmail);
      await pumpUntilFound(tester, googleConfirm);

      await tester.enterText(
        find.byKey(const ValueKey('change-email-new')),
        'moved@example.com',
      );
      await tester.tap(googleConfirm);
      await pumpUntilTrue(tester, () => providerSignIn.requested.isNotEmpty);
      await tester.pump();

      expect(find.byKey(const ValueKey('change-email-error')), findsNothing);
      expect(repository.emailChanges, isEmpty);
      expect(tester.widget<FilledButton>(googleConfirm).onPressed, isNotNull);
    });

    testWidgets('a sign-in to another account keeps the form and says why', (
      tester,
    ) async {
      repository.identities = const [
        LinkedIdentity(provider: IdentityProvider.apple, email: ''),
        LinkedIdentity(provider: IdentityProvider.google, email: ''),
      ];
      repository.accountFailure = const AuthFailure(
        AuthFailureKind.invalidInput,
      );
      await pumpApp(tester, initialLocation: AppRoutes.accountEmail);
      await pumpUntilFound(tester, googleConfirm);

      expect(
        find.byKey(const ValueKey('change-email-with-apple')),
        findsOneWidget,
      );

      await tester.enterText(
        find.byKey(const ValueKey('change-email-new')),
        'moved@example.com',
      );
      await tester.tap(googleConfirm);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-email-error')),
      );

      expect(
        find.text(
          'Could not request the email change. Check what you entered.',
        ),
        findsOneWidget,
      );
      expect(auth.isSignedIn, isTrue);
    });

    testWidgets('a provider sign-in that fails keeps the email form and says '
        'to try again', (tester) async {
      providerSignIn.failure = const ProviderSignInFailure('no token');
      await pumpApp(tester, initialLocation: AppRoutes.accountEmail);
      await pumpUntilFound(tester, googleConfirm);

      await tester.enterText(
        find.byKey(const ValueKey('change-email-new')),
        'moved@example.com',
      );
      await tester.tap(googleConfirm);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-email-error')),
      );

      expect(
        find.text('Your sign-in could not be confirmed. Try again.'),
        findsOneWidget,
      );
      expect(repository.emailChanges, isEmpty);
    });

    testWidgets('an email change says so where no linked provider can sign '
        'in here', (tester) async {
      providerSignIn.providers = const [IdentityProvider.apple];
      await pumpApp(tester, initialLocation: AppRoutes.accountEmail);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-email-provider-note')),
      );

      expect(
        find.textContaining('Set a password first to change your email'),
        findsOneWidget,
      );
      expect(googleConfirm, findsNothing);
    });

    testWidgets('the password screen sends the reader to set one through the '
        'reset', (tester) async {
      await pumpApp(tester, initialLocation: AppRoutes.accountPassword);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-password-set-link')),
      );

      expect(find.text('Set a password'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('change-password-current')),
        findsNothing,
      );

      await tester.tap(find.byKey(const ValueKey('change-password-set-link')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('reset-password-submit')),
      );

      expect(
        tester
            .widget<TextFormField>(
              find.byKey(const ValueKey('reset-password-email')),
            )
            .controller
            ?.text,
        repository.email,
      );

      await tester.tap(find.byKey(const ValueKey('reset-password-submit')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('reset-password-sent')),
      );

      expect(repository.requestedPasswordResets, [repository.email]);
    });

    testWidgets('the password screen offers another try when the account '
        'cannot be read', (tester) async {
      repository.identitiesFailure = const AuthFailure(AuthFailureKind.network);
      await pumpApp(tester, initialLocation: AppRoutes.accountPassword);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-password-load-error')),
      );

      repository.identitiesFailure = null;
      await tester.tap(find.byKey(const ValueKey('change-password-retry')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('change-password-set-link')),
      );
    });
  });

  group('deleting an account without a password', () {
    setUp(() {
      auth = fakeAuthController(session: fakeSession, repository: repository);
      repository
        ..hasPassword = false
        ..identities = const [
          LinkedIdentity(
            provider: IdentityProvider.google,
            email: 'member@gmail.example',
          ),
        ];
    });

    testWidgets('confirms with a fresh sign-in to the linked provider', (
      tester,
    ) async {
      await pumpApp(tester, initialLocation: AppRoutes.accountDelete);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('delete-account-with-google')),
      );

      expect(
        find.byKey(const ValueKey('delete-account-password')),
        findsNothing,
      );
      // Apple is offered by the device but not linked to this account.
      expect(
        find.byKey(const ValueKey('delete-account-with-apple')),
        findsNothing,
      );

      await tester.tap(
        find.byKey(const ValueKey('delete-account-with-google')),
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('delete-account-confirm-delete')),
      );
      await tester.tap(
        find.byKey(const ValueKey('delete-account-confirm-delete')),
      );
      await pumpUntilTrue(tester, () => repository.deleted);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
      );

      expect(providerSignIn.requested, [IdentityProvider.google]);
      expect(
        repository.deletionCredentials.single.idToken,
        'google-id-token-1',
      );
      expect(auth.isSignedIn, isFalse);
      expect(router.state.uri.path, AppRoutes.catalog);
    });

    testWidgets('a sign-in to another account deletes nothing and says to '
        'try again', (tester) async {
      repository.accountFailure = const AuthFailure(
        AuthFailureKind.invalidInput,
      );
      await pumpApp(tester, initialLocation: AppRoutes.accountDelete);
      final google = find.byKey(const ValueKey('delete-account-with-google'));
      await pumpUntilFound(tester, google);

      await tester.tap(google);
      final confirm = find.byKey(
        const ValueKey('delete-account-confirm-delete'),
      );
      await pumpUntilFound(tester, confirm);
      await tester.tap(confirm);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('delete-account-error')),
      );

      expect(
        find.text('Your sign-in could not be confirmed. Try again.'),
        findsOneWidget,
      );
      expect(repository.deleted, isFalse);
      expect(auth.isSignedIn, isTrue);
    });

    testWidgets('says so where no linked provider can sign in here', (
      tester,
    ) async {
      providerSignIn.providers = const [IdentityProvider.apple];
      await pumpApp(tester, initialLocation: AppRoutes.accountDelete);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('delete-account-provider-note')),
      );

      expect(
        find.textContaining('None of the accounts linked to yours'),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('delete-account-with-google')),
        findsNothing,
      );
    });
  });
}
