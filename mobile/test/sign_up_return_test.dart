import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_follow_repository.dart';
import 'support/fake_links.dart';
import 'support/pump_until.dart';

void main() {
  final series = fixtureSeries.first;
  final seriesPath = AppRoutes.seriesDetailPath(series.id);
  final followSignIn = find.byKey(
    ValueKey('follow-sign-in-${fixtureInternalId(series.id)}'),
  );
  final follow = find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}'));

  late FakeAuthRepository repository;
  late AuthController auth;
  late FakeIncomingLinks links;
  late GoRouter router;

  setUp(() {
    repository = FakeAuthRepository()..verificationTokens = {'good-token'};
    auth = fakeAuthController(repository: repository);
    links = FakeIncomingLinks();
  });

  tearDown(() => links.close());

  Future<void> pumpApp(
    WidgetTester tester, {
    required String initialLocation,
  }) async {
    // Tall enough for every form and the series screen to lay out whole.
    tester.view.physicalSize = const Size(1000, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: initialLocation);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: FakeCatalogRepository(
          series: fixtureSeries,
          details: fixtureDetails(),
          episodes: fixtureEpisodes(),
        ),
        auth: auth,
        follows: FakeFollowRepository(),
        site: const PublicSite(host: 'localhost'),
        incomingLinks: links,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// Taps [target] and waits for the screen [lands] is on.
  Future<void> tapThrough(
    WidgetTester tester,
    Finder target,
    Finder lands,
  ) async {
    await pumpUntilRouteSettled(tester, target);
    await tester.tap(target);
    await pumpUntilRouteSettled(tester, lands);
  }

  Finder byKey(String key) => find.byKey(ValueKey(key));

  Future<void> signUp(WidgetTester tester) async {
    await tester.enterText(byKey('sign-up-name'), 'New Reader');
    await tester.enterText(byKey('sign-up-email'), 'new@example.com');
    await tester.enterText(byKey('sign-up-password'), 'newpassword');
    await tester.enterText(byKey('sign-up-password-confirm'), 'newpassword');
    await pumpUntilNoPendingFrameCallbacks(tester);
    await tapThrough(tester, byKey('sign-up-submit'), byKey('sign-up-pending'));
  }

  Future<void> signIn(WidgetTester tester, Finder lands) async {
    await tester.enterText(byKey('sign-in-email'), 'new@example.com');
    await tester.enterText(byKey('sign-in-password'), 'newpassword');
    await pumpUntilNoPendingFrameCallbacks(tester);
    await tapThrough(tester, byKey('sign-in-submit'), lands);
    expect(auth.isSignedIn, isTrue);
  }

  /// Opens the mailed link and goes on to the sign-in form it offers.
  Future<void> confirmAddress(WidgetTester tester) async {
    links.deliver(Uri.parse('https://localhost/verify?token=good-token'));
    await pumpUntilRouteSettled(tester, byKey('verify-email-verified'));
    await tapThrough(
      tester,
      byKey('verify-email-sign-in'),
      byKey('sign-in-submit'),
    );
  }

  Future<void> openSignUpFromSeries(WidgetTester tester) async {
    await tapThrough(tester, followSignIn, byKey('sign-in-submit'));
    await tapThrough(
      tester,
      byKey('sign-in-to-sign-up'),
      byKey('sign-up-submit'),
    );
  }

  testWidgets('a reader who signed up from a series is back on it once they '
      'confirm the address and sign in', (tester) async {
    await pumpApp(tester, initialLocation: seriesPath);
    await openSignUpFromSeries(tester);
    await signUp(tester);
    await confirmAddress(tester);

    await signIn(tester, follow);

    expect(router.state.uri.path, AppTab.account.locate(seriesPath));
  });

  testWidgets('a series opened on another tab is the one returned to', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppTab.search.locate(seriesPath));
    await openSignUpFromSeries(tester);
    await signUp(tester);
    await confirmAddress(tester);

    await signIn(tester, follow);

    expect(router.state.uri.path, AppTab.account.locate(seriesPath));
  });

  testWidgets('signing in from the pending state goes back to the series that '
      'is already open, with no form left under it', (tester) async {
    await pumpApp(tester, initialLocation: seriesPath);
    await openSignUpFromSeries(tester);
    await signUp(tester);
    await tapThrough(
      tester,
      byKey('sign-up-pending-sign-in'),
      byKey('sign-in-submit'),
    );

    await signIn(tester, follow);

    expect(router.state.uri.path, seriesPath);
    await tester.pageBack();
    await pumpUntilRouteSettled(tester, byKey('series-tile-${series.id}'));
    expect(router.state.uri.path, AppRoutes.catalog);
  });

  testWidgets('the return_to of the sign-in form goes through the sign-up form '
      'and back', (tester) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.signInPath(returnTo: seriesPath),
    );
    await tapThrough(
      tester,
      byKey('sign-in-to-sign-up'),
      byKey('sign-up-submit'),
    );
    expect(
      router.state.uri,
      Uri.parse(AppRoutes.signUpPath(returnTo: seriesPath)),
    );

    await tapThrough(
      tester,
      byKey('sign-up-to-sign-in'),
      byKey('sign-in-submit'),
    );
    expect(
      router.state.uri,
      Uri.parse(AppRoutes.signInPath(returnTo: seriesPath)),
    );

    await signIn(tester, follow);
    expect(router.state.uri.path, seriesPath);
  });

  testWidgets('a return_to naming another origin is dropped', (tester) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.signUpPath(returnTo: '//evil.example'),
    );
    await tapThrough(
      tester,
      byKey('sign-up-to-sign-in'),
      byKey('sign-in-submit'),
    );

    expect(router.state.uri, Uri.parse(AppRoutes.signIn));
  });

  testWidgets('a sign-up started from no screen leaves the sign-in after its '
      'link with nowhere to return', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.signUp);
    await signUp(tester);
    await confirmAddress(tester);

    expect(
      router.state.uri,
      Uri.parse(AppTab.account.locate(AppRoutes.signIn)),
    );
  });

  testWidgets('a link confirmed after the app was restarted leaves the sign-in '
      'with nowhere to return', (tester) async {
    await pumpApp(tester, initialLocation: seriesPath);
    await openSignUpFromSeries(tester);
    await signUp(tester);

    await tester.pumpWidget(const SizedBox.shrink());
    auth = fakeAuthController(repository: repository);
    await pumpApp(tester, initialLocation: AppRoutes.catalog);
    await confirmAddress(tester);

    expect(
      router.state.uri,
      Uri.parse(AppTab.account.locate(AppRoutes.signIn)),
    );
  });

  test('a sign-in lets go of where the last sign-up started', () async {
    await auth.signUp(
      name: 'New Reader',
      email: 'new@example.com',
      password: 'newpassword',
      returnTo: seriesPath,
    );
    expect(auth.signUpReturnTo, seriesPath);

    await auth.signIn(email: 'new@example.com', password: 'newpassword');

    expect(auth.signUpReturnTo, isNull);
  });
}
