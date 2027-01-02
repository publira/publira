import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/wait_free/wait_free_failure.dart';
import 'package:publira/wait_free/wait_free_offer.dart';
import 'package:publira/wait_free/wait_free_repository.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_purchase.dart';
import 'support/fake_wait_free.dart';
import 'support/pump_until.dart';

void main() {
  final series = fixtureSeries.first;

  /// The fixture series' last episode, the one that costs something.
  final paidEpisodeId = '${series.id}-ep-${series.episodeCount}';
  final paidInternalId = fixtureInternalId(paidEpisodeId);
  final viewerPath = AppRoutes.episodeViewerPath(series.id, paidEpisodeId);

  final locked = find.byKey(const ValueKey('episode-locked'));
  final pages = find.byKey(const ValueKey('episode-page-view'));
  final use = find.byKey(const ValueKey('episode-wait-free-use'));
  final buy = find.byKey(ValueKey('episode-buy-$paidEpisodeId'));
  final ready = find.text('Your free ticket opens this episode');
  final recharging = find.byKey(const ValueKey('wait-free-recharging'));
  final guest = find.byKey(const ValueKey('wait-free-guest'));

  /// The snack bar on screen, when it says [text].
  Finder snackBarSaying(String text) =>
      find.descendant(of: find.byType(SnackBar), matching: find.text(text));

  late FakeCatalogRepository catalog;
  late FakeWaitFreeRepository waitFree;
  late FakePurchaseRepository purchases;
  late FakeIncomingLinks incoming;

  /// The session of the app [pumpApp] built.
  late AuthController auth;

  /// The fixture series offering wait-for-free, with [excluded] kept off it.
  void offerWaitFree({Set<String> excluded = const {}}) {
    final detail = fixtureDetail(series);
    catalog.details[series.id] = SeriesDetail(
      series: detail.series,
      episodes: detail.episodes,
      waitFree: WaitFreeRule(
        rechargeHours: 23,
        accessHours: 72,
        excludedEpisodeIds: excluded,
      ),
    );
  }

  setUp(() {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(access: EpisodeAccess.locked),
    );
    waitFree = FakeWaitFreeRepository();
    purchases = FakePurchaseRepository();
    // The API answers the episode as the reader's once a ticket opened it.
    waitFree.onUsed = (_) {
      catalog.episodes[episodeKey(series.id, paidEpisodeId)] = fixtureEpisodes(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.accessTicket,
      )[episodeKey(series.id, paidEpisodeId)]!;
    };
    incoming = FakeIncomingLinks();
    addTearDown(incoming.close);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    AuthSession? session,
    String? location,
  }) async {
    tester.view
      ..physicalSize = const Size(400, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    auth = fakeAuthController(session: session);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: location ?? viewerPath),
        catalog: catalog,
        auth: auth,
        purchases: purchases,
        checkoutLauncher: FakeCheckoutLauncher(),
        waitFree: waitFree,
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  group('a locked episode of a series offering wait-for-free', () {
    testWidgets('opens with the reader\'s ready ticket', (tester) async {
      offerWaitFree();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, use);

      // The ticket heads the gate in place of why the episode is closed,
      // which a reader holding the ticket would take as a refusal.
      expect(ready, findsOneWidget);
      expect(
        find.textContaining('Your free ticket for this series is ready.'),
        findsOneWidget,
      );
      expect(find.text('This episode is paid'), findsNothing);
      expect(
        find.textContaining('can be read once it is purchased'),
        findsNothing,
      );
      expect(waitFree.stateReads, [series.internalId]);
      // The ticket opens it for nothing, so it is offered before the price.
      expect(tester.getTopLeft(use).dx, lessThan(tester.getTopLeft(buy).dx));

      await tester.tap(use);
      await pumpUntilFound(tester, pages);

      expect(waitFree.used, [paidInternalId]);
      expect(locked, findsNothing);
    });

    testWidgets('opens the episode when the reader turns back into the '
        'preview while the ticket is being spent', (tester) async {
      offerWaitFree();
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.locked,
        previewPageCount: 3,
      );
      waitFree.useGate = Completer<void>();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, pages);
      for (var turn = 0; turn < 3; turn++) {
        await tester.tap(find.byKey(const ValueKey('episode-next-page')));
        await pumpUntilNoPendingFrameCallbacks(tester);
      }
      await pumpUntilFound(tester, use);

      await tester.tap(use);
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('episode-previous-page')));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(find.text('3 / 3'), findsOneWidget);

      waitFree.useGate!.complete();
      await pumpUntilFound(tester, find.text('1 / 3'));

      expect(waitFree.used, [paidInternalId]);
      expect(locked, findsNothing);
    });

    testWidgets('counts down to the reader\'s next ticket', (tester) async {
      offerWaitFree();
      waitFree.state = WaitFreeTicketState(
        nextAvailableAt: clock.now().add(
          const Duration(hours: 5, minutes: 3, seconds: 30),
        ),
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, recharging);

      expect(
        find.textContaining('Your next free ticket is ready in 5:03:'),
        findsOneWidget,
      );
      // No ticket opens it yet, so the gate still says why it is closed.
      expect(ready, findsNothing);
      expect(find.text('This episode is paid'), findsOneWidget);
      expect(use, findsNothing);
      expect(buy, findsOneWidget);
    });

    testWidgets('says a ticket cannot open one of the latest episodes', (
      tester,
    ) async {
      offerWaitFree(excluded: {paidInternalId});
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('wait-free-excluded')),
      );

      expect(use, findsNothing);
      // Nothing about this reader could change that, so nothing is asked.
      expect(waitFree.stateReads, isEmpty);
    });

    testWidgets('asks a guest to sign in for a ticket', (tester) async {
      offerWaitFree();
      await pumpApp(tester);
      await pumpUntilFound(tester, guest);

      expect(use, findsNothing);
      expect(waitFree.stateReads, isEmpty);
    });

    testWidgets('says so when the reader\'s ticket cannot be checked', (
      tester,
    ) async {
      offerWaitFree();
      waitFree.stateFailure = const WaitFreeFailure(
        WaitFreeFailureKind.network,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('wait-free-unavailable')),
      );

      expect(use, findsNothing);
      expect(buy, findsOneWidget);
    });

    for (final kind in [
      WaitFreeFailureKind.notOffered,
      WaitFreeFailureKind.gone,
    ]) {
      testWidgets('says nothing of tickets when the reader\'s is answered '
          '${kind.name}', (tester) async {
        offerWaitFree();
        waitFree.stateFailure = WaitFreeFailure(kind);
        await pumpApp(tester, session: fakeSession);
        await pumpUntilFound(tester, buy);

        expect(waitFree.stateReads, [series.internalId]);
        expect(find.byType(WaitFreeNotice), findsNothing);
        expect(use, findsNothing);
        expect(find.text('This episode is paid'), findsOneWidget);
      });
    }

    testWidgets('asks the reader to sign in when their session turns out to '
        'have ended as their ticket is read', (tester) async {
      offerWaitFree();
      // The API client reports the refused token before the read fails.
      waitFree
        ..onStateRead = (() => auth.reportRefusedToken(fakeSession.accessToken))
        ..stateFailure = const WaitFreeFailure(
          WaitFreeFailureKind.sessionExpired,
        );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, guest);

      expect(waitFree.stateReads, hasLength(1));
      expect(find.byKey(const ValueKey('wait-free-unavailable')), findsNothing);
      expect(
        snackBarSaying(
          'Your session is no longer valid. Please sign in again.',
        ),
        findsOneWidget,
      );
      expect(snackBarSaying('Sign in'), findsOneWidget);
    });

    testWidgets('reads the reader\'s standing again after a refusal', (
      tester,
    ) async {
      offerWaitFree();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, use);

      // The ticket was spent somewhere else since the gate was drawn.
      waitFree
        ..useFailure = const WaitFreeFailure(WaitFreeFailureKind.notRecharged)
        ..state = WaitFreeTicketState(
          nextAvailableAt: clock.now().add(const Duration(hours: 22)),
        );
      await tester.tap(use);
      await pumpUntilFound(tester, recharging);

      expect(waitFree.stateReads, hasLength(2));
      expect(use, findsNothing);
    });

    for (final kind in [
      WaitFreeFailureKind.excluded,
      WaitFreeFailureKind.notOffered,
      WaitFreeFailureKind.gone,
    ]) {
      testWidgets('reads the gate again when the ticket is refused as '
          '${kind.name}', (tester) async {
        offerWaitFree();
        await pumpApp(tester, session: fakeSession);
        await pumpUntilFound(tester, use);

        waitFree.useFailure = WaitFreeFailure(kind);
        await tester.tap(use);
        await pumpUntilTrue(tester, () => waitFree.stateReads.length == 2);

        expect(find.byType(SnackBar), findsNothing);
      });
    }

    for (final (kind, access) in [
      (WaitFreeFailureKind.alreadyOpen, EpisodeAccess.entitled),
      (WaitFreeFailureKind.episodeFree, EpisodeAccess.free),
    ]) {
      testWidgets('opens the episode when the ticket is refused as '
          '${kind.name}', (tester) async {
        offerWaitFree();
        await pumpApp(tester, session: fakeSession);
        await pumpUntilFound(tester, use);

        // The episode opened by other means since the gate was drawn.
        waitFree.useFailure = WaitFreeFailure(kind);
        catalog.episodes = fixtureEpisodes(access: access);
        await tester.tap(use);
        await pumpUntilFound(tester, pages);

        expect(waitFree.used, isEmpty);
        expect(locked, findsNothing);
        expect(find.byType(SnackBar), findsNothing);
      });
    }

    testWidgets('leaves a session that ended as the ticket was used to the '
        'app, which asks the reader to sign in', (tester) async {
      offerWaitFree();
      waitFree
        ..useGate = Completer<void>()
        ..useFailure = const WaitFreeFailure(
          WaitFreeFailureKind.sessionExpired,
        );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, use);

      await tester.tap(use);
      await tester.pump();
      // The API client reports the refused token before the call fails.
      auth.reportRefusedToken(fakeSession.accessToken);
      waitFree.useGate!.complete();
      await pumpUntilFound(tester, guest);

      expect(
        snackBarSaying(
          'Your session is no longer valid. Please sign in again.',
        ),
        findsOneWidget,
      );
      expect(snackBarSaying('Sign in'), findsOneWidget);
      expect(use, findsNothing);
    });

    testWidgets('says the server could not be reached when using a ticket '
        'loses the connection', (tester) async {
      offerWaitFree();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, use);

      waitFree.useFailure = const WaitFreeFailure(WaitFreeFailureKind.network);
      await tester.tap(use);
      await pumpUntilFound(
        tester,
        snackBarSaying(
          'Could not connect to the server. Please try again later.',
        ),
      );

      expect(use, findsOneWidget);
      expect(locked, findsOneWidget);
    });

    testWidgets('says so when a ticket could not be used', (tester) async {
      offerWaitFree();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, use);

      waitFree.useFailure = const WaitFreeFailure(
        WaitFreeFailureKind.rateLimited,
      );
      await tester.tap(use);
      await pumpUntilFound(
        tester,
        find.text('Your free ticket could not be used. Try again in a moment.'),
      );

      expect(use, findsOneWidget);
      expect(locked, findsOneWidget);
    });
  });

  testWidgets('the series screen offers no purchase of an episode a ticket '
      'opened', (tester) async {
    offerWaitFree();
    purchases.access = {paidEpisodeId: EpisodeAccess.locked};
    final previous = waitFree.onUsed!;
    waitFree.onUsed = (id) {
      previous(id);
      purchases.access = {paidEpisodeId: EpisodeAccess.entitled};
    };
    await pumpApp(
      tester,
      session: fakeSession,
      location: AppRoutes.seriesDetailPath(series.id),
    );
    await pumpUntilFound(tester, buy);

    final title = find.text('${series.title} #${series.episodeCount}');
    await tester.ensureVisible(title);
    await tester.pump();
    await tester.tap(title);
    await pumpUntilRouteSettled(tester, use);
    await tester.tap(use);
    await pumpUntilRouteSettled(tester, pages);
    await tester.pageBack();
    await pumpUntilRouteSettled(
      tester,
      find.byKey(ValueKey('episode-tile-$paidEpisodeId')),
    );
    await pumpUntilGone(tester, buy);
  });

  testWidgets('a read of the series screen\'s access that answers late is '
      'not shown', (tester) async {
    offerWaitFree();
    // The read the screen opens with is still out when the reader comes back
    // from opening the episode with a ticket.
    final opening = Completer<void>();
    purchases
      ..access = {paidEpisodeId: EpisodeAccess.locked}
      ..accessGate = opening;
    final previous = waitFree.onUsed!;
    waitFree.onUsed = (id) {
      previous(id);
      purchases
        ..access = {paidEpisodeId: EpisodeAccess.entitled}
        ..accessGate = null;
    };
    await pumpApp(
      tester,
      session: fakeSession,
      location: AppRoutes.seriesDetailPath(series.id),
    );
    final title = find.text('${series.title} #${series.episodeCount}');
    await pumpUntilFound(tester, title);
    await tester.ensureVisible(title);
    await tester.pump();
    await tester.tap(title);
    await pumpUntilRouteSettled(tester, use);
    await tester.tap(use);
    await pumpUntilRouteSettled(tester, pages);
    await tester.pageBack();
    await pumpUntilRouteSettled(tester, title);
    await tester.pump(const Duration(milliseconds: 100));

    opening.complete();
    await tester.pump(const Duration(milliseconds: 100));

    expect(buy, findsNothing);
  });

  group('the screen of a series offering wait-for-free', () {
    final rule = find.text(
      'Free if you wait: a free ticket opens one paid episode for 72 hours, '
      'and your next ticket is ready 23 hours after you use one.',
    );
    final note = find.byKey(const ValueKey('series-wait-free-excluded-note'));
    final ticketReady = find.text('Your free ticket for this series is ready.');
    final ticketNext = find.byKey(const ValueKey('series-wait-free-next'));
    final ticketFailed = find.text(
      'Your free ticket for this series could not be checked.',
    );
    final paidRow = find.byKey(ValueKey('episode-tile-$paidEpisodeId'));

    Future<void> pumpSeries(WidgetTester tester, {AuthSession? session}) =>
        pumpApp(
          tester,
          session: session,
          location: AppRoutes.seriesDetailPath(series.id),
        );

    testWidgets('tells a guest the rule and nothing of a ticket', (
      tester,
    ) async {
      offerWaitFree();
      await pumpSeries(tester);
      await pumpUntilFound(tester, rule);
      await tester.pump(const Duration(milliseconds: 100));

      expect(
        tester.getTopLeft(rule).dy,
        lessThan(tester.getTopLeft(paidRow).dy),
      );
      expect(ticketReady, findsNothing);
      expect(ticketNext, findsNothing);
      expect(note, findsNothing);
      expect(find.text('No free ticket'), findsNothing);
      expect(waitFree.stateReads, isEmpty);
    });

    testWidgets('marks the episodes the rule keeps a ticket off', (
      tester,
    ) async {
      offerWaitFree(excluded: {paidInternalId});
      await pumpSeries(tester);
      await pumpUntilFound(tester, note);

      expect(
        find.descendant(of: paidRow, matching: find.text('No free ticket')),
        findsOneWidget,
      );
      expect(find.text('No free ticket'), findsOneWidget);
    });

    testWidgets('says nothing of marks when no listed episode is excluded', (
      tester,
    ) async {
      offerWaitFree(excluded: {'an-episode-the-app-does-not-list'});
      await pumpSeries(tester);
      await pumpUntilFound(tester, rule);

      expect(note, findsNothing);
    });

    testWidgets('tells a signed-in reader their ticket is ready', (
      tester,
    ) async {
      offerWaitFree();
      await pumpSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, ticketReady);

      expect(rule, findsOneWidget);
      expect(waitFree.stateReads, [series.internalId]);
    });

    testWidgets('says when the next ticket is ready, and that it is once the '
        'time has come', (tester) async {
      offerWaitFree();
      final next = clock.now().add(const Duration(hours: 30));
      waitFree.state = WaitFreeTicketState(nextAvailableAt: next);
      await pumpSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, ticketNext);

      final messages = AppMessages.of(tester.element(ticketNext));
      expect(
        find.text(
          'Your next free ticket is ready on '
          '${messages.formatDateTimeWithWeekday(next)}.',
        ),
        findsOneWidget,
      );
      expect(ticketReady, findsNothing);

      await tester.pump(const Duration(hours: 24));
      await tester.pump(const Duration(hours: 6));
      await tester.pump();

      expect(ticketNext, findsNothing);
      expect(ticketReady, findsOneWidget);
    });

    testWidgets('says when the next ticket is ready after one is used on an '
        'episode', (tester) async {
      offerWaitFree();
      await pumpSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, ticketReady);

      final title = find.text('${series.title} #${series.episodeCount}');
      await tester.ensureVisible(title);
      await tester.pump();
      await tester.tap(title);
      await pumpUntilRouteSettled(tester, use);
      await tester.tap(use);
      await pumpUntilRouteSettled(tester, pages);
      await tester.pageBack();
      await pumpUntilRouteSettled(tester, ticketNext);

      expect(ticketReady, findsNothing);
    });

    testWidgets('says when the next ticket is ready after one is used on an '
        'episode a link opened', (tester) async {
      offerWaitFree();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, use);
      await tester.tap(use);
      await pumpUntilRouteSettled(tester, pages);
      await tester.pageBack();
      await pumpUntilRouteSettled(tester, ticketNext);

      expect(ticketReady, findsNothing);
    });

    testWidgets('says when the next ticket is ready after one is used on '
        'another tab', (tester) async {
      offerWaitFree();
      await pumpSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, ticketReady);

      await tester.tap(find.byKey(const ValueKey('tab-search')));
      await pumpUntilGone(tester, ticketReady);
      await waitFree.useTicket(paidInternalId);
      await tester.tap(find.byKey(const ValueKey('tab-home')));
      await pumpUntilFound(tester, ticketNext);

      expect(ticketReady, findsNothing);
      expect(waitFree.stateReads, hasLength(2));
    });

    testWidgets('keeps the rule when the ticket cannot be checked', (
      tester,
    ) async {
      offerWaitFree();
      waitFree.stateFailure = const WaitFreeFailure(
        WaitFreeFailureKind.network,
      );
      await pumpSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, ticketFailed);

      expect(rule, findsOneWidget);
      expect(ticketReady, findsNothing);
      expect(ticketNext, findsNothing);
    });

    testWidgets('forgets the ticket of a reader who signs out', (tester) async {
      offerWaitFree();
      await pumpSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, ticketReady);

      await auth.signOut();
      await pumpUntilGone(tester, ticketReady);
      await pumpUntilFound(tester, rule);

      expect(ticketReady, findsNothing);
    });
  });

  testWidgets('a series without wait-for-free says nothing of tickets', (
    tester,
  ) async {
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, buy);

    expect(use, findsNothing);
    expect(ready, findsNothing);
    expect(waitFree.stateReads, isEmpty);
  });

  testWidgets('the screen of a series without wait-for-free states no rule', (
    tester,
  ) async {
    await pumpApp(
      tester,
      session: fakeSession,
      location: AppRoutes.seriesDetailPath(series.id),
    );
    await pumpUntilFound(tester, find.text(series.title));
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byKey(const ValueKey('series-wait-free-rule')), findsNothing);
    expect(waitFree.stateReads, isEmpty);
  });

  testWidgets('the countdown reads the clock and hands over once ready', (
    tester,
  ) async {
    var recharged = 0;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppMessages.supportedLocales,
        home: Scaffold(
          body: WaitFreeNotice(
            offer: WaitFreeRecharging(
              nextAvailableAt: clock.now().add(const Duration(seconds: 2)),
            ),
            onRecharged: () => recharged++,
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.textContaining('0:00:02'), findsOneWidget);

    await tester.pump(const Duration(seconds: 1));
    expect(find.textContaining('0:00:01'), findsOneWidget);
    expect(recharged, 0);

    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 3));
    expect(recharged, 1);
  });

  test('a countdown is written as a clock whose hours run past a day', () {
    expect(formatCountdown(Duration.zero), '0:00:00');
    expect(
      formatCountdown(const Duration(hours: 5, minutes: 3, seconds: 7)),
      '5:03:07',
    );
    expect(formatCountdown(const Duration(hours: 30)), '30:00:00');
    expect(formatCountdown(const Duration(seconds: -4)), '0:00:00');
  });
}
