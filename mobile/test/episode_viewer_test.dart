import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/error_details.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/comments/comment_failure.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';
import 'package:publira/models/episode_comment.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/router.dart';
import 'package:publira/tenant/tenant_brand.dart';
import 'package:publira/tenant/tenant_brand_controller.dart';
import 'package:publira/viewer/episode_reaction_control.dart';
import 'package:publira/viewer/episode_reader.dart';
import 'package:publira/viewer/reading_position.dart';
import 'package:publira/viewer/screen_captures.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_comment_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_purchase.dart';
import 'support/fake_screen_captures.dart';
import 'support/fake_tenant_brand.dart';
import 'support/pump_until.dart';
import 'support/rate_limit.dart';
import 'support/tap.dart';

void main() {
  final seriesId = fixtureSeries.first.id;
  final episodeId = '$seriesId-ep-1';
  final viewerPath = AppRoutes.episodeViewerPath(seriesId, episodeId);

  /// A phone held upright, where one page fills the screen.
  const portrait = Size(400, 800);

  /// Wide enough, and wider than it is tall, for two pages at once.
  const landscape = Size(900, 600);

  final pageView = find.byKey(const ValueKey('episode-page-view'));
  final seriesBody = find.descendant(
    of: find.byKey(const ValueKey('series-detail-body')),
    // The screen's own list, rather than the related row that scrolls
    // across its foot.
    matching: find.byWidgetPredicate(
      (widget) =>
          widget is Scrollable && widget.axisDirection == AxisDirection.down,
    ),
  );
  final endPanel = find.byKey(const ValueKey('episode-end-panel'));

  /// The image the reader draws for the one-based page [number].
  Finder page(int number) =>
      find.byKey(ValueKey('episode-page-$episodeId-page-$number-0'));

  /// How far the screen on display is zoomed in.
  double zoomScale(WidgetTester tester) => tester
      .widget<InteractiveViewer>(find.byType(InteractiveViewer).first)
      .transformationController!
      .value
      .getMaxScaleOnAxis();

  Future<void> doubleTapAt(WidgetTester tester, Offset position) async {
    await tester.tapAt(position);
    await tester.pump(kDoubleTapMinTime);
    await tester.tapAt(position);
    // Past the window the recognizer waits out before it lets go of the tap.
    await tester.pump(kDoubleTapTimeout);
  }

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late InMemoryOfflineLibrary offline;
  late FakePurchaseRepository purchases;

  setUp(() {
    router = createAppRouter(initialLocation: viewerPath);
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
    offline = InMemoryOfflineLibrary();
    // A tenant that sells nothing in the app still prices its episodes, in the
    // currency the purchases read answers.
    purchases = FakePurchaseRepository(payments: false);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    AuthSession? session,
    Size screen = portrait,
    FakeCommentRepository? comments,
    String birthDate = '',
    AuthFailure? birthDateFailure,
    ScreenCaptureNotices? screenCaptures,
    TenantBrandController? tenantBrand,
  }) async {
    tester.view
      ..physicalSize = screen
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(
          session: session,
          birthDate: birthDate,
          birthDateFailure: birthDateFailure,
        ),
        comments: comments,
        offline: offline,
        screenCaptures: screenCaptures,
        tenantBrand: tenantBrand,
        purchases: purchases,
        checkoutLauncher: FakeCheckoutLauncher(),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// Reads [pages] pages to the end of the body and one screen further, which
  /// is where the panel that ends the episode is.
  Future<void> turnToEnd(WidgetTester tester, {int pages = 3}) async {
    for (var turn = 0; turn < pages; turn++) {
      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      // A turn started before the one before it has settled is dropped: the
      // pager reports the page it is leaving once it arrives, and that report
      // puts the reader back on it.
      await pumpUntilNoPendingFrameCallbacks(tester);
    }
    await pumpUntilFound(tester, endPanel);
  }

  /// Turns through a three-page preview to the gate after it.
  Future<void> turnToGate(WidgetTester tester) async {
    for (var turn = 0; turn < 3; turn++) {
      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilNoPendingFrameCallbacks(tester);
    }
    await pumpUntilFound(tester, find.byKey(const ValueKey('episode-locked')));
  }

  /// Waits until the reaction can be pressed, which it cannot be until the
  /// reader's own state has been read.
  Future<void> pumpUntilPressable(WidgetTester tester) async {
    final press = find.byKey(const ValueKey('episode-reaction-press'));
    await pumpUntilFound(tester, press);
    await pumpUntilTrue(
      tester,
      () => tester.widget<FilledButton>(press).onPressed != null,
      description: 'the reaction to be offered',
    );
  }

  /// The reader opened at [episodeId] of the first fixture series.
  void openEpisode(String episodeId) {
    router = createAppRouter(
      initialLocation: AppRoutes.episodeViewerPath(seriesId, episodeId),
    );
  }

  testWidgets('a free body opens on its first page', (tester) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(find.text('1 / 3'), findsOneWidget);
    expect(find.text('${fixtureSeries.first.title} #1'), findsOneWidget);
  });

  /// The fixture body of [episodeId] credited to [creators].
  void creditEpisode(String episodeId, List<SeriesCreator> creators) {
    final key = episodeKey(seriesId, episodeId);
    final detail = catalog.episodes[key]!;
    catalog.episodes[key] = EpisodeDetail(
      episode: detail.episode,
      seriesId: detail.seriesId,
      seriesTitle: detail.seriesTitle,
      access: detail.access,
      images: detail.images,
      previousEpisode: detail.previousEpisode,
      nextEpisode: detail.nextEpisode,
      imageRequestHeaders: detail.imageRequestHeaders,
      creators: creators,
      readingDirection: detail.readingDirection,
      spreadStartIndex: detail.spreadStartIndex,
    );
  }

  /// The fixture body of [episodeId] laid out as [readingDirection] from
  /// [spreadStartIndex].
  void layoutEpisode(
    String episodeId, {
    ReadingDirection readingDirection = ReadingDirection.rtl,
    int spreadStartIndex = 1,
  }) {
    final key = episodeKey(seriesId, episodeId);
    final detail = catalog.episodes[key]!;
    catalog.episodes[key] = EpisodeDetail(
      episode: detail.episode,
      seriesId: detail.seriesId,
      seriesTitle: detail.seriesTitle,
      access: detail.access,
      images: detail.images,
      previewImages: detail.previewImages,
      previewPages: detail.previewPages,
      previousEpisode: detail.previousEpisode,
      nextEpisode: detail.nextEpisode,
      nextFreeEpisode: detail.nextFreeEpisode,
      imageRequestHeaders: detail.imageRequestHeaders,
      creators: detail.creators,
      readingDirection: readingDirection,
      spreadStartIndex: spreadStartIndex,
    );
  }

  final episodeCredits = find.byKey(const ValueKey('episode-credits'));

  group('episode credits', () {
    testWidgets('an episode names its own credits with their roles', (
      tester,
    ) async {
      creditEpisode(episodeId, const [
        SeriesCreator(id: 'A1', name: 'Seed Author 001', roleName: 'Story'),
        SeriesCreator(id: 'A2', name: 'Guest Artist', roleName: 'Art'),
        SeriesCreator(id: 'A3', name: 'Seed Author 002', roleName: 'Art'),
      ]);
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      expect(
        find.descendant(
          of: episodeCredits,
          matching: find.text(
            'Story Seed Author 001 / Art Guest Artist and Seed Author 002',
          ),
        ),
        findsOneWidget,
      );
    });

    testWidgets('a guest artist is not named on the neighbouring episodes', (
      tester,
    ) async {
      final neighbourId = '$seriesId-ep-2';
      creditEpisode(episodeId, const [
        SeriesCreator(id: 'A1', name: 'Seed Author 001', roleName: 'Story'),
        SeriesCreator(id: 'A2', name: 'Guest Artist', roleName: 'Art'),
      ]);
      creditEpisode(neighbourId, const [
        SeriesCreator(id: 'A1', name: 'Seed Author 001', roleName: 'Story'),
      ]);
      openEpisode(neighbourId);
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      expect(
        find.descendant(
          of: episodeCredits,
          matching: find.text('Story Seed Author 001'),
        ),
        findsOneWidget,
      );
      expect(find.textContaining('Guest Artist'), findsNothing);
    });

    testWidgets('an episode credited to nobody names nobody, not the series', (
      tester,
    ) async {
      // The fixture series is credited, so a fallback would put its names up.
      expect(fixtureSeries.first.creators, isNotEmpty);
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      expect(episodeCredits, findsNothing);
      for (final creator in fixtureSeries.first.creators) {
        expect(find.textContaining(creator.name), findsNothing);
      }
    });

    testWidgets('a credit with no role is the name on its own', (tester) async {
      creditEpisode(episodeId, const [
        SeriesCreator(id: 'A1', name: 'Seed Author 001'),
      ]);
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      expect(
        find.descendant(
          of: episodeCredits,
          matching: find.text('Seed Author 001'),
        ),
        findsOneWidget,
      );
    });
  });

  testWidgets('a rated episode is not opened without the confirmation', (
    tester,
  ) async {
    const series = fixtureRatedSeries;
    final episode = fixtureDetail(series).episodes.first;
    catalog = FakeCatalogRepository(
      series: [series],
      details: {series.id: fixtureDetail(series)},
      episodes: {
        episodeKey(series.id, episode.id): EpisodeDetail(
          episode: episode,
          seriesId: series.id,
          seriesTitle: series.title,
          access: EpisodeAccess.free,
          images: [
            EpisodeImageItem(
              id: '${episode.id}-page-1',
              url: Uri.parse('http://127.0.0.1:8200/images/episodes/p1'),
              displayOrder: 1,
              width: 800,
              height: 1200,
            ),
          ],
          ageRating: SeriesAgeRating.r15,
        ),
      },
    );
    router = createAppRouter(
      initialLocation: AppRoutes.episodeViewerPath(series.id, episode.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
    expect(find.text('“After Dark” is rated R15'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );
  });

  testWidgets('the next button turns to the following page', (tester) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, find.text('2 / 3'));

    expect(find.text('2 / 3'), findsOneWidget);
  });

  testWidgets('the previous button is disabled on the first page', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    final previous = tester.widget<IconButton>(
      find.byKey(const ValueKey('episode-previous-page')),
    );
    expect(previous.onPressed, isNull);
  });

  testWidgets('tapping the left half turns to the following page', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    final view = tester.getRect(
      find.byKey(const ValueKey('episode-page-view')),
    );
    await tester.tapAt(Offset(view.left + view.width * 0.25, view.center.dy));
    await pumpUntilFound(tester, find.text('2 / 3'));

    expect(find.text('2 / 3'), findsOneWidget);
  });

  testWidgets('a double tap zooms the page in and a second one resets it', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);

    expect(zoomScale(tester), 1);

    await doubleTapAt(tester, tester.getRect(pageView).center);
    expect(zoomScale(tester), greaterThan(1));

    await doubleTapAt(tester, tester.getRect(pageView).center);
    expect(zoomScale(tester), 1);
  });

  testWidgets('a swipe turns the page only while the page is not zoomed', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);

    await doubleTapAt(tester, tester.getRect(pageView).center);
    await tester.drag(pageView, const Offset(300, 0));
    // Long enough for a turn to have finished, had the drag started one.
    await tester.pump(const Duration(milliseconds: 400));

    expect(
      tester.widget<PageView>(pageView).physics,
      isA<NeverScrollableScrollPhysics>(),
    );
    expect(find.text('1 / 3'), findsOneWidget);

    await doubleTapAt(tester, tester.getRect(pageView).center);
    await tester.drag(pageView, const Offset(300, 0));
    await pumpUntilFound(tester, find.text('2 / 3'));

    expect(find.text('2 / 3'), findsOneWidget);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('a landscape screen pairs the pages after the cover', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(pageCount: 5);
    await pumpApp(tester, screen: landscape);
    await pumpUntilFound(tester, pageView);

    // The cover stands alone, the way the volume it came from opens.
    expect(find.text('1 / 5'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, find.text('2–3 / 5'));
    // The counter answers from the page the reader is on, so it is right
    // before the turn has finished moving there.
    await tester.pump(const Duration(milliseconds: 400));

    // Reading runs right to left, so the earlier page of a pair is on the
    // right.
    final second = tester.getRect(page(2));
    final third = tester.getRect(page(3));
    expect(second.center.dx, greaterThan(third.center.dx));
    expect(third.left, greaterThanOrEqualTo(0));

    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, find.text('4–5 / 5'));
    await pumpUntilNoPendingFrameCallbacks(tester);

    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, endPanel);

    final next = tester.widget<IconButton>(
      find.byKey(const ValueKey('episode-next-page')),
    );
    expect(next.onPressed, isNull);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('a left-to-right episode turns left to right', (tester) async {
    layoutEpisode(episodeId, readingDirection: ReadingDirection.ltr);
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);

    final view = tester.getRect(pageView);
    await tester.tapAt(Offset(view.left + view.width * 0.75, view.center.dy));
    await pumpUntilFound(tester, find.text('2 / 3'));

    expect(find.text('2 / 3'), findsOneWidget);
    final next = tester.getRect(
      find.byKey(const ValueKey('episode-next-page')),
    );
    final previous = tester.getRect(
      find.byKey(const ValueKey('episode-previous-page')),
    );
    expect(next.center.dx, greaterThan(previous.center.dx));
  });

  testWidgets(
    'an episode pairing from its first page shows two pages on the first screen',
    (tester) async {
      catalog.episodes = fixtureEpisodes(pageCount: 4);
      layoutEpisode(episodeId, spreadStartIndex: 0);
      await pumpApp(tester, screen: landscape);
      await pumpUntilFound(tester, pageView);

      expect(find.text('1–2 / 4'), findsOneWidget);
      final first = tester.getRect(page(1));
      final second = tester.getRect(page(2));
      expect(first.center.dx, greaterThan(second.center.dx));
    },
  );

  testWidgets('a locked paid body shows the purchase notice', (tester) async {
    catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, find.byKey(const ValueKey('episode-locked')));

    expect(
      find.text('This episode can be read once it is purchased.'),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
  });

  group('the preview behind a gate', () {
    final card = find.byKey(const ValueKey('episode-gate-card'));
    final nextFree = find.byKey(const ValueKey('episode-next-free'));

    /// The blurred rendition of the one-based opening page [number] of
    /// [episodeId].
    Finder preview(String episodeId, int number) =>
        find.byKey(ValueKey('episode-gate-preview-$episodeId-preview-$number'));

    testWidgets('a locked body shows its first page under the offer', (
      tester,
    ) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, card);

      expect(find.byKey(const ValueKey('episode-locked')), findsOneWidget);
      expect(
        find.descendant(of: card, matching: find.text('This episode is paid')),
        findsOneWidget,
      );
      // A phone held upright shows one page at a time, so the preview does
      // too, and it fills the screen the card floats over.
      expect(preview(episodeId, 1), findsOneWidget);
      expect(preview(episodeId, 2), findsNothing);
      expect(tester.getSize(preview(episodeId, 1)).height, greaterThan(500));
      expect(
        tester.getRect(card).center.dy,
        closeTo(tester.getRect(preview(episodeId, 1)).center.dy, 1),
      );
      expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
    });

    testWidgets('a locked body leads to the next free episode', (tester) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, nextFree);

      expect(
        find.descendant(
          of: nextFree,
          matching: find.text('Read episode 2 for free'),
        ),
        findsOneWidget,
      );

      await tester.tap(nextFree);
      await pumpUntilFound(tester, preview('$seriesId-ep-2', 1));
      expect(find.text('Seed Series 001 #2'), findsOneWidget);
    });

    testWidgets('the last episode offers no free one after it', (tester) async {
      final last = '$seriesId-ep-10';
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      openEpisode(last);
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, card);

      expect(preview(last, 1), findsOneWidget);
      expect(nextFree, findsNothing);
      expect(find.textContaining('for free'), findsNothing);
    });

    testWidgets('a wide screen lays the opening pages out as a spread', (
      tester,
    ) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      await pumpApp(tester, screen: landscape, session: fakeSession);
      await pumpUntilFound(tester, card);

      // A right-to-left work opens on its right-hand page.
      final first = tester.getRect(preview(episodeId, 1));
      final second = tester.getRect(preview(episodeId, 2));
      expect(first.center.dx, greaterThan(second.center.dx));
      expect(first.left, closeTo(second.right, 1));
    });

    testWidgets('a left-to-right spread opens on its left-hand page', (
      tester,
    ) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      layoutEpisode(episodeId, readingDirection: ReadingDirection.ltr);
      await pumpApp(tester, screen: landscape, session: fakeSession);
      await pumpUntilFound(tester, card);

      final first = tester.getRect(preview(episodeId, 1));
      final second = tester.getRect(preview(episodeId, 2));
      expect(first.center.dx, lessThan(second.center.dx));
    });

    testWidgets('the preview says nothing to a screen reader', (tester) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, card);

      expect(
        find.ancestor(
          of: preview(episodeId, 1),
          matching: find.byWidgetPredicate(
            (widget) => widget is ExcludeSemantics && widget.excluding,
          ),
        ),
        findsOneWidget,
      );
    });

    testWidgets('an R18 body shows its preview under the age gate', (
      tester,
    ) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.ageRestricted,
        ageRating: SeriesAgeRating.r18,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, card);

      expect(
        find.byKey(const ValueKey('episode-age-restricted')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: card,
          matching: find.text('This episode is age-restricted'),
        ),
        findsOneWidget,
      );
      expect(preview(episodeId, 1), findsOneWidget);
      // The rule closes every episode of the series the same way, so there is
      // no free one to read instead, though the read names one.
      expect(nextFree, findsNothing);
      expect(find.byKey(const ValueKey('age-rating-gate')), findsNothing);
      expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
    });

    testWidgets('a gate leads back to the series', (tester) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, card);

      await tester.tap(find.byKey(const ValueKey('episode-gate-series')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('series-detail-body')),
      );
    });
  });

  group('the preview pages before the gate', () {
    final locked = find.byKey(const ValueKey('episode-locked'));
    final card = find.byKey(const ValueKey('episode-gate-card'));
    final status = find.byKey(const ValueKey('episode-page-status'));

    setUp(() {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.locked,
        pageCount: 8,
        previewPageCount: 3,
      );
    });

    testWidgets('a guest turns the preview pages and meets the gate after '
        'them', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      // The counter counts the preview, not the episode's eight pages.
      expect(page(1), findsOneWidget);
      expect(find.text('1 / 3'), findsOneWidget);
      expect(locked, findsNothing);

      for (final next in ['2 / 3', '3 / 3']) {
        await tester.drag(pageView, const Offset(300, 0));
        await pumpUntilFound(tester, find.text(next));
        await pumpUntilNoPendingFrameCallbacks(tester);
      }
      expect(page(3), findsOneWidget);

      await tester.drag(pageView, const Offset(300, 0));
      await pumpUntilFound(tester, card);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(
        find.descendant(of: card, matching: find.text('The preview ends here')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: card, matching: find.text('Sign in')),
        findsOneWidget,
      );
      // The reader has just seen the pages whole, so the gate stands on the
      // dark screen rather than over their blurred renditions.
      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget.key is ValueKey<String> &&
              (widget.key! as ValueKey<String>).value.startsWith(
                'episode-gate-preview-',
              ),
        ),
        findsNothing,
      );
      // Nothing past the preview is a page of it.
      expect(page(4), findsNothing);
      expect(status, findsOneWidget);
      expect(find.text('3 / 3'), findsOneWidget);
      expect(tester.getRect(card).bottom, lessThan(tester.getRect(status).top));
      expect(
        tester
            .widget<IconButton>(find.byKey(const ValueKey('episode-next-page')))
            .onPressed,
        isNull,
      );

      await tester.tap(find.byKey(const ValueKey('episode-previous-page')));
      await pumpUntilFound(tester, page(3));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(locked, findsNothing);
    });

    testWidgets('a signed-in reader is told the preview has ended too', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, pageView);

      await tester.drag(pageView, const Offset(-300, 0));
      await tester.pump(const Duration(milliseconds: 400));
      // A right-to-left episode is not turned by a swipe from the left.
      expect(find.text('1 / 3'), findsOneWidget);

      await turnToGate(tester);
      expect(
        find.descendant(of: card, matching: find.text('The preview ends here')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: card,
          matching: find.text('This episode can be read once it is purchased.'),
        ),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('episode-gate-series')), findsOneWidget);
      expect(find.byKey(const ValueKey('episode-next-free')), findsOneWidget);
    });

    testWidgets('reading the preview records no position and no finish', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, pageView);

      await turnToGate(tester);
      await tester.pump(readingPositionSaveDelay);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(catalog.readingPositions, isEmpty);
      expect(catalog.markedRead, isEmpty);
    });

    testWidgets('a saved position does not move the preview off its first '
        'page', (tester) async {
      catalog.readingPositions = {episodeKey(seriesId, episodeId): 5};
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, pageView);

      expect(find.text('1 / 3'), findsOneWidget);
      expect(page(1), findsOneWidget);
    });

    testWidgets('the preview pages are not kept on the device', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      // A body's reader keeps each page it fetches in the device's store; the
      // preview's is handed none to keep them in.
      final reader = tester.widget<EpisodeReader>(find.byType(EpisodeReader));
      expect(reader.pageStore, isNull);
      expect(reader.imageClient, isNull);
    });

    testWidgets('a wide screen pairs the preview pages after the cover', (
      tester,
    ) async {
      await pumpApp(tester, screen: landscape);
      await pumpUntilFound(tester, pageView);
      expect(find.text('1 / 3'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('2–3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(
        tester.getRect(page(2)).center.dx,
        greaterThan(tester.getRect(page(3)).center.dx),
      );

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, card);
      await pumpUntilNoPendingFrameCallbacks(tester);
    });

    testWidgets('an episode that opens no preview keeps its gate on page one', (
      tester,
    ) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.locked,
        pageCount: 8,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, card);

      expect(pageView, findsNothing);
      expect(
        find.descendant(of: card, matching: find.text('This episode is paid')),
        findsOneWidget,
      );
    });
  });

  testWidgets('a guest is asked to sign in for an age-rated body', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(
      access: EpisodeAccess.ageRestricted,
      ageRating: SeriesAgeRating.r18,
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-age-restricted')),
    );

    expect(
      find.text(
        'Your age is checked before this work opens. '
        'Sign in with an account that has your date of birth.',
      ),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
    expect(find.byKey(const ValueKey('age-rating-gate')), findsNothing);

    await tester.tap(find.text('Sign in'));
    await pumpUntilFound(tester, find.text('Email address'));
  });

  testWidgets('a reader with no birth date on file is led to add one', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(
      access: EpisodeAccess.ageRestricted,
      ageRating: SeriesAgeRating.r18,
    );
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-age-restricted')),
    );

    expect(
      find.text(
        'Your age is checked before this work opens, '
        'and your account has no date of birth on it.',
      ),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('age-rating-gate')), findsNothing);

    await tester.tap(find.text('Add your date of birth'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('account-birth-date-add')),
    );
  });

  testWidgets('a reader whose date of birth is too recent is told so', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(
      access: EpisodeAccess.ageRestricted,
      ageRating: SeriesAgeRating.r18,
    );
    await pumpApp(tester, session: fakeSession, birthDate: '2020-01-01');
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-age-restricted')),
    );

    expect(
      find.text('This work is not available for your age.'),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('age-rating-gate')), findsNothing);
  });

  testWidgets('a reader the age rule opens for still meets the confirmation', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(ageRating: SeriesAgeRating.r18);
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
    expect(find.byKey(const ValueKey('episode-age-restricted')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );
  });

  testWidgets('a session the API has dropped leads back to sign-in', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(
      access: EpisodeAccess.ageRestricted,
      ageRating: SeriesAgeRating.r18,
    );
    await pumpApp(
      tester,
      session: fakeSession,
      birthDateFailure: const AuthFailure(AuthFailureKind.sessionExpired),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-age-restricted')),
    );

    // The bearer is one the API has stopped accepting, so the reader is signed
    // out: the gate stands them where a guest stands, and the app's own expiry
    // notice offers the way back in.
    expect(
      find.text(
        'Your age is checked before this work opens. '
        'Sign in with an account that has your date of birth.',
      ),
      findsOneWidget,
    );
    expect(
      find.text('Your session is no longer valid. Please sign in again.'),
      findsOneWidget,
    );
  });

  testWidgets('a reader whose age could not be read is led to add a date of '
      'birth', (tester) async {
    catalog.episodes = fixtureEpisodes(
      access: EpisodeAccess.ageRestricted,
      ageRating: SeriesAgeRating.r18,
    );
    await pumpApp(
      tester,
      session: fakeSession,
      // On the account, so only the failed read makes it look missing.
      birthDate: '2020-01-01',
      birthDateFailure: const AuthFailure(AuthFailureKind.network),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-age-restricted')),
    );

    expect(
      find.text(
        'Your age is checked before this work opens, '
        'and your account has no date of birth on it.',
      ),
      findsOneWidget,
    );
    expect(find.text('Add your date of birth'), findsOneWidget);
    expect(pageView, findsNothing);
  });

  testWidgets('an episode without pages shows the empty notice', (
    tester,
  ) async {
    catalog.episodes = fixtureEpisodes(pageCount: 0);
    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('episode-empty')));

    expect(find.text('This episode has no pages yet.'), findsOneWidget);
  });

  testWidgets('an unknown episode id shows the not-found state', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.episodeViewerPath(seriesId, 'ZZZZZZZZZZZZ'),
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-not-found')),
    );

    await tester.tap(find.text('Back to the series'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
  });

  testWidgets('a network error offers retry', (tester) async {
    catalog.episodeError = const CatalogFailure(CatalogFailureKind.network);
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-viewer-error')),
    );
    expect(
      find.textContaining('Could not connect to the server'),
      findsOneWidget,
    );

    catalog.episodeError = null;
    await tester.tap(find.text('Retry'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(find.text('1 / 3'), findsOneWidget);
  });

  testWidgets('a rate limit holds the retry until the wait has passed', (
    tester,
  ) async {
    catalog.episodeError = const CatalogFailure(
      CatalogFailureKind.rateLimited,
      retryAfter: rateLimitWait,
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-viewer-error')),
    );
    expect(find.text(rateLimitCopy), findsOneWidget);
    final retry = find.widgetWithText(FilledButton, 'Retry');
    await expectHeldForRateLimit(tester, retry);

    catalog.episodeError = null;
    await tester.tap(retry);
    await pumpUntilFound(tester, pageView);
  });

  for (final (kind, copy) in [
    (
      CatalogFailureKind.saveExpired,
      'The saved copy of this episode has expired. '
          'Open it again while connected.',
    ),
    (
      CatalogFailureKind.sessionExpired,
      'Your session is no longer valid. Please sign in again.',
    ),
  ]) {
    testWidgets('a read that failed with ${kind.name} says so', (tester) async {
      catalog.episodeError = CatalogFailure(kind);
      await pumpApp(tester);
      final error = find.byKey(const ValueKey('episode-viewer-error'));
      await pumpUntilFound(tester, error);

      expect(
        find.descendant(of: error, matching: find.text(copy)),
        findsOneWidget,
      );
      expect(pageView, findsNothing);
    });
  }

  testWidgets('tapping an episode on series detail opens the reader', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(seriesId),
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    await tapVisible(
      tester,
      find.byKey(ValueKey('episode-tile-$episodeId')),
      scrollable: seriesBody,
    );
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(router.state.uri.path, viewerPath);

    await tester.pageBack();
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
  });

  testWidgets('a saved position opens the body on that page', (tester) async {
    catalog.readingPositions = {episodeKey(seriesId, episodeId): 1};
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, pageView);

    expect(find.text('2 / 3'), findsOneWidget);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('a change of language reads the body again on the page on '
      'screen, before its position has been written', (tester) async {
    addTearDown(tester.platformDispatcher.clearLocalesTestValue);
    final write = Completer<void>();
    addTearDown(write.complete);
    catalog.readingPositionSaveGate = write;
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, pageView);
    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, find.text('2 / 3'));

    tester.platformDispatcher.localesTestValue = const [Locale('ja')];
    await pumpUntilTrue(tester, () => catalog.readLocales.contains('ja'));
    await pumpUntilFound(tester, pageView);

    expect(find.text('2 / 3'), findsOneWidget);
    expect(catalog.readingPositions, isEmpty);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('a position past the end of the body opens on its last page', (
    tester,
  ) async {
    catalog.readingPositions = {episodeKey(seriesId, episodeId): 9};
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, pageView);

    expect(find.text('3 / 3'), findsOneWidget);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('a position that cannot be read opens the first page', (
    tester,
  ) async {
    catalog
      ..readingPositions = {episodeKey(seriesId, episodeId): 1}
      ..readingPositionError = const CatalogFailure(CatalogFailureKind.network);
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, pageView);

    expect(find.text('1 / 3'), findsOneWidget);
    expect(find.byKey(const ValueKey('episode-viewer-error')), findsNothing);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  final nextFree = find.byKey(const ValueKey('episode-end-next-free'));

  /// The neighbour the read of the fixture episode [episodeId] would name,
  /// priced at [price] and paid when that is not 0.
  EpisodeNeighbor neighborOf(String episodeId, {int price = 0}) {
    final episode = catalog.episodes[episodeKey(seriesId, episodeId)]!.episode;
    return EpisodeNeighbor(
      id: episode.id,
      title: episode.title,
      orderIndex: episode.orderIndex,
      price: price,
      isFree: price == 0,
    );
  }

  /// The fixture body of [episodeId] read as followed by [next], with
  /// [nextFree] as the first free episode after it.
  void followEpisode(
    String episodeId, {
    required EpisodeNeighbor next,
    required EpisodeNeighbor nextFree,
  }) {
    final key = episodeKey(seriesId, episodeId);
    final detail = catalog.episodes[key]!;
    catalog.episodes[key] = EpisodeDetail(
      episode: detail.episode,
      seriesId: detail.seriesId,
      seriesTitle: detail.seriesTitle,
      access: detail.access,
      images: detail.images,
      previewImages: detail.previewImages,
      previewPages: detail.previewPages,
      previousEpisode: detail.previousEpisode,
      nextEpisode: next,
      nextFreeEpisode: nextFree,
      imageRequestHeaders: detail.imageRequestHeaders,
      creators: detail.creators,
      readingDirection: detail.readingDirection,
      spreadStartIndex: detail.spreadStartIndex,
    );
  }

  testWidgets('turning past the last page offers the next episode', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(find.text('Up next'), findsOneWidget);
    expect(find.text('${fixtureSeries.first.title} #2'), findsOneWidget);
    expect(find.text('Free'), findsOneWidget);
    // The next episode is the free one after this, so it is offered once.
    expect(nextFree, findsNothing);
    // The panel is not a page of the episode, so the counter still names the
    // last one the reader read.
    expect(find.text('3 / 3'), findsOneWidget);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('the offer prices a next episode that is not free', (
    tester,
  ) async {
    openEpisode('$seriesId-ep-9');
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(find.text('¥500'), findsOneWidget);
    expect(find.text('Free'), findsNothing);
    // No episode after the paid one is free, so there is nothing else to take.
    expect(nextFree, findsNothing);
    expect(find.textContaining('for free'), findsNothing);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('a paid next episode is offered beside a later free one', (
    tester,
  ) async {
    followEpisode(
      episodeId,
      next: neighborOf('$seriesId-ep-2', price: 300),
      nextFree: neighborOf('$seriesId-ep-4'),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(
      find.descendant(
        of: find.byKey(const ValueKey('episode-end-next')),
        matching: find.text('¥300'),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: nextFree,
        matching: find.text('Read episode 4 for free'),
      ),
      findsOneWidget,
    );

    await tester.tap(nextFree);
    // Episode 3 is the first free one in the list after episode 1; the read
    // naming episode 4 is what the offer follows.
    await pumpUntilTrue(
      tester,
      () =>
          router.state.uri.path ==
          AppRoutes.episodeViewerPath(seriesId, '$seriesId-ep-4'),
      description: 'the free episode to open',
    );
    await pumpUntilRouteSettled(tester, pageView);

    expect(find.text('${fixtureSeries.first.title} #4'), findsOneWidget);
    expect(find.text('1 / 3'), findsOneWidget);
  });

  testWidgets('the last episode of a series says the reader is up to date', (
    tester,
  ) async {
    openEpisode('$seriesId-ep-10');
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(find.text('You are up to date'), findsOneWidget);
    expect(find.textContaining(fixtureSeries.first.title), findsWidgets);
    expect(find.text('Up next'), findsNothing);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  group('the next episode scheduled', () {
    final lastEpisodeId = '$seriesId-ep-10';
    final time = find.byKey(const ValueKey('episode-end-next-scheduled'));

    setUp(() {
      openEpisode(lastEpisodeId);
      final detail = fixtureDetail(fixtureSeries.first);
      catalog.details = {
        seriesId: SeriesDetail(
          series: detail.series,
          episodes: detail.episodes,
          nextEpisodeScheduledAt: DateTime(2026, 10, 11, 23, 59),
        ),
      };
    });

    testWidgets('the last episode says when it is out', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilFound(tester, time);

      expect(
        find.descendant(
          of: find.byKey(const ValueKey('episode-end-up-to-date')),
          matching: find.text(
            'The next episode is scheduled for Sun, Oct 11 11:59\u202fPM.',
          ),
        ),
        findsOne,
      );
      await pumpUntilNoPendingFrameCallbacks(tester);
    });

    testWidgets('an episode with a next one to read does not name it', (
      tester,
    ) async {
      openEpisode('$seriesId-ep-9');
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('Up next'), findsOne);
      expect(time, findsNothing);
    });

    testWidgets('a series with nothing scheduled leaves it out', (
      tester,
    ) async {
      catalog.details = fixtureDetails();
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('You are up to date'), findsOne);
      expect(time, findsNothing);
    });

    testWidgets('a series that could not be read leaves it out', (
      tester,
    ) async {
      catalog.detailError = const CatalogFailure(CatalogFailureKind.network);
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('You are up to date'), findsOne);
      expect(time, findsNothing);
    });
  });

  group('related series at the end', () {
    final lastEpisodeId = '$seriesId-ep-10';
    final kitchen = fixtureSeries[1];
    final related = find.byKey(const ValueKey('episode-end-related'));
    final loading = find.byKey(const ValueKey('episode-end-related-loading'));
    final heading = find.text('You may also like');
    final card = find.byKey(ValueKey('episode-end-related-${kitchen.id}'));

    setUp(() {
      openEpisode(lastEpisodeId);
      catalog.relatedSeries = {
        fixtureInternalId(seriesId): fixtureSeries.sublist(1),
      };
    });

    /// The reads the panel made, told by their size from those of the series
    /// screen, which stands under a reader opened by its location.
    List<({String seriesId, int limit})> panelRequests() => [
      ...catalog.relatedSeriesRequests.where((request) => request.limit == 3),
    ];

    void expectNoRow() {
      expect(related, findsNothing);
      expect(loading, findsNothing);
      expect(heading, findsNothing);
    }

    testWidgets('the last episode offers them and opens each one', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilFound(tester, related);

      expect(panelRequests(), [
        (seriesId: fixtureInternalId(seriesId), limit: 3),
      ]);
      expect(find.descendant(of: related, matching: heading), findsOne);
      for (final series in fixtureSeries.sublist(1)) {
        expect(
          find.descendant(
            of: find.byKey(ValueKey('episode-end-related-${series.id}')),
            matching: find.text(series.title),
          ),
          findsOne,
        );
      }

      await tapReachable(tester, card);
      await pumpUntilTrue(
        tester,
        () => router.state.uri.path == AppRoutes.seriesDetailPath(kitchen.id),
        description: 'the related series to open',
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('series-detail-body')),
      );

      // The series was pushed over the reader, so the way back is the end
      // panel it was taken from.
      await tester.pageBack();
      await pumpUntilRouteSettled(tester, endPanel);
      expect(related, findsOne);
    });

    testWidgets('a swipe across the row turns back to the pages', (
      tester,
    ) async {
      catalog.relatedSeries = {
        fixtureInternalId(seriesId): [
          for (var index = 1; index <= 3; index++)
            SeriesItem(
              id: 'related-$index',
              title: 'Related Series $index',
              description: '',
              episodeCount: 1,
            ),
        ],
      };
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilFound(tester, related);

      // The episode reads right to left, so the page before is on the right.
      await tester.fling(
        find.byKey(const ValueKey('episode-end-related-related-2')),
        const Offset(-300, 0),
        1000,
      );
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(endPanel.hitTestable(), findsNothing);
      expect(find.text('3 / 3'), findsOne);
    });

    testWidgets('an episode with a next one offers none', (tester) async {
      openEpisode('$seriesId-ep-9');
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('Up next'), findsOne);
      expect(panelRequests(), isEmpty);
      expectNoRow();
    });

    testWidgets('a series without related works shows no row', (tester) async {
      catalog.relatedSeries = const {};
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(panelRequests(), hasLength(1));
      expectNoRow();
    });

    testWidgets('a read that failed leaves the panel whole', (tester) async {
      catalog.relatedSeriesError = const CatalogFailure(
        CatalogFailureKind.network,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(panelRequests(), hasLength(1));
      expectNoRow();
      expect(find.text('You are up to date'), findsOne);
      expect(
        find.byKey(const ValueKey('episode-end-back-to-series')),
        findsOne,
      );
    });
  });

  testWidgets('a next episode saved on the device is marked', (tester) async {
    final next = fixtureDetail(fixtureSeries.first).episodes[1];
    await offline.writeEpisode(
      SavedEpisode(
        ownerId: '',
        checkedAt: clock.now(),
        detail: EpisodeDetail(
          episode: next,
          seriesId: seriesId,
          seriesTitle: fixtureSeries.first.title,
          access: EpisodeAccess.free,
          images: const [],
        ),
      ),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(
      find.byKey(const ValueKey('episode-end-next-saved')),
      findsOneWidget,
    );
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('an episode the device does not hold is not marked', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(find.byKey(const ValueKey('episode-end-next-saved')), findsNothing);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('taking the offer opens the next episode in place of this one', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(seriesId),
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );
    await tapVisible(
      tester,
      find.byKey(ValueKey('episode-tile-$episodeId')),
      scrollable: seriesBody,
    );
    await pumpUntilRouteSettled(tester, pageView);
    await turnToEnd(tester);

    await tester.tap(find.byKey(const ValueKey('episode-end-next')));
    // The route is what says the offer was taken. The panel the tap was made
    // on is still on screen for the frame after it, next episode's title and
    // all, so what is drawn cannot tell one episode from the other yet.
    await pumpUntilTrue(
      tester,
      () =>
          router.state.uri.path ==
          AppRoutes.episodeViewerPath(seriesId, '$seriesId-ep-2'),
      description: 'the next episode to open',
    );
    await pumpUntilRouteSettled(tester, pageView);

    // The episode that opens is read from its first page, not from where the
    // reader stopped in the one before it.
    expect(find.text('1 / 3'), findsOneWidget);

    // The episode read before it was replaced rather than stacked, so the way
    // back is the series it was opened from.
    await tester.pageBack();
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
  });

  testWidgets('the end of an episode leads to its comments', (tester) async {
    // The only way to them: what a reader has to say about an episode comes
    // after they have read it.
    await pumpApp(tester, comments: FakeCommentRepository());
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    final open = find.byKey(const ValueKey('episode-end-comments'));
    await pumpUntilFound(tester, open);
    await tester.tap(open);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-empty')),
    );

    expect(
      router.state.uri.path,
      AppRoutes.episodeCommentsPath(seriesId, episodeId),
    );
  });

  testWidgets('the end panel sends a guest to sign in to react', (
    tester,
  ) async {
    await pumpApp(tester);
    await turnToEnd(tester);

    expect(
      find.byKey(const ValueKey('episode-reaction-sign-in')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('episode-reaction-press')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('episode-reaction-sign-in')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-submit')));
  });

  testWidgets('a signed-in reader can react once from the end panel', (
    tester,
  ) async {
    catalog.reactions = {
      fixtureInternalId(episodeId): const EpisodeReaction(
        score: 0,
        ratingCount: 0,
        allowsMultiplePresses: false,
      ),
    };
    await pumpApp(tester, session: fakeSession);
    await turnToEnd(tester);
    await pumpUntilPressable(tester);

    expect(
      tester
          .widget<FilledButton>(
            find.byKey(const ValueKey('episode-reaction-press')),
          )
          .onPressed,
      isNotNull,
    );

    await tester.tap(find.byKey(const ValueKey('episode-reaction-press')));
    await pumpUntilFound(tester, find.text('1 reader reacted'));

    expect(catalog.reactions[fixtureInternalId(episodeId)]?.score, 5);
    expect(find.text('1 reader reacted'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(
            find.byKey(const ValueKey('episode-reaction-press')),
          )
          .onPressed,
      isNull,
    );
  });

  for (final brightness in Brightness.values) {
    testWidgets(
      'the reaction count reads on the black reader in the ${brightness.name} theme',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: ThemeData(brightness: brightness),
            supportedLocales: AppMessages.supportedLocales,
            localizationsDelegates: appLocalizationsDelegates,
            home: AuthScope(
              controller: fakeAuthController(),
              child: CatalogScope(
                repository: catalog,
                child: Scaffold(
                  body: EpisodeReactionControl(
                    episode: fixtureDetails()[seriesId]!.episodes.first,
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pump();

        final count = tester.widget<RichText>(
          find.descendant(
            of: find.byKey(const ValueKey('episode-reaction-count')),
            matching: find.byType(RichText),
          ),
        );
        expect(count.text.style?.color, Colors.white70);
      },
    );
  }

  group('under the light theme of a tenant whose colours are dark', () {
    final signIn = find.byKey(const ValueKey('episode-reaction-sign-in'));
    final press = find.byKey(const ValueKey('episode-reaction-press'));

    Future<void> pumpDarkTenant(
      WidgetTester tester, {
      AuthSession? session,
    }) async {
      final brand = TenantBrandController(
        tenantHost: 'seed.example.com',
        repository: FakeTenantBrandRepository(
          brand: TenantBrand(
            name: 'Seed Tenant',
            palette: TenantPalette.fromWire(const {
              'primaryColor': '#1a1a2e',
              'destructiveColor': '#7f1d1d',
            }),
          ),
        ),
      );
      addTearDown(brand.dispose);
      await brand.start();
      await pumpApp(tester, session: session, tenantBrand: brand);
      await turnToEnd(tester);
      final theme = Theme.of(tester.element(endPanel));
      expect(theme.brightness, Brightness.light);
      expect(theme.colorScheme.primary, const Color(0xFF1A1A2E));
      expect(theme.colorScheme.error, const Color(0xFF7F1D1D));
    }

    /// The colours the text and the icon under [finder] are painted in.
    List<Color> paintedIn(WidgetTester tester, Finder finder) => [
      for (final text in tester.widgetList<RichText>(
        find.descendant(of: finder, matching: find.byType(RichText)),
      ))
        text.text.style!.color!,
    ];

    /// How far [color] stands out from the reader's black, as WCAG 2 counts
    /// it.
    double contrastOnBlack(Color color) =>
        (Color.alphaBlend(color, Colors.black).computeLuminance() + 0.05) /
        0.05;

    testWidgets('the sign-in button reads on the black reader', (tester) async {
      await pumpDarkTenant(tester);

      final colors = paintedIn(tester, signIn);
      // The label and the icon beside it.
      expect(colors, hasLength(2));
      for (final color in colors) {
        expect(contrastOnBlack(color), greaterThan(4.5));
      }
      final border = tester
          .widget<Material>(
            find.descendant(of: signIn, matching: find.byType(Material)),
          )
          .shape;
      expect(
        border,
        isA<OutlinedBorder>().having(
          (shape) => shape.side.color,
          'the outline the panel\'s other buttons have',
          Colors.white24,
        ),
      );
    });

    testWidgets('the related series read on the black reader', (tester) async {
      openEpisode('$seriesId-ep-10');
      catalog.relatedSeries = {
        fixtureInternalId(seriesId): fixtureSeries.sublist(1),
      };
      await pumpDarkTenant(tester);
      final related = find.byKey(const ValueKey('episode-end-related'));
      await pumpUntilFound(tester, related);

      final colors = paintedIn(tester, related);
      expect(colors, isNotEmpty);
      for (final color in colors) {
        expect(contrastOnBlack(color), greaterThan(4.5));
      }
    });

    testWidgets('a reaction that failed says so legibly', (tester) async {
      catalog.pressError = const CatalogFailure(CatalogFailureKind.network);
      await pumpDarkTenant(tester, session: fakeSession);
      await pumpUntilPressable(tester);
      await tester.tap(press);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-reaction-error')),
      );

      final colors = paintedIn(
        tester,
        find.byKey(const ValueKey('episode-reaction-error')),
      );
      expect(colors, hasLength(1));
      expect(contrastOnBlack(colors.single), greaterThan(4.5));
    });

    testWidgets('a reaction already given still reads on its button', (
      tester,
    ) async {
      catalog.reactions = {
        fixtureInternalId(episodeId): const EpisodeReaction(
          score: 5,
          ratingCount: 1,
          allowsMultiplePresses: false,
        ),
      };
      await pumpDarkTenant(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.descendant(of: press, matching: find.byIcon(Icons.favorite)),
      );

      expect(tester.widget<FilledButton>(press).onPressed, isNull);
      final colors = paintedIn(tester, press);
      expect(colors, hasLength(2));
      for (final color in colors) {
        // Dimmed as a disabled button is, so held to WCAG's floor for large
        // text and graphics rather than for body text.
        expect(contrastOnBlack(color), greaterThan(3));
      }
    });
  });

  group('a reaction that failed', () {
    final press = find.byKey(const ValueKey('episode-reaction-press'));

    Future<void> pumpControl(WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          supportedLocales: AppMessages.supportedLocales,
          localizationsDelegates: appLocalizationsDelegates,
          home: AuthScope(
            controller: fakeAuthController(session: fakeSession),
            child: CatalogScope(
              repository: catalog,
              child: Scaffold(
                body: EpisodeReactionControl(
                  episode: fixtureDetails()[seriesId]!.episodes.first,
                ),
              ),
            ),
          ),
        ),
      );
      await pumpUntilPressable(tester);
    }

    testWidgets('for a rate limit says to wait and holds the button back', (
      tester,
    ) async {
      catalog.pressError = const CatalogFailure(
        CatalogFailureKind.rateLimited,
        retryAfter: rateLimitWait,
      );
      await pumpControl(tester);

      await tester.tap(press);
      await tester.pump();
      await tester.pump();

      expect(find.text(rateLimitCopy), findsOneWidget);
      await expectHeldForRateLimit(tester, press);

      catalog.pressError = null;
      await tester.tap(press);
      await pumpUntilTrue(
        tester,
        () => catalog.reactions[fixtureInternalId(episodeId)]?.score == 5,
        description: 'the press to be recorded',
      );

      expect(catalog.reactions[fixtureInternalId(episodeId)]?.score, 5);
      expect(find.text(rateLimitCopy), findsNothing);
    });

    testWidgets('without reaching the API says so and offers another press', (
      tester,
    ) async {
      catalog.pressError = const CatalogFailure(CatalogFailureKind.network);
      await pumpControl(tester);

      await tester.tap(press);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-reaction-error')),
      );

      expect(
        find.text('Could not connect to the server. Please try again later.'),
        findsOneWidget,
      );
      expect(tester.widget<FilledButton>(press).onPressed, isNotNull);
    });
  });

  testWidgets('a reaction response from a signed-out reader is discarded', (
    tester,
  ) async {
    final auth = fakeAuthController(session: fakeSession);
    final reaction = Completer<EpisodeReaction?>();
    catalog.reactionGate = reaction;

    await tester.pumpWidget(
      MaterialApp(
        supportedLocales: AppMessages.supportedLocales,
        localizationsDelegates: appLocalizationsDelegates,
        home: AuthScope(
          controller: auth,
          child: CatalogScope(
            repository: catalog,
            child: Scaffold(
              body: EpisodeReactionControl(
                episode: fixtureDetails()[seriesId]!.episodes.first,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(
      find.byKey(const ValueKey('episode-reaction-press')),
      findsOneWidget,
    );

    await auth.signOut();
    expect(auth.isSignedIn, isFalse);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-reaction-sign-in')),
    );
    expect(
      find.byKey(const ValueKey('episode-reaction-sign-in')),
      findsOneWidget,
    );
    reaction.complete(
      const EpisodeReaction(
        score: 5,
        ratingCount: 1,
        allowsMultiplePresses: false,
      ),
    );
    // One frame for the answer to arrive in, and one that would draw it.
    await tester.pump();
    await tester.pump();

    expect(find.text('0 readers reacted'), findsOneWidget);
  });

  group('the reader\'s own episode', () {
    final creatorAccess = find.byKey(
      const ValueKey('episode-end-creator-access'),
    );
    final reactionControl = find.byKey(const ValueKey('episode-reaction'));

    final staffNotice = find.byKey(
      const ValueKey('episode-reaction-reader-is-staff'),
    );
    const staffCopy =
        'You cannot react to episodes while you hold a staff role, so your '
        'reading does not count toward the ratings readers see.';

    /// The reaction state the API answers for [episodeId].
    void react({required bool readerCredited, bool readerIsStaff = false}) {
      catalog.reactions = {
        fixtureInternalId(episodeId): EpisodeReaction(
          score: 0,
          ratingCount: 2,
          allowsMultiplePresses: false,
          readerCredited: readerCredited,
          readerIsStaff: readerIsStaff,
        ),
      };
    }

    testWidgets('a linked creator is told the episode is open as its author, '
        'and is not offered the reaction', (tester) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.creator,
      );
      react(readerCredited: true);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilGone(tester, reactionControl);

      expect(creatorAccess, findsOneWidget);
      expect(find.text('Open to you as its author'), findsOneWidget);
      expect(reactionControl, findsNothing);
      expect(
        find.byKey(const ValueKey('episode-end-back-to-series')),
        findsOneWidget,
      );
    });

    testWidgets('a reader who bought the episode sees it as bought, '
        'and is offered the reaction', (tester) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.purchase,
      );
      purchases.owned = {fixtureInternalId(episodeId)};
      react(readerCredited: false);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilPressable(tester);

      expect(creatorAccess, findsNothing);
      expect(
        find.byKey(const ValueKey('episode-reaction-press')),
        findsOneWidget,
      );
      expect(find.text('Purchased'), findsOneWidget);
      // The read names no end, which an older server and a grant with none
      // both answer, so nothing is said of one.
      expect(
        find.byKey(const ValueKey('episode-end-access-until')),
        findsNothing,
      );
    });

    for (final source in [
      EpisodeEntitlementSource.purchase,
      EpisodeEntitlementSource.accessTicket,
    ]) {
      testWidgets('a reader entitled by ${source.name} is told until when '
          'their own access lasts', (tester) async {
        catalog.episodes = fixtureEpisodes(
          access: EpisodeAccess.entitled,
          entitlementSource: source,
          entitlementEndsAt: DateTime(2099, 3, 4, 15, 30),
        );
        react(readerCredited: false);
        await pumpApp(tester, session: fakeSession);
        await turnToEnd(tester);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-end-access-until')),
        );

        expect(
          find.byKey(const ValueKey('episode-end-access-until')),
          findsOneWidget,
        );
        expect(
          find.textContaining('Readable until Wed, Mar 4 3:30'),
          findsOneWidget,
        );
        // The read answers a rental as a purchase too, and nothing here says
        // the reader owns the episode.
        expect(find.text('Purchased'), findsNothing);
      });
    }

    testWidgets('a reader who owns the episode for a reading period is told '
        'both that it is purchased and until when', (tester) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.purchase,
        entitlementEndsAt: DateTime(2099, 3, 4, 15, 30),
      );
      purchases.owned = {fixtureInternalId(episodeId)};
      react(readerCredited: false);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilFound(tester, find.text('Purchased'));

      expect(
        find.byKey(const ValueKey('episode-end-access-until')),
        findsOneWidget,
      );
    });

    testWidgets('a purchase is not called one when what the reader owns could '
        'not be read', (tester) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.purchase,
      );
      purchases
        ..owned = {fixtureInternalId(episodeId)}
        ..accessFailure = const PurchaseFailure(
          PurchaseFailureKind.network,
          message: 'unreachable',
        );
      react(readerCredited: false);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilPressable(tester);

      expect(find.text('Purchased'), findsNothing);
    });

    testWidgets('a subscriber is told their plan opens the episode', (
      tester,
    ) async {
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.subscription,
      );
      react(readerCredited: false);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-end-plan-access')),
      );

      expect(
        find.byKey(const ValueKey('episode-end-plan-access')),
        findsOneWidget,
      );
      expect(find.text('Included in your plan'), findsOneWidget);
      expect(creatorAccess, findsNothing);
    });

    testWidgets('a linked creator is not offered the reaction on a free '
        'episode either', (tester) async {
      // A free body carries no entitlement source, so the reaction state is
      // what says whose episode it is.
      react(readerCredited: true);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilGone(tester, reactionControl);

      expect(reactionControl, findsNothing);
      expect(creatorAccess, findsNothing);
    });

    testWidgets('a press refused because the reader is its author says so', (
      tester,
    ) async {
      // Linked after the control was drawn: the state read before the link
      // still offers the press, and the API refuses it.
      react(readerCredited: false);
      catalog.pressError = const CatalogFailure(
        CatalogFailureKind.unexpected,
        refused: true,
        reasons: [readerCreditedOnEpisodeReason],
      );
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilPressable(tester);

      final press = find.byKey(const ValueKey('episode-reaction-press'));
      await tester.tap(press);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-reaction-error')),
      );

      expect(
        find.text(
          'You cannot react to an episode you are credited on as its author.',
        ),
        findsOneWidget,
      );
      expect(
        find.text('Could not record the reaction. Try again.'),
        findsNothing,
      );
      expect(tester.widget<FilledButton>(press).onPressed, isNull);
    });

    testWidgets('a member of staff is told why in place of the reaction on '
        'a free episode', (tester) async {
      react(readerCredited: false, readerIsStaff: true);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilFound(tester, staffNotice);

      expect(reactionControl, findsNothing);
      expect(staffNotice, findsOneWidget);
      expect(find.text(staffCopy), findsOneWidget);
    });

    testWidgets('a member of staff is told why in place of the reaction on '
        'a paid episode', (tester) async {
      // The staff role opens the body under a source this build does not
      // name, so the reaction state is what says the reader is on staff.
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
      react(readerCredited: false, readerIsStaff: true);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilFound(tester, staffNotice);

      expect(reactionControl, findsNothing);
      expect(staffNotice, findsOneWidget);
      expect(creatorAccess, findsNothing);
    });

    testWidgets('a linked creator who is also on staff is shown nothing in '
        'place of the reaction, as any author is', (tester) async {
      react(readerCredited: true, readerIsStaff: true);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilGone(tester, reactionControl);

      expect(reactionControl, findsNothing);
      expect(staffNotice, findsNothing);
    });

    testWidgets('a press refused because the reader is on staff says so', (
      tester,
    ) async {
      // Granted the role after the control was drawn: the state read before
      // the grant still offers the press, and the API refuses it.
      react(readerCredited: false);
      catalog.pressError = const CatalogFailure(
        CatalogFailureKind.unexpected,
        refused: true,
        reasons: [readerIsTenantStaffReason],
      );
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilPressable(tester);

      final press = find.byKey(const ValueKey('episode-reaction-press'));
      await tester.tap(press);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-reaction-error')),
      );

      expect(find.text(staffCopy), findsOneWidget);
      expect(
        find.text('Could not record the reaction. Try again.'),
        findsNothing,
      );
      expect(tester.widget<FilledButton>(press).onPressed, isNull);
    });

    testWidgets('a press refused for any other reason asks for another try', (
      tester,
    ) async {
      react(readerCredited: false);
      catalog.pressError = const CatalogFailure(CatalogFailureKind.unexpected);
      await pumpApp(tester, session: fakeSession);
      await turnToEnd(tester);
      await pumpUntilPressable(tester);

      final press = find.byKey(const ValueKey('episode-reaction-press'));
      await tester.tap(press);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-reaction-error')),
      );

      expect(
        find.text('Could not record the reaction. Try again.'),
        findsOneWidget,
      );
      expect(tester.widget<FilledButton>(press).onPressed, isNotNull);
    });
  });

  testWidgets('a tenant that takes no comments offers none at the end', (
    tester,
  ) async {
    await pumpApp(
      tester,
      comments: FakeCommentRepository(mode: CommentMode.disabled),
    );
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(find.byKey(const ValueKey('episode-end-comments')), findsNothing);
  });

  testWidgets('a comment mode that could not be read still offers the '
      'comments', (tester) async {
    await pumpApp(
      tester,
      comments: FakeCommentRepository(
        // What the read would have answered, so only the failure offers them.
        mode: CommentMode.disabled,
        modeFailure: const CommentFailure(CommentFailureKind.network),
      ),
    );
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    expect(find.byKey(const ValueKey('episode-end-comments')), findsOneWidget);
  });

  testWidgets('the panel leads back to the series', (tester) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);
    await turnToEnd(tester);

    await tester.tap(find.byKey(const ValueKey('episode-end-back-to-series')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
  });

  testWidgets('the control bar opens the episode after this one', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);

    await tester.tap(find.byKey(const ValueKey('episode-next-episode')));
    await pumpUntilTrue(
      tester,
      () =>
          router.state.uri.path ==
          AppRoutes.episodeViewerPath(seriesId, '$seriesId-ep-2'),
      description: 'the next episode to open',
    );
    await pumpUntilFound(tester, pageView);

    expect(find.text('${fixtureSeries.first.title} #2'), findsOneWidget);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('the control bar opens the episode before this one', (
    tester,
  ) async {
    openEpisode('$seriesId-ep-2');
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);

    await tester.tap(find.byKey(const ValueKey('episode-previous-episode')));
    await pumpUntilTrue(
      tester,
      () => router.state.uri.path == viewerPath,
      description: 'the previous episode to open',
    );
    await pumpUntilFound(tester, pageView);

    expect(find.text('${fixtureSeries.first.title} #1'), findsOneWidget);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets('the first episode has no episode before it to open', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, pageView);

    final previous = tester.widget<IconButton>(
      find.byKey(const ValueKey('episode-previous-episode')),
    );
    final next = tester.widget<IconButton>(
      find.byKey(const ValueKey('episode-next-episode')),
    );
    expect(previous.onPressed, isNull);
    expect(next.onPressed, isNotNull);
  });

  testWidgets('the page a reader rests on is recorded', (tester) async {
    await pumpApp(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, pageView);

    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, find.text('2 / 3'));
    // Nothing is recorded while the reader may still be skimming past it.
    expect(catalog.readingPositions, isEmpty);

    await tester.pump(readingPositionSaveDelay);
    expect(catalog.readingPositions[episodeKey(seriesId, episodeId)], 1);
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  group('finishing the episode', () {
    testWidgets('the last page on screen records the finish once', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, pageView);

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('2 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.markedRead, isEmpty);

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.markedRead, [episodeId]);

      // Paging over the end, and back from it, is the same finish.
      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, endPanel);
      await pumpUntilNoPendingFrameCallbacks(tester);
      await tester.tap(find.byKey(const ValueKey('episode-previous-page')));
      await pumpUntilFound(tester, find.text('3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      await tester.tap(find.byKey(const ValueKey('episode-previous-page')));
      await pumpUntilFound(tester, find.text('2 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.markedRead, [episodeId]);
    });

    testWidgets('an episode opened on its last page is finished', (
      tester,
    ) async {
      catalog.readingPositions = {episodeKey(seriesId, episodeId): 2};
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, pageView);
      await pumpUntilFound(tester, find.text('3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(catalog.markedRead, [episodeId]);
    });

    testWidgets('a spread carrying the last page is finished', (tester) async {
      catalog.episodes = fixtureEpisodes(pageCount: 5);
      await pumpApp(tester, session: fakeSession, screen: landscape);
      await pumpUntilFound(tester, pageView);

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('2–3 / 5'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.markedRead, isEmpty);

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('4–5 / 5'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.markedRead, [episodeId]);
    });

    testWidgets('a finish that failed is sent on the next arrival', (
      tester,
    ) async {
      catalog.markReadError = const CatalogFailure(
        CatalogFailureKind.network,
        message: 'offline',
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, pageView);

      await turnToEnd(tester);
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.markedRead, [episodeId]);

      catalog.markReadError = null;
      await tester.tap(find.byKey(const ValueKey('episode-previous-page')));
      await pumpUntilFound(tester, find.text('3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      await tester.tap(find.byKey(const ValueKey('episode-previous-page')));
      await pumpUntilFound(tester, find.text('2 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilFound(tester, find.text('3 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(catalog.markedRead, [episodeId, episodeId]);
    });
  });

  testWidgets('leaving the reader records the page it was left on', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(seriesId),
    );
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );
    await tapVisible(
      tester,
      find.byKey(ValueKey('episode-tile-$episodeId')),
      scrollable: seriesBody,
    );
    await pumpUntilRouteSettled(tester, pageView);

    await tester.tap(find.byKey(const ValueKey('episode-next-page')));
    await pumpUntilFound(tester, find.text('2 / 3'));
    expect(catalog.readingPositions, isEmpty);

    await tester.pageBack();
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(catalog.readingPositions[episodeKey(seriesId, episodeId)], 1);
  });

  group('progress slider', () {
    final progress = find.byKey(const ValueKey('episode-progress'));

    /// The point [share] of the way along the slider's track, from the end
    /// reading starts at: the right for a right-to-left episode.
    Offset alongTrack(WidgetTester tester, double share, {bool rtl = true}) {
      final slider = tester.getRect(progress);
      // Material insets the track from either end of the slider.
      const inset = 24.0;
      final offset = (slider.width - inset * 2) * share;
      return Offset(
        rtl ? slider.right - inset - offset : slider.left + inset + offset,
        slider.center.dy,
      );
    }

    /// Where the pager is, in screens, partway between two while it moves.
    double pagerScreen(WidgetTester tester) =>
        tester.widget<PageView>(pageView).controller!.page!;

    double thumb(WidgetTester tester) => tester.widget<Slider>(progress).value;

    /// Holds the thumb at [shares] of the track in turn without letting go.
    Future<TestGesture> dragThumb(
      WidgetTester tester,
      List<double> shares, {
      bool rtl = true,
    }) async {
      final gesture = await tester.startGesture(
        alongTrack(
          tester,
          thumb(tester) / tester.widget<Slider>(progress).max,
          rtl: rtl,
        ),
      );
      for (final share in shares) {
        await gesture.moveTo(alongTrack(tester, share, rtl: rtl));
        await tester.pump();
      }
      return gesture;
    }

    testWidgets('the track counts every page and the end panel', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      final slider = tester.widget<Slider>(progress);
      expect(slider.min, 0);
      expect(slider.max, 3);
      expect(slider.value, 0);
    });

    testWidgets('a drag shows the spread under the thumb and lands on it once '
        'it is let go', (tester) async {
      catalog.episodes = fixtureEpisodes(pageCount: 5);
      await pumpApp(tester, session: fakeSession, screen: landscape);
      await pumpUntilRouteSettled(tester, pageView);

      // Five pages and the end panel make a track of five steps; 3.4 of them
      // is a fifth of the way from the spread of pages 4–5 to the panel.
      final gesture = await dragThumb(tester, [0.4, 0.68]);

      expect(find.text('4–5 / 5'), findsOneWidget);
      expect(pagerScreen(tester), closeTo(2.2, 0.05));

      // Holding the thumb over a spread is not settling on it.
      await tester.pump(readingPositionSaveDelay);
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(catalog.readingPositions, isEmpty);
      expect(catalog.markedRead, isEmpty);

      await gesture.up();
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('4–5 / 5'), findsOneWidget);
      expect(pagerScreen(tester), 2);
      expect(thumb(tester), 3);
      expect(catalog.markedRead, [episodeId]);

      await tester.pump(readingPositionSaveDelay);
      expect(catalog.readingPositions, {episodeKey(seriesId, episodeId): 3});
    });

    testWidgets('a release between two spreads lands on the nearer one, where '
        'it starts', (tester) async {
      catalog.episodes = fixtureEpisodes(pageCount: 5);
      await pumpApp(tester, screen: landscape);
      await pumpUntilFound(tester, pageView);

      // 1.8 is two fifths of the way from page 2 to page 4.
      final nearer = await dragThumb(tester, [0.36]);
      expect(find.text('2–3 / 5'), findsOneWidget);
      await nearer.up();
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('2–3 / 5'), findsOneWidget);
      expect(thumb(tester), 1);

      // 2.4 is seven tenths of the way.
      final further = await dragThumb(tester, [0.48]);
      expect(find.text('4–5 / 5'), findsOneWidget);
      await further.up();
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('4–5 / 5'), findsOneWidget);
      expect(thumb(tester), 3);
    });

    testWidgets('a release near the spread it started from goes back to it', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, pageView);

      final gesture = await dragThumb(tester, [0.1]);
      expect(pagerScreen(tester), closeTo(0.3, 0.05));
      await gesture.up();
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('1 / 3'), findsOneWidget);
      expect(pagerScreen(tester), 0);
      await tester.pump(readingPositionSaveDelay);
      expect(catalog.readingPositions, isEmpty);
    });

    testWidgets('the end of the track is the end panel, past the last page', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, pageView);

      final gesture = await dragThumb(tester, [1]);
      // The counter names the last page for the panel, as it does once the
      // reader is there.
      expect(find.text('3 / 3'), findsOneWidget);
      await gesture.up();
      await pumpUntilFound(tester, endPanel);
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('3 / 3'), findsOneWidget);
      expect(catalog.markedRead, [episodeId]);
      await tester.pump(readingPositionSaveDelay);
      expect(catalog.readingPositions, {episodeKey(seriesId, episodeId): 2});
    });

    testWidgets('a left-to-right episode fills the track from the left', (
      tester,
    ) async {
      layoutEpisode(episodeId, readingDirection: ReadingDirection.ltr);
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      final gesture = await dragThumb(tester, [0.4], rtl: false);
      expect(find.text('2 / 3'), findsOneWidget);
      await gesture.up();
      await pumpUntilNoPendingFrameCallbacks(tester);

      expect(find.text('2 / 3'), findsOneWidget);
    });

    testWidgets('a screen reader hears the page and adjusts one screen', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      final slider = find.semantics.byLabel('Reading progress');
      expect(slider.evaluate().single.value, '1 / 3');

      tester.semantics.performAction(slider, SemanticsAction.increase);
      await pumpUntilFound(tester, find.text('2 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(slider.evaluate().single.value, '2 / 3');

      tester.semantics.performAction(slider, SemanticsAction.decrease);
      await pumpUntilFound(tester, find.text('1 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
    });

    testWidgets('an arrow key turns one screen the way the track fills', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, pageView);

      tester.widget<Slider>(progress).focusNode!.requestFocus();
      await tester.pump();

      await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
      await pumpUntilFound(tester, find.text('2 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);

      await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
      await pumpUntilFound(tester, find.text('1 / 3'));
      await pumpUntilNoPendingFrameCallbacks(tester);
    });
  });

  group('screenshot notice', () {
    final notice = find.byKey(const ValueKey('episode-capture-notice'));
    final nextEpisodeId = '$seriesId-ep-2';

    /// The first page of [id], which only its own viewer draws.
    Finder firstPageOf(String id) =>
        find.byKey(ValueKey('episode-page-$id-page-1-0'));

    late FakeScreenCaptures captures;
    late ScreenCaptureNotices notices;

    setUp(() {
      captures = FakeScreenCaptures();
      notices = ScreenCaptureNotices(captures: captures);
    });

    Future<void> capture(WidgetTester tester) async {
      captures.capture();
      await tester.pump();
    }

    Future<void> dismiss(WidgetTester tester) async {
      await tester.tap(
        find.byKey(const ValueKey('episode-capture-notice-dismiss')),
      );
      await tester.pump();
    }

    testWidgets('a screenshot of the pages shows the notice, which closes', (
      tester,
    ) async {
      await pumpApp(tester, screenCaptures: notices);
      await pumpUntilFound(tester, pageView);
      expect(notice, findsNothing);

      await capture(tester);

      expect(notice, findsOneWidget);
      expect(
        find.text('These pages are for your personal use only.'),
        findsOneWidget,
      );
      // The pages are left as they are, and the reader keeps turning them.
      expect(page(1), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await pumpUntilNoPendingFrameCallbacks(tester);
      expect(find.text('2 / 3'), findsOneWidget);

      await dismiss(tester);

      expect(notice, findsNothing);
    });

    testWidgets('the notice names the tenant the pages belong to', (
      tester,
    ) async {
      await pumpApp(
        tester,
        screenCaptures: notices,
        tenantBrand: TenantBrandController(
          tenantHost: 'localhost',
          repository: FakeTenantBrandRepository(),
        ),
      );
      await pumpUntilFound(tester, pageView);

      await capture(tester);

      expect(
        find.text(
          'These pages belong to Seed Tenant and are for your personal use '
          'only.',
        ),
        findsOneWidget,
      );
    });

    testWidgets('an episode shows the notice once, however often it is '
        'captured', (tester) async {
      await pumpApp(tester, screenCaptures: notices);
      await pumpUntilFound(tester, pageView);
      await capture(tester);
      await dismiss(tester);

      await capture(tester);
      expect(notice, findsNothing);

      // Leaving the episode and opening it again is still the same run.
      await tester.tap(find.byKey(const ValueKey('episode-next-episode')));
      await pumpUntilRouteSettled(tester, firstPageOf(nextEpisodeId));
      router.go(viewerPath);
      await pumpUntilRouteSettled(tester, firstPageOf(episodeId));
      await capture(tester);

      expect(notice, findsNothing);
    });

    testWidgets('another episode shows the notice again', (tester) async {
      await pumpApp(tester, screenCaptures: notices);
      await pumpUntilFound(tester, pageView);
      await capture(tester);
      expect(notice, findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('episode-next-episode')));
      await pumpUntilRouteSettled(tester, firstPageOf(nextEpisodeId));
      expect(notice, findsNothing);

      await capture(tester);

      expect(notice, findsOneWidget);
    });

    testWidgets('the platform keeps reporting to the viewer that replaced '
        'another', (tester) async {
      // The channel as the platform answers it: one sink, which a cancel from
      // any stream on the channel takes away.
      const channel = EventChannel('test/screen_captures');
      MockStreamHandlerEventSink? sink;
      final messenger = tester.binding.defaultBinaryMessenger
        ..setMockStreamHandler(
          channel,
          MockStreamHandler.inline(
            onListen: (_, events) {
              sink = events;
            },
            onCancel: (_) {
              sink = null;
            },
          ),
        );
      addTearDown(() => messenger.setMockStreamHandler(channel, null));
      await pumpApp(
        tester,
        screenCaptures: ScreenCaptureNotices(
          captures: PlatformScreenCaptures(channel),
        ),
      );
      await pumpUntilFound(tester, pageView);

      await tester.tap(find.byKey(const ValueKey('episode-next-episode')));
      await pumpUntilRouteSettled(tester, firstPageOf(nextEpisodeId));
      sink?.success(null);
      await pumpUntilFound(tester, notice);

      expect(notice, findsOneWidget);
    });

    testWidgets('a screenshot of any other screen shows nothing', (
      tester,
    ) async {
      router = createAppRouter(initialLocation: AppRoutes.catalog);
      await pumpApp(tester, screenCaptures: notices);
      await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

      await capture(tester);

      expect(notice, findsNothing);
      // Nothing outside the viewer listens.
      expect(captures.hasListener, isFalse);
    });

    testWidgets('a viewer on a tab left behind answers only its own '
        'screenshot', (tester) async {
      await pumpApp(tester, screenCaptures: notices);
      await pumpUntilFound(tester, pageView);

      router.go(AppRoutes.search);
      await pumpUntilFound(tester, find.byKey(const ValueKey('tab-search')));
      await capture(tester);
      router.go(viewerPath);
      await pumpUntilRouteSettled(tester, firstPageOf(episodeId));

      expect(notice, findsNothing);

      await capture(tester);

      expect(notice, findsOneWidget);
    });

    testWidgets('a viewer under its comments shows nothing', (tester) async {
      await pumpApp(
        tester,
        screenCaptures: notices,
        comments: FakeCommentRepository(),
      );
      await pumpUntilFound(tester, pageView);
      await turnToEnd(tester);
      final open = find.byKey(const ValueKey('episode-end-comments'));
      await pumpUntilFound(tester, open);
      await tester.tap(open);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-comments-empty')),
      );

      await capture(tester);
      router.pop();
      await pumpUntilRouteSettled(tester, endPanel);

      expect(notice, findsNothing);
    });

    testWidgets('a locked episode shows nothing', (tester) async {
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
      await pumpApp(tester, screenCaptures: notices);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-locked')),
      );

      await capture(tester);

      expect(notice, findsNothing);
    });
  });
}
