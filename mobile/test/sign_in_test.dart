import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_snack_bar_action.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_contact_repository.dart';
import 'support/pump_until.dart';
import 'support/tap.dart';

void main() {
  final seriesId = fixtureSeries.first.id;
  final episodeId = '$seriesId-ep-1';

  late FakeAuthRepository repository;
  late AuthController auth;
  late FakeCatalogRepository catalog;
  late GoRouter router;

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
    String initialLocation = AppRoutes.catalog,
  }) async {
    await tester.pumpWidget(
      PubliraApp(
        router: router = createAppRouter(initialLocation: initialLocation),
        catalog: catalog,
        auth: auth,
        contact: FakeContactRepository(),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  Future<void> submitCredentials(
    WidgetTester tester, {
    String email = 'member@example.com',
    String password = 'memberpass',
  }) async {
    await tester.enterText(find.byKey(const ValueKey('sign-in-email')), email);
    await tester.enterText(
      find.byKey(const ValueKey('sign-in-password')),
      password,
    );
    await tester.tap(find.byKey(const ValueKey('sign-in-submit')));
  }

  testWidgets('the account tab opens the sign-in screen while signed out', (
    tester,
  ) async {
    await pumpApp(tester);

    await tester.tap(find.byKey(const ValueKey('tab-account')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('account-sign-in')));
    await tester.tap(find.byKey(const ValueKey('account-sign-in')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));

    expect(find.byKey(const ValueKey('sign-in-email')), findsOneWidget);
    expect(find.byKey(const ValueKey('sign-in-password')), findsOneWidget);
    expect(router.state.uri.path, AppTab.account.locate(AppRoutes.signIn));
  });

  testWidgets('signing in returns to the catalog, and the account tab shows '
      'the account', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.signIn);

    await submitCredentials(tester);
    await pumpUntilFound(
      tester,
      find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
    );

    expect(auth.isSignedIn, isTrue);
    expect(repository.lastEmail, 'member@example.com');
    expect(repository.lastPassword, 'memberpass');
    expect(router.state.uri.path, AppRoutes.catalog);

    await tester.tap(find.byKey(const ValueKey('tab-account')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('account-name')));

    expect(find.text(fakeSession.userName), findsOneWidget);
  });

  testWidgets('rejected credentials stay on the form with a reason', (
    tester,
  ) async {
    repository.signInFailure = const AuthFailure(
      AuthFailureKind.invalidCredentials,
    );
    await pumpApp(tester, initialLocation: AppRoutes.signIn);

    await submitCredentials(tester, password: 'wrong');
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-error')));

    expect(
      find.text(
        'That email address or password is incorrect. Check them and try again.',
      ),
      findsOneWidget,
    );
    expect(auth.isSignedIn, isFalse);
    expect(find.byKey(const ValueKey('sign-in-submit')), findsOneWidget);
  });

  group('an account refused once its password verified', () {
    final resend = find.byKey(const ValueKey('sign-in-resend-verification'));
    final contact = find.byKey(const ValueKey('sign-in-contact'));

    testWidgets('a suspended account is led to the contact form and offered '
        'no new link', (tester) async {
      repository.signInFailure = const AuthFailure(
        AuthFailureKind.accountSuspended,
      );
      await pumpApp(tester, initialLocation: AppRoutes.signIn);

      await submitCredentials(tester);
      await pumpUntilFound(tester, contact);

      expect(
        find.text(
          'This account has been suspended and cannot sign in. Contact the '
          'people who run this site for details.',
        ),
        findsOneWidget,
      );
      expect(resend, findsNothing);
      expect(auth.isSignedIn, isFalse);

      await tapVisible(tester, contact);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('contact-submit')),
      );

      expect(router.state.uri.path, AppRoutes.accountContact);
    });

    testWidgets('an unconfirmed address is offered a new link and not the '
        'contact form', (tester) async {
      repository.signInFailure = const AuthFailure(
        AuthFailureKind.emailNotVerified,
      );
      await pumpApp(tester, initialLocation: AppRoutes.signIn);

      await submitCredentials(tester);
      await pumpUntilFound(tester, resend);

      expect(contact, findsNothing);
    });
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
    testWidgets('a sign-in that fails as ${kind.name} stays on the form and '
        'says why', (tester) async {
      repository.signInFailure = AuthFailure(kind);
      await pumpApp(tester, initialLocation: AppRoutes.signIn);

      await submitCredentials(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-error')));

      expect(find.text(copy), findsOneWidget);
      expect(auth.isSignedIn, isFalse);
      expect(find.byKey(const ValueKey('sign-in-submit')), findsOneWidget);
    });
  }

  testWidgets('a store that refuses the session still signs the reader in', (
    tester,
  ) async {
    // The keychain only decides whether the next launch is signed in too, so
    // a refusal is not the reader's error to see on the form.
    auth = fakeAuthController(
      repository: repository,
      store: InMemorySessionStore(
        writeError: PlatformException(code: 'Storage error'),
      ),
    );
    await pumpApp(tester, initialLocation: AppRoutes.signIn);

    await submitCredentials(tester);
    await pumpUntilFound(
      tester,
      find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
    );

    expect(auth.isSignedIn, isTrue);
    expect(find.byKey(const ValueKey('sign-in-error')), findsNothing);
  });

  testWidgets('an empty form reports which field is missing', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.signIn);

    await tester.tap(find.byKey(const ValueKey('sign-in-submit')));
    await pumpUntilFound(tester, find.text('Enter your email address.'));

    expect(find.text('Enter your password.'), findsOneWidget);
    expect(repository.lastEmail, isNull);
  });

  testWidgets('signing out returns the account screen to its signed-out copy', (
    tester,
  ) async {
    auth = fakeAuthController(session: fakeSession, repository: repository);
    await pumpApp(tester, initialLocation: AppRoutes.account);
    await pumpUntilFound(tester, find.byKey(const ValueKey('account-list')));

    await tapVisible(
      tester,
      find.byKey(const ValueKey('account-sign-out')),
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('account-list')),
        matching: find.byType(Scrollable),
      ),
    );
    await pumpUntilFound(tester, find.text('You are not signed in.'));

    expect(auth.isSignedIn, isFalse);
    expect(auth.accessToken, isEmpty);
  });

  testWidgets('a locked episode offers sign-in while signed out', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
    await pumpApp(
      tester,
      initialLocation: AppRoutes.episodeViewerPath(seriesId, episodeId),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('episode-locked')));

    await tester.tap(find.text('Sign in'));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));

    expect(find.byKey(const ValueKey('sign-in-email')), findsOneWidget);
  });

  testWidgets('the reader reloads the body once the reader signs in', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
    await pumpApp(
      tester,
      initialLocation: AppRoutes.episodeViewerPath(seriesId, episodeId),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('episode-locked')));

    await tester.tap(find.text('Sign in'));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));

    // What the entitled reader gets back, so the reload is what decides
    // whether the body appears rather than the frame the viewer was built on.
    catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
    await submitCredentials(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(find.byKey(const ValueKey('episode-locked')), findsNothing);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('an expired stored session says so and offers a way back', (
    tester,
  ) async {
    repository.refreshFailure = const AuthFailure(
      AuthFailureKind.sessionExpired,
    );
    auth = fakeAuthController(
      storedSession: fakeSession,
      repository: repository,
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.text('Your session is no longer valid. Please sign in again.'),
    );
    expect(auth.isSignedIn, isFalse);

    // The bar slides in from below the viewport, so its action is out of a
    // tap's reach at first.
    await tapReachable(
      tester,
      find.widgetWithText(AutospacedSnackBarAction, 'Sign in'),
    );
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('sign-in-submit')),
    );
  });
}
