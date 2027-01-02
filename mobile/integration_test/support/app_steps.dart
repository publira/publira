import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_session.dart';

import '../../test/support/catalog_steps.dart';
import '../../test/support/connect_fixture_server.dart';
import '../../test/support/pump_until.dart';
import '../../test/support/tap.dart';
import 'two_step.dart';
import 'type_text.dart';

/// The seed member's session, as a launch that restores one from the keychain
/// hands it over.
AuthSession memberSession() => AuthSession(
  accessToken: ConnectFixtureServer.memberAccessToken,
  userPublicId: ConnectFixtureServer.memberPublicId,
  userName: ConnectFixtureServer.memberName,
  expiresAt: DateTime.now().toUtc().add(const Duration(hours: 24)),
);

/// The account tab as only a signed-in reader sees it.
///
/// A guest gets the same tab with an outlined icon, so its key alone only
/// proves the bar is on screen.
Finder signedInAccountEntry() => find.descendant(
  of: find.byKey(const ValueKey('tab-account')),
  matching: find.byIcon(Icons.person),
);

/// The signed-in account screen's list, whose rows a finder matches only while
/// they are on screen.
Finder accountList() => find.descendant(
  of: find.byKey(const ValueKey('account-list')),
  matching: find.byType(Scrollable),
);

/// Signs [email] in from the account screen on screen, signed out, and waits
/// for the screen to show the account: with the password alone where
/// [code] is `null`, and otherwise with the password and then [code] at the
/// code step, a recovery code where [recovery] says so.
Future<void> signInFromAccount(
  WidgetTester tester, {
  required String email,
  String? code,
  bool recovery = false,
}) async {
  await tapReachable(tester, find.byKey(const ValueKey('account-sign-in')));
  await pumpUntilRouteSettled(
    tester,
    find.byKey(const ValueKey('sign-in-submit')),
  );
  if (code == null) {
    await typeText(tester, find.byKey(const ValueKey('sign-in-email')), email);
    await typeText(
      tester,
      find.byKey(const ValueKey('sign-in-password')),
      ConnectFixtureServer.memberPassword,
    );
    await tapReachable(tester, find.byKey(const ValueKey('sign-in-submit')));
  } else {
    await signInToCodeStep(
      tester,
      email: email,
      password: ConnectFixtureServer.memberPassword,
    );
    await enterTwoStepCode(tester, code, recovery: recovery);
  }
  await pumpUntilRouteSettled(
    tester,
    find.byKey(const ValueKey('account-name')),
    timeout: const Duration(seconds: 20),
  );
}

/// The sign-in form's error as it reads for a wrong email address or
/// password.
///
/// The form draws `sign-in-error` for every refusal and only words it by its
/// reason, so the key alone would also match a rate limit or a lost
/// connection.
Finder invalidCredentialsError() => find.descendant(
  of: find.byKey(const ValueKey('sign-in-error')),
  matching: find.text(
    'That email address or password is incorrect. Check them and try again.',
  ),
);

/// Signs out from the account screen on screen.
Future<void> signOutFromAccount(WidgetTester tester) async {
  await tapVisible(
    tester,
    find.byKey(const ValueKey('account-sign-out')),
    scrollable: accountList(),
  );
  await pumpUntilFound(tester, find.byKey(const ValueKey('account-sign-in')));
}

/// The reader [email], signed in on the account screen with a password
/// alone, turns multi-factor authentication on from it, signs out, and signs in
/// with the password and the authenticator's code, and then with a recovery
/// code. [codeFor] answers the authenticator's code for the setup key and the
/// number of codes asked for before, 0 at the setup.
Future<void> turnOnTwoStepAndSignInWithIt(
  WidgetTester tester, {
  required String email,
  required String Function(String secret, int use) codeFor,
}) async {
  await tapVisible(
    tester,
    find.byKey(const ValueKey('account-multi-factor-authentication')),
    scrollable: accountList(),
  );
  final (:secret, :recoveryCodes) = await turnOnTwoStep(
    tester,
    codeFor: (secret) => codeFor(secret, 0),
  );
  // The list keeps its scroll offset, but the rows above the one the screen
  // was opened from can still have been loading when it was tapped, and they
  // settle to another height while the two-step screen covers them. That row
  // can therefore come back outside the viewport, where a finder does not see
  // it, so this waits for the list itself, and signing out scrolls to its row.
  await tapBack(tester);
  await pumpUntilRouteSettled(tester, accountList());

  await signOutFromAccount(tester);
  await signInFromAccount(tester, email: email, code: codeFor(secret, 1));

  await signOutFromAccount(tester);
  await signInFromAccount(
    tester,
    email: email,
    code: recoveryCodes.first,
    recovery: true,
  );
}

