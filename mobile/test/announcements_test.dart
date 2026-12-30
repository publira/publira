import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/announcement_board.dart';
import 'package:publira/announcements/announcement_failure.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/announcement.dart';
import 'package:publira/pages/published_page.dart';
import 'package:publira/router.dart';

import 'support/fake_announcement_repository.dart';
import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_page_repository.dart';
import 'support/pump_until.dart';
import 'support/rate_limit.dart';
import 'support/session_refusal.dart';
import 'support/tap.dart';

void main() {
  final seriesId = fixtureSeries.first.id;

  Announcement announcement(
    String id, {
    bool isRead = false,
    String linkUrl = '',
    DateTime? pinnedUntil,
  }) {
    return Announcement(
      id: id,
      title: 'Notice $id',
      body: 'Body of $id',
      linkUrl: linkUrl,
      isRead: isRead,
      createdAt: DateTime.utc(2026, 9, 20, 9),
      pinnedUntil: pinnedUntil,
    );
  }

  late GoRouter router;
  late FakeAnnouncementRepository repository;
  late MemoryDismissedAnnouncementStore dismissed;
  late FakeExternalBrowser browser;
  late FakePageRepository pages;

  setUp(() {
    repository = FakeAnnouncementRepository(
      announcements: [
        announcement('a-1', linkUrl: '/series/$seriesId'),
        announcement('a-2', linkUrl: 'https://elsewhere.example/news'),
        announcement('a-3', isRead: true),
      ],
      pinnedId: 'a-1',
    );
    dismissed = MemoryDismissedAnnouncementStore();
    browser = FakeExternalBrowser();
    pages = FakePageRepository(
      pages: const [
        PublishedPage(
          slug: '/privacy',
          title: 'Privacy policy',
          contentMarkdown: 'How we keep your data.',
          locale: 'en',
        ),
      ],
    );
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.catalog,
    AuthSession? session = fakeSession,
    AuthController? auth,
    ValueListenable<String?>? tenantDefaultLocale,
    ValueListenable<List<String>?>? tenantSupportedLocales,
  }) async {
    router = createAppRouter(initialLocation: initialLocation);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: FakeCatalogRepository(
          series: fixtureSeries,
          details: fixtureDetails(),
          episodes: fixtureEpisodes(),
        ),
        auth: auth ?? fakeAuthController(session: session),
        announcements: AnnouncementBoard(
          repository: repository,
          dismissed: dismissed,
        ),
        pages: pages,
        site: const PublicSite(host: 'shop.example'),
        browser: browser,
        tenantDefaultLocale: tenantDefaultLocale,
        tenantSupportedLocales: tenantSupportedLocales,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  Future<void> openList(
    WidgetTester tester, {
    AuthSession? session = fakeSession,
  }) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.announcements,
      session: session,
    );
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('announcements-list')),
    );
  }

  Future<void> openDetail(
    WidgetTester tester,
    String id, {
    AuthSession? session = fakeSession,
  }) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.announcementPath(id),
      session: session,
    );
    await pumpUntilRouteSettled(
      tester,
      find.byKey(ValueKey('announcement-$id')),
    );
  }

  Finder banner(String id) => find.byKey(ValueKey('pinned-announcement-$id'));
  Finder unreadDot(String id) =>
      find.byKey(ValueKey('announcement-unread-$id'));

  group('the pinned banner', () {
    testWidgets('shows a visitor the pinned announcement and opens it', (
      tester,
    ) async {
      await pumpApp(tester, session: null);
      await pumpUntilRouteSettled(tester, banner('a-1'));

      expect(find.text('Notice a-1'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('pinned-announcement-open')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcement-a-1')),
      );

      expect(find.text('Body of a-1'), findsOneWidget);
      expect(router.state.uri.path, AppRoutes.announcementPath('a-1'));
      // A visitor has no read state to write.
      expect(repository.marked, isEmpty);
    });

    testWidgets('shows a signed-in reader the same banner', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, banner('a-1'));

      expect(find.text('Body of a-1'), findsOneWidget);
    });

    testWidgets('stays closed once dismissed, and the list keeps the entry', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilRouteSettled(tester, banner('a-1'));

      await tester.tap(
        find.byKey(const ValueKey('pinned-announcement-dismiss')),
      );
      await tester.pump();

      expect(banner('a-1'), findsNothing);
      expect(dismissed.announcementId, 'a-1');
      expect(repository.marked, isEmpty);

      await tester.tap(find.byKey(const ValueKey('catalog-announcements')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcements-list')),
      );
      expect(
        find.byKey(const ValueKey('announcement-row-a-1')),
        findsOneWidget,
      );
      expect(unreadDot('a-1'), findsOneWidget);
    });

    testWidgets('stays closed on the next launch', (tester) async {
      dismissed.announcementId = 'a-1';

      await pumpApp(tester);
      await pumpUntilTrue(tester, () => repository.pinnedReads > 0);
      await tester.pump();

      expect(banner('a-1'), findsNothing);
    });

    testWidgets('comes back for a newly pinned announcement', (tester) async {
      dismissed.announcementId = 'a-1';
      repository.pinnedId = 'a-2';

      await pumpApp(tester);

      await pumpUntilFound(tester, banner('a-2'));
    });

    testWidgets('is not drawn once its window has closed', (tester) async {
      repository.announcements = [
        announcement(
          'a-1',
          pinnedUntil: clock.now().subtract(const Duration(hours: 1)),
        ),
      ];

      await pumpApp(tester);
      await pumpUntilTrue(tester, () => repository.pinnedReads > 0);
      await tester.pump();

      expect(banner('a-1'), findsNothing);
    });

    testWidgets('is drawn until its window closes on screen', (tester) async {
      repository.announcements = [
        announcement(
          'a-1',
          pinnedUntil: clock.now().add(const Duration(hours: 1)),
        ),
      ];

      await pumpApp(tester);
      await pumpUntilFound(tester, banner('a-1'));

      await tester.pump(const Duration(hours: 1));

      expect(banner('a-1'), findsNothing);
    });

    testWidgets('is not drawn when nothing is pinned', (tester) async {
      repository.pinnedId = null;

      await pumpApp(tester);
      await pumpUntilTrue(tester, () => repository.pinnedReads > 0);
      await tester.pump();

      expect(
        find.byKey(const ValueKey('pinned-announcement-open')),
        findsNothing,
      );
    });

    testWidgets('is not drawn when the pinned read fails', (tester) async {
      repository.pinnedFailure = const AnnouncementFailure(
        AnnouncementFailureKind.network,
      );

      await pumpApp(tester);
      await pumpUntilTrue(tester, () => repository.pinnedReads > 0);
      await tester.pump();

      expect(
        find.byKey(const ValueKey('pinned-announcement-open')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('catalog-announcements')),
        findsOneWidget,
      );
    });
  });

  group('the list', () {
    testWidgets('marks what a signed-in reader has not read', (tester) async {
      await openList(tester);

      expect(unreadDot('a-1'), findsOneWidget);
      expect(unreadDot('a-2'), findsOneWidget);
      expect(unreadDot('a-3'), findsNothing);
      expect(find.text('2 unread among those shown'), findsOneWidget);
    });

    testWidgets('marks one read', (tester) async {
      await openList(tester);

      await tester.tap(
        find.byKey(const ValueKey('announcement-mark-read-a-2')),
      );
      await pumpUntilGone(tester, unreadDot('a-2'));

      expect(repository.marked, ['a-2']);
      expect(unreadDot('a-1'), findsOneWidget);
      expect(find.text('1 unread among those shown'), findsOneWidget);
    });

    testWidgets('marks everything read', (tester) async {
      await openList(tester);

      await tester.tap(
        find.byKey(const ValueKey('announcements-mark-all-read')),
      );
      await pumpUntilGone(tester, unreadDot('a-1'));

      expect(repository.markAllCalls, 1);
      expect(unreadDot('a-2'), findsNothing);
      expect(repository.announcements.every((row) => row.isRead), isTrue);
    });

    testWidgets('says so when a mark fails, and keeps the row unread', (
      tester,
    ) async {
      repository.markFailure = const AnnouncementFailure(
        AnnouncementFailureKind.unexpected,
      );
      await openList(tester);

      await tester.tap(
        find.byKey(const ValueKey('announcement-mark-read-a-1')),
      );
      await pumpUntilFound(
        tester,
        find.text('Could not mark it as read. Please try again later.'),
      );

      expect(unreadDot('a-1'), findsOneWidget);
    });

    testWidgets('keeps the rows unread when marking everything read fails', (
      tester,
    ) async {
      repository.markFailure = const AnnouncementFailure(
        AnnouncementFailureKind.unexpected,
      );
      final mark = repository.markGate = Completer<void>();
      await openList(tester);
      final button = find.byKey(const ValueKey('announcements-mark-all-read'));

      await tester.tap(button);
      await tester.pump();
      expect(tester.widget<IconButton>(button).onPressed, isNull);

      mark.complete();
      await pumpUntilFound(
        tester,
        find.text('Could not mark everything as read. Please try again later.'),
      );

      expect(repository.markAllCalls, 1);
      expect(unreadDot('a-1'), findsOneWidget);
      expect(unreadDot('a-2'), findsOneWidget);
      expect(tester.widget<IconButton>(button).onPressed, isNotNull);
    });

    testWidgets('opens a row and marks it read on the way', (tester) async {
      await openList(tester);

      await tapVisible(
        tester,
        find.byKey(const ValueKey('announcement-row-a-1')),
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcement-a-1')),
      );

      expect(repository.marked, contains('a-1'));
      expect(repository.announcements.first.isRead, isTrue);
    });

    testWidgets('a mark landing while the list is read again stays marked', (
      tester,
    ) async {
      await openList(tester);
      final mark = repository.markGate = Completer<void>();
      await tester.tap(
        find.byKey(const ValueKey('announcement-mark-read-a-2')),
      );
      await tester.pump();

      // The page is taken while a-2 is still unread on the API.
      final page = repository.listGate = Completer<void>();
      await tester.fling(
        find.byKey(const ValueKey('announcements-list')),
        const Offset(0, 400),
        1000,
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcements-loading')),
      );
      mark.complete();
      await tester.pump();

      expect(
        find.byKey(const ValueKey('announcements-loading')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('announcements-empty')), findsNothing);

      page.complete();
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcement-row-a-2')),
      );
      expect(unreadDot('a-2'), findsNothing);
      expect(unreadDot('a-1'), findsOneWidget);
    });

    testWidgets('marking everything read covers a page still in flight', (
      tester,
    ) async {
      repository
        ..announcements = [for (var i = 0; i < 25; i++) announcement('p-$i')]
        ..pageSize = 20;
      await openList(tester);

      final page = repository.listGate = Completer<void>();
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('announcement-row-p-19')),
        300,
      );
      await pumpUntilTrue(tester, () => repository.listTokens.length == 2);

      await tester.tap(
        find.byKey(const ValueKey('announcements-mark-all-read')),
      );
      await pumpUntilTrue(tester, () => repository.listTokens.length == 3);
      repository.listGate = null;
      page.complete();
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('announcement-row-p-24')),
        300,
      );

      expect(repository.listTokens, ['', '20', '20']);
      expect(unreadDot('p-24'), findsNothing);
      expect(unreadDot('p-0'), findsNothing);
    });

    testWidgets('shows a visitor the list without read state', (tester) async {
      await openList(tester, session: null);

      expect(
        find.byKey(const ValueKey('announcement-row-a-1')),
        findsOneWidget,
      );
      expect(unreadDot('a-1'), findsNothing);
      expect(
        find.byKey(const ValueKey('announcements-mark-all-read')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('announcements-unread-count')),
        findsNothing,
      );
    });

    testWidgets('reads the page under the last one', (tester) async {
      repository
        ..announcements = [
          for (var i = 0; i < 30; i++) announcement('p-$i', isRead: true),
        ]
        ..pageSize = 20;

      await openList(tester);
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('announcement-row-p-29')),
        300,
      );

      expect(repository.listTokens, ['', '20']);
    });

    testWidgets('holds the retry of a rate-limited list back', (tester) async {
      repository.listFailure = const AnnouncementFailure(
        AnnouncementFailureKind.rateLimited,
        retryAfter: rateLimitWait,
      );
      await pumpApp(tester, initialLocation: AppRoutes.announcements);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcements-retry')),
      );

      expect(find.text(rateLimitCopy), findsOne);
      await expectHeldForRateLimit(
        tester,
        find.byKey(const ValueKey('announcements-retry')),
      );
    });

    testWidgets('offers a retry when the list cannot be read', (tester) async {
      repository.listFailure = const AnnouncementFailure(
        AnnouncementFailureKind.network,
      );
      await pumpApp(tester, initialLocation: AppRoutes.announcements);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcements-retry')),
      );

      repository.listFailure = null;
      await tester.tap(find.byKey(const ValueKey('announcements-retry')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcements-list')),
      );
    });

    testWidgets('reads again as a guest once a refused session ends', (
      tester,
    ) async {
      repository.listFailure = const AnnouncementFailure(
        AnnouncementFailureKind.sessionExpired,
      );
      final auth = fakeAuthController(session: fakeSession);
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcements,
        auth: auth,
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcements-error')),
      );

      repository.listFailure = null;
      await refuseHeldToken(
        tester,
        find.byKey(const ValueKey('announcements-error')),
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcements-list')),
      );

      expect(auth.isSignedIn, isFalse);
      expect(
        find.text('Your session is no longer valid. Please sign in again.'),
        findsOne,
      );
    });

    testWidgets('says so when there is nothing to show', (tester) async {
      repository.announcements = [];
      await pumpApp(tester, initialLocation: AppRoutes.announcements);

      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcements-empty')),
      );
    });
  });

  group('an announcement', () {
    testWidgets('is marked read when a signed-in reader opens it', (
      tester,
    ) async {
      await openDetail(tester, 'a-2');
      await pumpUntilTrue(tester, () => repository.marked.contains('a-2'));

      expect(find.text('Body of a-2'), findsOneWidget);
    });

    testWidgets('is not marked again once read', (tester) async {
      await openDetail(tester, 'a-3');
      await tester.pump();

      expect(repository.marked, isEmpty);
    });

    testWidgets('opens a link to a screen of the app in the app', (
      tester,
    ) async {
      await openDetail(tester, 'a-1');

      await tester.tap(find.byKey(const ValueKey('announcement-open-link')));
      await tester.pump();

      expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
      expect(browser.opened, isEmpty);
    });

    testWidgets('opens a link to a published page in the app', (tester) async {
      repository = FakeAnnouncementRepository(
        announcements: [announcement('a-9', linkUrl: '/en/privacy')],
      );
      await openDetail(tester, 'a-9');

      await tester.tap(find.byKey(const ValueKey('announcement-open-link')));
      await pumpUntilFound(tester, find.text('How we keep your data.'));

      expect(router.state.uri.path, AppRoutes.publishedPagePath('/privacy'));
      expect(browser.opened, isEmpty);
    });

    testWidgets('hands a site path that is no page to the tenant site', (
      tester,
    ) async {
      repository = FakeAnnouncementRepository(
        announcements: [announcement('a-9', linkUrl: '/about')],
      );
      await openDetail(tester, 'a-9');

      await tester.tap(find.byKey(const ValueKey('announcement-open-link')));
      await pumpUntilTrue(tester, () => browser.opened.isNotEmpty);

      expect(browser.opened, [Uri.parse('https://shop.example/about')]);
    });

    testWidgets('hands a link to another site to the browser', (tester) async {
      await openDetail(tester, 'a-2');

      await tester.tap(find.byKey(const ValueKey('announcement-open-link')));
      await tester.pump();

      expect(browser.opened, [Uri.parse('https://elsewhere.example/news')]);
    });

    testWidgets('says so when nothing takes the link', (tester) async {
      browser.succeeds = false;
      await openDetail(tester, 'a-2');

      await tester.tap(find.byKey(const ValueKey('announcement-open-link')));
      await pumpUntilFound(tester, find.text('Could not open the link.'));
    });

    testWidgets('offers no link when the operator wrote none', (tester) async {
      await openDetail(tester, 'a-3');

      expect(
        find.byKey(const ValueKey('announcement-open-link')),
        findsNothing,
      );
    });

    testWidgets('reads again as a guest once a refused session ends', (
      tester,
    ) async {
      repository.getFailure = const AnnouncementFailure(
        AnnouncementFailureKind.sessionExpired,
      );
      final auth = fakeAuthController(session: fakeSession);
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcementPath('a-1'),
        auth: auth,
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcement-error')),
      );

      repository.getFailure = null;
      await refuseHeldToken(
        tester,
        find.byKey(const ValueKey('announcement-error')),
      );
      await pumpUntilFound(tester, find.text('Body of a-1'));

      expect(auth.isSignedIn, isFalse);
    });

    testWidgets('says so when it no longer exists', (tester) async {
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcementPath('gone'),
      );

      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcement-not-found')),
      );
    });
  });

  group('a targeted announcement', () {
    const anotherReader = AuthSession(
      accessToken: 'another-access-token',
      userPublicId: 'SeedMMBRAAA2',
      userName: 'Another Member',
    );

    late FakeAuthRepository accounts;
    late AuthController auth;

    Finder row(String id) => find.byKey(ValueKey('announcement-row-$id'));

    setUp(() {
      accounts = FakeAuthRepository();
      auth = fakeAuthController(repository: accounts);
      repository
        ..announcements = [
          announcement('a-1', isRead: true),
          announcement('t-1'),
          announcement('a-2', isRead: true),
        ]
        ..pinnedId = null
        ..audiences = {
          't-1': {fakeSession.accessToken},
        }
        ..accessToken = () => auth.accessToken;
    });

    Future<void> signIn(AuthSession session) {
      accounts.session = session;
      return auth.signIn(email: 'member@example.com', password: 'password');
    }

    testWidgets('is listed among the public ones once its reader signs in, '
        'and gone once they sign out', (tester) async {
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcements,
        auth: auth,
      );
      await pumpUntilRouteSettled(tester, row('a-1'));
      expect(row('t-1'), findsNothing);

      await signIn(fakeSession);
      await pumpUntilFound(tester, row('t-1'));
      expect(unreadDot('t-1'), findsOneWidget);
      expect(row('a-1'), findsOneWidget);
      expect(row('a-2'), findsOneWidget);
      expect(
        tester.getTopLeft(row('a-1')).dy,
        lessThan(tester.getTopLeft(row('t-1')).dy),
      );
      expect(
        tester.getTopLeft(row('t-1')).dy,
        lessThan(tester.getTopLeft(row('a-2')).dy),
      );

      await auth.signOut();
      await pumpUntilTrue(
        tester,
        () => row('t-1').evaluate().isEmpty && row('a-1').evaluate().isNotEmpty,
      );
      expect(row('a-2'), findsOneWidget);
    });

    testWidgets('opens for its reader and is marked read', (tester) async {
      await signIn(fakeSession);
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcements,
        auth: auth,
      );
      await pumpUntilRouteSettled(tester, row('t-1'));

      await tester.tap(row('t-1'));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcement-t-1')),
      );

      expect(find.text('Body of t-1'), findsOneWidget);
      await pumpUntilTrue(tester, () => repository.marked.isNotEmpty);
      expect(repository.marked, ['t-1']);
    });

    testWidgets('is not listed to a reader it was not delivered to', (
      tester,
    ) async {
      await signIn(anotherReader);
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcements,
        auth: auth,
      );
      await pumpUntilRouteSettled(tester, row('a-1'));

      expect(row('t-1'), findsNothing);
      expect(row('a-2'), findsOneWidget);
    });

    testWidgets('is not found, rather than a sign-in, once another reader '
        'holds the session', (tester) async {
      await signIn(fakeSession);
      await pumpApp(
        tester,
        initialLocation: AppRoutes.announcementPath('t-1'),
        auth: auth,
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('announcement-t-1')),
      );

      await auth.signOut();
      await signIn(anotherReader);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcement-not-found')),
      );

      expect(find.text('Body of t-1'), findsNothing);
    });
  });

  testWidgets('the catalog leads to the announcements', (tester) async {
    await pumpApp(tester, session: null);
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('catalog-announcements')),
    );

    await tester.tap(find.byKey(const ValueKey('catalog-announcements')));
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('announcements-list')),
    );

    expect(router.state.uri.path, AppRoutes.announcements);
  });

  // The tenant writes in Japanese by default, and only a-1 has an English
  // copy; the app renders in English unless a test moves it.
  group("in the app's language", () {
    setUp(() {
      repository = FakeAnnouncementRepository(
        announcements: [
          for (final id in ['a-1', 'a-2'])
            Announcement(
              id: id,
              title: 'お知らせ $id',
              body: '$id の本文',
              createdAt: DateTime.utc(2026, 9, 20, 9),
              locale: 'ja',
            ),
        ],
        pinnedId: 'a-1',
        translations: {
          'a-1': {'en': (title: 'Notice a-1', body: 'Body of a-1')},
        },
      );
    });

    const notice =
        'This announcement is not written in your language, so it is shown '
        'in 日本語.';

    testWidgets('lists each in English where it was written in it, and says '
        'which language the rest are in', (tester) async {
      await openList(tester);

      expect(repository.listLocales, ['en']);
      expect(find.text('Notice a-1'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('announcement-fallback-notice-a-1')),
        findsNothing,
      );
      expect(find.text('お知らせ a-2'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('announcement-fallback-notice-a-2')),
        findsOneWidget,
      );
      expect(find.text(notice), findsOneWidget);
    });

    testWidgets('opens one in English where it was written in it', (
      tester,
    ) async {
      await openDetail(tester, 'a-1');

      expect(repository.getLocales, ['en']);
      expect(find.text('Notice a-1'), findsOneWidget);
      expect(find.text('Body of a-1'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('announcement-fallback-notice')),
        findsNothing,
      );
    });

    testWidgets('opens one in the default language with a note where it was '
        'not', (tester) async {
      await openDetail(tester, 'a-2');

      expect(find.text('お知らせ a-2'), findsOneWidget);
      expect(find.text(notice), findsOneWidget);
    });

    testWidgets('reads the list again when the device changes language', (
      tester,
    ) async {
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      await openList(tester);

      tester.platformDispatcher.localesTestValue = const [Locale('ko')];
      await tester.pump();
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('announcement-fallback-notice-a-1')),
      );

      expect(repository.listLocales, ['en', 'ko']);
    });

    testWidgets('shows the banner in English where it was written in it', (
      tester,
    ) async {
      await pumpApp(tester, session: null);
      await pumpUntilRouteSettled(tester, banner('a-1'));

      expect(repository.pinnedLocales, everyElement('en'));
      expect(find.text('Notice a-1'), findsOneWidget);
    });

    testWidgets('reads the banner again once the tenant lookup moves the '
        'language', (tester) async {
      tester.platformDispatcher.localesTestValue = const [Locale('ko', 'KR')];
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      final tenantDefaultLocale = ValueNotifier<String?>(null);
      addTearDown(tenantDefaultLocale.dispose);
      final tenantSupportedLocales = ValueNotifier<List<String>?>(null);
      addTearDown(tenantSupportedLocales.dispose);
      await pumpApp(
        tester,
        session: null,
        tenantDefaultLocale: tenantDefaultLocale,
        tenantSupportedLocales: tenantSupportedLocales,
      );
      await pumpUntilRouteSettled(tester, banner('a-1'));
      expect(repository.pinnedLocales, everyElement('ko'));

      tenantDefaultLocale.value = 'ja';
      tenantSupportedLocales.value = const ['ja', 'en'];
      await tester.pump();
      await pumpUntilTrue(tester, () => repository.pinnedLocales.last == 'ja');

      expect(find.text('お知らせ a-1'), findsOneWidget);
    });
  });
}