/// Waits for the reader to come to rest on top and draw the pages it built.
///
/// [pumpUntilFound] on the page view returns on the first frame the reader
/// exists, which is while it still slides in and its pages are still being
/// fetched.
Future<void> pumpUntilPagesDrawn(
  WidgetTester tester, {
  // Longer than the waits that only cover a request: a page is fetched,
  // decrypted, and then decoded, and an emulator decodes in software.
  Duration timeout = const Duration(seconds: 30),
}) async {
  await pumpUntilRouteSettled(
    tester,
    find.byKey(const ValueKey('episode-page-view')),
    timeout: timeout,
  );
  await pumpUntilTrue(
    tester,
    () {
      final pages = tester.widgetList<RawImage>(
        find.descendant(
          of: find.byKey(const ValueKey('episode-page-view')),
          matching: find.byType(RawImage),
        ),
      );
      return pages.isNotEmpty && pages.every((page) => page.image != null);
    },
    description: 'the reader to draw the pages it built',
    timeout: timeout,
  );
}

/// Turns an open episode of [pageCount] pages from its first page to the
/// screen after its last one, a page at a time: a turn started before the one
/// before it has settled is dropped.
Future<void> turnPastLastPage(
  WidgetTester tester, {
  required int pageCount,
}) async {
  final next = find.byKey(const ValueKey('episode-next-page'));
  for (var page = 2; page <= pageCount; page++) {
    await tapReachable(tester, next);
    await pumpUntilFound(tester, find.text('$page / $pageCount'));
    await pumpUntilNoPendingFrameCallbacks(tester);
  }
  await tapReachable(tester, next);
}

/// Scrolls the series screen until [finder] is on it.
///
/// The screen carries the follow controls and a row per author above its
/// episodes, so an episode sits below the fold on a phone, and a lazy list
/// neither builds nor hit-tests what no viewport has reached. Reaching a row
/// therefore includes scrolling to it; one already on screen stays where it
/// is. The list is named so the drag cannot land on the catalog behind it.
Future<void> scrollSeriesTo(WidgetTester tester, Finder finder) async {
  await tester.scrollUntilVisible(
    finder,
    200,
    scrollable: find.descendant(
      of: find.byKey(const ValueKey('series-detail-body')),
      // The screen's own list, rather than the related row that scrolls
      // across its foot.
      matching: find.byWidgetPredicate(
        (widget) =>
            widget is Scrollable && widget.axisDirection == AxisDirection.down,
      ),
    ),
  );
}

/// Pumps until [finder] matches on the catalog and its route has come to rest,
/// scrolling the catalog down half a screen at a time while it does not.
///
/// The shelves above the whole catalog fill a phone's screen, and a lazy list
/// builds nothing the viewport has not neared, so a reader scrolls to the
/// first row of it and so does a test. Only what lies below is reached.
Future<void> pumpUntilCatalogShows(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  await pumpUntilTrue(
    tester,
    () {
      if (finder.evaluate().isNotEmpty) {
        return true;
      }
      if (catalogList().evaluate().isNotEmpty) {
        final position = tester.state<ScrollableState>(catalogList()).position;
        position.jumpTo(
          (position.pixels + position.viewportDimension / 2).clamp(
            position.minScrollExtent,
            position.maxScrollExtent,
          ),
        );
      }
      return false;
    },
    description: '$finder on the catalog',
    timeout: timeout,
  );
  await pumpUntilRouteSettled(tester, finder, timeout: timeout);
}
