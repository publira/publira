import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:clock/clock.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/episode_image_client.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/api/image_cipher.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/device_key.dart';
import 'package:publira/offline/episode_downloader.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/offline/offline_catalog_repository.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/router.dart';
import 'package:publira/settings/age_rating_confirmation.dart';
import 'package:publira/tenant/tenant_brand.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/episode_eye_catch.dart';
import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/text_locale.dart';

final _series = fixtureSeries.last;
final _freeEpisode = fixtureDetail(_series).episodes.first;
final _secondEpisode = fixtureDetail(_series).episodes[1];
final _paidEpisode = fixtureDetail(_series).episodes.last;

class _FixedDeviceKey implements DeviceKeyStore {
  const _FixedDeviceKey();

  @override
  Future<Uint8List> read() async =>
      Uint8List.fromList(List<int>.generate(32, (index) => index * 5 % 256));
}

/// [OfflineLibrary] that runs every call in the root zone and knows when they
/// are done. In the test's fake zone each continuation after real file I/O
/// waits for the next frame, so one read took dozens of frames to answer.
class _RealTimeLibrary implements OfflineLibrary {
  _RealTimeLibrary(this._inner);

  final OfflineLibrary _inner;
  final _pending = <Future<void>>{};

  /// Completes once every call started so far has finished.
  Future<void> get idle => Future.wait(_pending.toList());

  Future<T> _run<T>(Future<T> Function() call) => Zone.root.run(() {
    final result = call();
    final done = result.then<void>((_) {}, onError: (_) {});
    _pending.add(done);
    unawaited(done.whenComplete(() => _pending.remove(done)));
    return result;
  });

  @override
  Stream<void> get changes => _inner.changes;

  @override
  Future<SeriesPage?> readSeriesList() => _run(_inner.readSeriesList);

  @override
  Future<void> writeSeriesList(SeriesPage page) =>
      _run(() => _inner.writeSeriesList(page));

  @override
  Future<TenantBrand?> readTenantBrand(String tenantHost) =>
      _run(() => _inner.readTenantBrand(tenantHost));

  @override
  Future<void> writeTenantBrand(String tenantHost, TenantBrand brand) =>
      _run(() => _inner.writeTenantBrand(tenantHost, brand));

  @override
  Future<SeriesDetail?> readSeriesDetail(String seriesPublicId) =>
      _run(() => _inner.readSeriesDetail(seriesPublicId));

  @override
  Future<void> writeSeriesDetail(SeriesDetail detail) =>
      _run(() => _inner.writeSeriesDetail(detail));

  @override
  Future<void> removeSeries(String seriesPublicId) =>
      _run(() => _inner.removeSeries(seriesPublicId));

  @override
  Future<SavedEpisode?> readEpisode(
    String seriesPublicId,
    String episodePublicId,
  ) => _run(() => _inner.readEpisode(seriesPublicId, episodePublicId));

  @override
  Future<void> writeEpisode(SavedEpisode episode) =>
      _run(() => _inner.writeEpisode(episode));

  @override
  Future<void> removeEpisode(String seriesPublicId, String episodePublicId) =>
      _run(() => _inner.removeEpisode(seriesPublicId, episodePublicId));

  @override
  Future<int?> readReadingPosition(
    String seriesPublicId,
    String episodePublicId, {
    required String readerId,
  }) => _run(
    () => _inner.readReadingPosition(
      seriesPublicId,
      episodePublicId,
      readerId: readerId,
    ),
  );

  @override
  Future<void> writeReadingPosition(
    String seriesPublicId,
    String episodePublicId, {
    required String readerId,
    required int pageIndex,
  }) => _run(
    () => _inner.writeReadingPosition(
      seriesPublicId,
      episodePublicId,
      readerId: readerId,
      pageIndex: pageIndex,
    ),
  );

  @override
  Future<List<UnsentProgress>> readUnsentProgress({required String readerId}) =>
      _run(() => _inner.readUnsentProgress(readerId: readerId));

  @override
  Future<void> queueUnsentProgress(UnsentProgress progress) =>
      _run(() => _inner.queueUnsentProgress(progress));

  @override
  Future<void> settleUnsentProgress(
    UnsentProgress sent, {
    bool newest = false,
  }) => _run(() => _inner.settleUnsentProgress(sent, newest: newest));

  @override
  Future<void> forgetUnsentProgress({required String readerId}) =>
      _run(() => _inner.forgetUnsentProgress(readerId: readerId));

  @override
  Future<void> forgetEpisodeProgress(
    String seriesPublicId,
    String episodePublicId, {
    required String readerId,
  }) => _run(
    () => _inner.forgetEpisodeProgress(
      seriesPublicId,
      episodePublicId,
      readerId: readerId,
    ),
  );

  @override
  Future<void> forgetAllProgress({required String readerId}) =>
      _run(() => _inner.forgetAllProgress(readerId: readerId));

  @override
  Future<void> forgetReader({required String readerId}) =>
      _run(() => _inner.forgetReader(readerId: readerId));

  @override
  Future<Set<String>> readableEpisodeIds(
    String seriesPublicId, {
    required String readerId,
    DateTime? now,
  }) => _run(
    () =>
        _inner.readableEpisodeIds(seriesPublicId, readerId: readerId, now: now),
  );

  @override
  Future<Uint8List?> readPage(String key) => _run(() => _inner.readPage(key));

  @override
  Future<void> writePage(String key, Uint8List bytes) =>
      _run(() => _inner.writePage(key, bytes));

  @override
  Future<OfflineStorage> readStorage() => _run(_inner.readStorage);

  @override
  Future<void> clear() => _run(_inner.clear);
}

Uint8List _page(int seed) => Uint8List.fromList(
  List<int>.generate(256, (index) => (index + seed) % 256),
);

void main() {
  late Directory root;
  late _RealTimeLibrary library;
  late FakeCatalogRepository origin;
  late GoRouter router;
  late List<Uri> imageRequests;
  late EpisodeDownloader downloader;

  /// Holds every image response back until it completes, so a test can look
  /// at a save while it runs.
  Completer<void>? imageGate;

  /// Answers the image request it is given the number of, counted from 1,
  /// in place of the page, when it returns a response.
  http.Response? Function(int request)? imageRefusal;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('publira-downloads-');
    library = _RealTimeLibrary(
      FileOfflineLibrary(
        tenantHost: 'harbor.test',
        keys: const _FixedDeviceKey(),
        root: () async => root,
      ),
    );
    origin = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
    imageRequests = [];
    imageGate = null;
    imageRefusal = null;
  });

  tearDown(() async {
    if (await root.exists()) {
      await root.delete(recursive: true);
    }
  });

  /// Lets the library finish in real time what the app asked of it, then draws
  /// a frame, until [condition] holds. Rounds are counted rather than timed,
  /// so a loaded machine makes each one slower instead of making it fail.
  Future<void> pumpLibraryUntilTrue(
    WidgetTester tester,
    bool Function() condition, {
    String description = 'condition',
  }) async {
    for (var round = 0; round < 200; round++) {
      await tester.runAsync(() => library.idle);
      await tester.pump(const Duration(milliseconds: 50));
      if (condition()) {
        return;
      }
    }
    fail('Gave up waiting for $description');
  }

  Future<void> pumpLibraryUntilFound(
    WidgetTester tester,
    Finder finder, {
    bool present = true,
  }) => pumpLibraryUntilTrue(
    tester,
    () => finder.evaluate().isNotEmpty == present,
    description: '$finder to be ${present ? '' : 'not '}found',
  );

  /// Opens the library's downloads from whichever tab is on screen.
  Future<void> openDownloads(WidgetTester tester) async {
    await tester.tap(find.byKey(const ValueKey('tab-library')));
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('library-tab-downloads')),
    );
    await tester.tap(find.byKey(const ValueKey('library-tab-downloads')));
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('downloads-usage')),
    );
    // The usage is drawn while the tab still slides in, where a tap on the
    // screen lands off it.
    await pumpLibraryUntilTrue(
      tester,
      () => SchedulerBinding.instance.transientCallbackCount == 0,
      description: 'the downloads tab to finish sliding in',
    );
  }

  /// Puts [episode] on the device the way reading it would have: the body
  /// filed under [ownerId], and every page it names, or the first [pages] of
  /// them for a reader who stopped partway.
  Future<void> seed(
    WidgetTester tester,
    EpisodeDetail episode, {
    String ownerId = '',
    DateTime? checkedAt,
    int? pages,
  }) async {
    await tester.runAsync(() async {
      await library.writeEpisode(
        SavedEpisode(
          detail: episode,
          ownerId: ownerId,
          checkedAt: checkedAt ?? clock.now(),
        ),
      );
      for (final (index, image)
          in episode.images.take(pages ?? episode.images.length).indexed) {
        await library.writePage(episodePageKey(image.url), _page(index));
      }
    });
  }

  EpisodeDetail body(String episodeId) =>
      fixtureEpisodes()[episodeKey(_series.id, episodeId)]!;

  Future<void> pumpApp(
    WidgetTester tester, {
    required String initialLocation,
    bool signedIn = true,
    AgeRatingConfirmationController? ageRatingConfirmation,
  }) async {
    tester.view.physicalSize = const Size(1000, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: initialLocation);
    final AuthController auth = fakeAuthController(
      session: signedIn ? fakeSession : null,
      imageRequestHeaders: fixtureImageHeaders,
    );
    final catalog = OfflineCatalogRepository(
      origin: origin,
      library: library,
      readerId: () => auth.session?.userPublicId ?? '',
      imageRequestHeaders: fixtureImageHeaders,
    );
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: auth,
        offline: library,
        ageRatingConfirmation: ageRatingConfirmation,
        downloader: downloader = EpisodeDownloader(
          catalog: catalog,
          library: library,
          readerId: () => auth.session?.userPublicId ?? '',
          openImages: (credentialOrigin) => EpisodeImageClient(
            pages: library,
            credentialOrigin: credentialOrigin,
            httpClient: MockClient((request) async {
              imageRequests.add(request.url);
              await imageGate?.future;
              return imageRefusal?.call(imageRequests.length) ??
                  http.Response.bytes(_page(imageRequests.length), 200);
            }),
          ),
        ),
      ),
    );
  }

  String usage(WidgetTester tester) => tester
      .widget<AutospacedText>(find.byKey(const ValueKey('downloads-usage')))
      .data!;

  testWidgets('the library leads to the downloads', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.catalog);
    await openDownloads(tester);
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('downloads-empty')),
    );

    expect(router.state.uri.path, AppRoutes.library);
    expect(usage(tester), '0 B of 512 MB used');
    expect(find.byKey(const ValueKey('downloads-clear')), findsNothing);
  });

  testWidgets(
    'saved episodes are listed by series with the window of a paid one',
    (tester) async {
      await seed(tester, body(_freeEpisode.id));
      await seed(
        tester,
        body(_secondEpisode.id),
        ownerId: fakeSession.userPublicId,
      );
      await seed(tester, body(_paidEpisode.id), ownerId: 'SomeoneElse01');

      await pumpApp(tester, initialLocation: AppRoutes.library);
      await openDownloads(tester);
      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('downloads-episode-${_freeEpisode.id}')),
      );

      expect(find.byKey(ValueKey('downloads-series-${_series.id}')), findsOne);
      expect(find.text(_series.title), findsOne);
      expect(
        find.byKey(ValueKey('downloads-expiry-${_freeEpisode.id}')),
        findsNothing,
      );
      expect(
        tester
            .widget<AutospacedText>(
              find.byKey(ValueKey('downloads-expiry-${_secondEpisode.id}')),
            )
            .data,
        startsWith('Readable offline until'),
      );
      // A body bought by another account is not this reader's to see.
      expect(
        find.byKey(ValueKey('downloads-episode-${_paidEpisode.id}')),
        findsNothing,
      );
      expect(usage(tester), isNot(startsWith('0 B')));
    },
  );

  testWidgets('a saved episode and its series are set in the language they '
      'were served in', (tester) async {
    final free = body(_freeEpisode.id);
    await seed(
      tester,
      EpisodeDetail(
        episode: EpisodeItem(
          id: free.episode.id,
          internalId: free.episode.internalId,
          title: free.episode.title,
          locale: 'ko',
          orderIndex: free.episode.orderIndex,
          price: free.episode.price,
        ),
        seriesId: free.seriesId,
        seriesTitle: free.seriesTitle,
        seriesLocale: 'ja',
        access: free.access,
        images: free.images,
      ),
    );

    await pumpApp(tester, initialLocation: AppRoutes.library);
    await openDownloads(tester);
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('downloads-episode-${_freeEpisode.id}')),
    );

    expect(textLocaleOf(tester, free.episode.title), const Locale('ko'));
    expect(textLocaleOf(tester, free.seriesTitle), const Locale('ja'));
  });

  /// The free episode as the device saved it, carrying [eyeCatchVariants] of
  /// its own and [seriesEyeCatchVariants] for its series.
  EpisodeDetail saved({
    List<EyeCatchVariant> eyeCatchVariants = const [],
    List<EyeCatchVariant> seriesEyeCatchVariants = const [],
  }) {
    final free = body(_freeEpisode.id);
    return EpisodeDetail(
      episode: EpisodeItem(
        id: free.episode.id,
        internalId: free.episode.internalId,
        title: free.episode.title,
        orderIndex: free.episode.orderIndex,
        price: free.episode.price,
        eyeCatchVariants: eyeCatchVariants,
      ),
      seriesId: free.seriesId,
      seriesTitle: free.seriesTitle,
      seriesEyeCatchVariants: seriesEyeCatchVariants,
      access: free.access,
      images: free.images,
    );
  }

  final cover = find.byKey(ValueKey('episode-cover-${_freeEpisode.id}'));

  testWidgets("a saved episode draws the episode's own eye-catch", (
    tester,
  ) async {
    await seed(
      tester,
      saved(
        eyeCatchVariants: episodeEyeCatch(_freeEpisode.id),
        seriesEyeCatchVariants: fixtureEyeCatchVariants,
      ),
    );

    await pumpApp(tester, initialLocation: AppRoutes.library);
    await openDownloads(tester);
    await pumpLibraryUntilFound(tester, cover);

    final request = requestOf(tester, cover);
    expect(
      request.url,
      'http://images.test/images/episode-eye-catches/${_freeEpisode.id}/landscape',
    );
    // The saved copy keeps no headers, and the tenant still travels.
    expect(request.headers, fixtureImageHeaders);
  });

  testWidgets(
    "a saved episode without artwork of its own draws the series' cover",
    (tester) async {
      await seed(
        tester,
        saved(seriesEyeCatchVariants: fixtureEyeCatchVariants),
      );

      await pumpApp(tester, initialLocation: AppRoutes.library);
      await openDownloads(tester);
      await pumpLibraryUntilFound(tester, cover);

      expect(
        requestOf(tester, cover).url,
        'http://images.test/images/series/SeedSIMGAAA1/landscape/800',
      );
    },
  );

  testWidgets('a paid episode past its offline window says so', (tester) async {
    await seed(
      tester,
      body(_secondEpisode.id),
      ownerId: fakeSession.userPublicId,
      checkedAt: clock.now().subtract(const Duration(days: 8)),
    );

    await pumpApp(tester, initialLocation: AppRoutes.library);
    await openDownloads(tester);
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('downloads-expiry-${_secondEpisode.id}')),
    );

    expect(find.textContaining('Offline reading ended'), findsOne);
  });

  testWidgets(
    'a saved episode the app no longer shows is dropped rather than opened',
    (tester) async {
      await seed(tester, body(_freeEpisode.id));
      // The tenant has since kept the work to the storefront, which the API
      // answers the app as a work it does not have.
      origin.episodes = {
        for (final entry in fixtureEpisodes().entries)
          if (entry.value.episode.id != _freeEpisode.id) entry.key: entry.value,
      };

      await pumpApp(tester, initialLocation: AppRoutes.library);
      await openDownloads(tester);
      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('downloads-episode-${_freeEpisode.id}')),
      );
      await tester.tap(
        find.byKey(ValueKey('downloads-episode-${_freeEpisode.id}')),
      );
      await pumpLibraryUntilFound(
        tester,
        find.byKey(const ValueKey('episode-not-found')),
      );

      expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);

      router.pop();
      await pumpLibraryUntilFound(
        tester,
        find.byKey(const ValueKey('downloads-empty')),
      );
      expect(usage(tester), '0 B of 512 MB used');
    },
  );

  testWidgets(
    'deleting an episode frees its bytes and takes the mark off its row',
    (tester) async {
      await seed(tester, body(_freeEpisode.id));
      await pumpApp(
        tester,
        initialLocation: AppRoutes.seriesDetailPath(_series.id),
      );
      await pumpLibraryUntilFound(
        tester,
        find.byKey(const ValueKey('episode-saved-offline')),
      );

      await openDownloads(tester);
      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('downloads-delete-${_freeEpisode.id}')),
      );
      expect(usage(tester), isNot(startsWith('0 B')));

      await tester.tap(
        find.byKey(ValueKey('downloads-delete-${_freeEpisode.id}')),
      );
      await pumpLibraryUntilFound(
        tester,
        find.byKey(const ValueKey('downloads-empty')),
      );

      expect(usage(tester), '0 B of 512 MB used');
      expect(
        find.text('“${_freeEpisode.title}” was deleted from this device.'),
        findsOne,
      );

      // The series screen is still on the home tab.
      await tester.tap(find.byKey(const ValueKey('tab-home')));
      await pumpLibraryUntilFound(
        tester,
        find.byKey(const ValueKey('episode-saved-offline')),
        present: false,
      );
      expect(
        find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
        findsOne,
      );
    },
  );

  testWidgets('clearing all empties the device once confirmed', (tester) async {
    await seed(tester, body(_freeEpisode.id));
    await seed(tester, body(_paidEpisode.id), ownerId: 'SomeoneElse01');
    await pumpApp(tester, initialLocation: AppRoutes.library);
    await openDownloads(tester);
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('downloads-clear')),
    );

    await tester.tap(find.byKey(const ValueKey('downloads-clear')));
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('downloads-clear-confirm')),
    );
    await tester.tap(find.byKey(const ValueKey('downloads-clear-confirm')));
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('downloads-empty')),
    );

    expect(usage(tester), '0 B of 512 MB used');
    final storage = await tester.runAsync(library.readStorage);
    expect(storage!.episodes, isEmpty);
  });

  testWidgets('saving an episode fetches every page and marks its row', (
    tester,
  ) async {
    final episode = body(_freeEpisode.id);
    imageGate = Completer<void>();
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );

    await tester.tap(
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-saving-offline-${_freeEpisode.id}')),
    );
    // The body is on the device before its first page is, and the row keeps
    // saying the save is still running.
    await pumpLibraryUntilTrue(
      tester,
      () => imageRequests.isNotEmpty,
      description: 'the first page to be requested',
    );
    expect(
      find.byKey(ValueKey('episode-saving-offline-${_freeEpisode.id}')),
      findsOne,
    );
    expect(find.byKey(const ValueKey('episode-saved-offline')), findsNothing);
    imageGate!.complete();
    await pumpLibraryUntilFound(
      tester,
      find.text('“${_freeEpisode.title}” is saved on this device.'),
    );

    expect(imageRequests, [
      for (final image in episode.images) aesPageUrl(image.url),
    ]);
    expect(find.byKey(const ValueKey('episode-saved-offline')), findsOne);
    final pages = await tester.runAsync(
      () => Future.wait([
        for (final image in episode.images)
          library.readPage(episodePageKey(image.url)),
      ]),
    );
    expect(pages, everyElement(isNotNull));
  });

  testWidgets('a save that finishes under the screen grows the bytes shown', (
    tester,
  ) async {
    imageGate = Completer<void>();
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await tester.tap(
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-saving-offline-${_freeEpisode.id}')),
    );

    await openDownloads(tester);
    await pumpLibraryUntilFound(
      tester,
      find.byKey(const ValueKey('downloads-usage')),
    );
    expect(usage(tester), '0 B of 512 MB used');

    imageGate!.complete();
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('downloads-episode-${_freeEpisode.id}')),
    );
    // The episode is listed as soon as its body is filed; the bytes follow
    // the pages, which is what the screen reads again once the save is done.
    await pumpLibraryUntilTrue(tester, () => !usage(tester).startsWith('0 B'));
    await pumpLibraryUntilFound(
      tester,
      find.text('“${_freeEpisode.title}” is saved on this device.'),
    );
  });

  testWidgets('a save that finishes after the app is replaced says nothing', (
    tester,
  ) async {
    imageGate = Completer<void>();
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await tester.tap(
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-saving-offline-${_freeEpisode.id}')),
    );

    // Nothing is left on screen, the messenger the save would report to
    // included.
    await tester.pumpWidget(const SizedBox());
    imageGate!.complete();
    await pumpLibraryUntilTrue(
      tester,
      () => !downloader.isSaving,
      description: 'the save to finish',
    );

    final storage = await tester.runAsync(library.readStorage);
    expect(storage!.episodes, hasLength(1));
  });

  testWidgets(
    'an episode read halfway offers its save and says it is partial',
    (tester) async {
      final episode = body(_freeEpisode.id);
      expect(episode.images.length, greaterThan(1));
      await seed(tester, episode, pages: 1);
      await pumpApp(
        tester,
        initialLocation: AppRoutes.seriesDetailPath(_series.id),
      );
      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
      );
      expect(find.byKey(const ValueKey('episode-saved-offline')), findsNothing);

      await openDownloads(tester);
      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('downloads-partial-${_freeEpisode.id}')),
      );
      expect(
        tester
            .widget<AutospacedText>(
              find.byKey(ValueKey('downloads-partial-${_freeEpisode.id}')),
            )
            .data,
        startsWith('Partly saved: 1 of ${episode.images.length} pages.'),
      );

      // The series screen is still on the home tab.
      await tester.tap(find.byKey(const ValueKey('tab-home')));
      final saveAction = find.byKey(
        ValueKey('episode-save-offline-${_freeEpisode.id}'),
      );
      await pumpLibraryUntilFound(tester, saveAction);
      final saveActionBox = tester.getRect(saveAction);
      final saveActionIcon = tester.getRect(
        find.descendant(of: saveAction, matching: find.byType(Icon)),
      );
      await tester.tap(saveAction);
      final savedMark = find.byKey(const ValueKey('episode-saved-offline'));
      await pumpLibraryUntilFound(tester, savedMark);

      // The row turns from the save action into the mark without its icon
      // moving or changing size.
      expect(tester.getRect(savedMark), saveActionBox);
      expect(
        tester.getRect(
          find.descendant(of: savedMark, matching: find.byType(Icon)),
        ),
        saveActionIcon,
      );

      // The page already on the device is not fetched again.
      expect(imageRequests, [
        for (final image in episode.images.skip(1)) aesPageUrl(image.url),
      ]);
      await openDownloads(tester);
      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('downloads-episode-${_freeEpisode.id}')),
      );
      expect(
        find.byKey(ValueKey('downloads-partial-${_freeEpisode.id}')),
        findsNothing,
      );
    },
  );

  testWidgets('a paid episode with no known access offers no save', (
    tester,
  ) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );

    expect(
      find.byKey(ValueKey('episode-save-offline-${_paidEpisode.id}')),
      findsNothing,
    );
  });

  testWidgets('a save whose page is rate limited waits out Retry-After and '
      'finishes', (tester) async {
    final episode = body(_freeEpisode.id);
    imageRefusal = (request) => request == 2
        ? http.Response('', 429, headers: {'retry-after': '2'})
        : null;
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );

    await tester.tap(
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await pumpLibraryUntilTrue(
      tester,
      () => imageRequests.length == 2,
      description: 'the second page to be refused',
    );
    await tester.pump(const Duration(milliseconds: 1900));
    expect(imageRequests, hasLength(2));
    await pumpLibraryUntilFound(
      tester,
      find.text('“${_freeEpisode.title}” is saved on this device.'),
    );

    final urls = [for (final image in episode.images) aesPageUrl(image.url)];
    expect(imageRequests, [urls[0], urls[1], ...urls.skip(1)]);
    expect(find.byKey(const ValueKey('episode-saved-offline')), findsOne);
  });

  testWidgets('a save whose page is rate limited past the bound fails', (
    tester,
  ) async {
    final wait = EpisodeDownloader.maxPageWait + const Duration(seconds: 1);
    imageRefusal = (request) => request == 2
        ? http.Response('', 429, headers: {'retry-after': '${wait.inSeconds}'})
        : null;
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );

    await tester.tap(
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await pumpLibraryUntilFound(
      tester,
      find.text('Could not save “${_freeEpisode.title}”. Try again.'),
    );

    expect(imageRequests, hasLength(2));
    expect(find.byKey(const ValueKey('episode-saved-offline')), findsNothing);
  });

  testWidgets('a save the API refuses is reported and marks nothing', (
    tester,
  ) async {
    origin.episodes = fixtureEpisodes(access: EpisodeAccess.locked);
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(_series.id),
    );
    await pumpLibraryUntilFound(
      tester,
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );

    await tester.tap(
      find.byKey(ValueKey('episode-save-offline-${_freeEpisode.id}')),
    );
    await pumpLibraryUntilFound(
      tester,
      find.text('“${_freeEpisode.title}” cannot be saved on this device.'),
    );

    expect(imageRequests, isEmpty);
    expect(find.byKey(const ValueKey('episode-saved-offline')), findsNothing);
  });

  group('a free episode of a series behind an age rating', () {
    final rated = fixtureDetail(fixtureRatedSeries);
    final freeEpisode = rated.episodes.first;

    Future<void> openRated(
      WidgetTester tester, {
      required bool signedIn,
    }) async {
      origin = FakeCatalogRepository(
        series: [fixtureRatedSeries],
        details: {fixtureRatedSeries.id: rated},
      );
      await pumpApp(
        tester,
        initialLocation: AppRoutes.seriesDetailPath(fixtureRatedSeries.id),
        signedIn: signedIn,
        ageRatingConfirmation: AgeRatingConfirmationController(
          store: MemoryAgeRatingConfirmationStore(
            confirmed: const AgeRatingConfirmation(named: SeriesAgeRating.r18),
          ),
        ),
      );
      await pumpLibraryUntilFound(
        tester,
        find.text(freeEpisode.title, skipOffstage: false),
      );
    }

    testWidgets('is offered for saving to a signed-in reader', (tester) async {
      await openRated(tester, signedIn: true);

      await pumpLibraryUntilFound(
        tester,
        find.byKey(ValueKey('episode-save-offline-${freeEpisode.id}')),
      );
    });

    testWidgets('is not offered for saving to a guest', (tester) async {
      await openRated(tester, signedIn: false);

      expect(
        find.byKey(ValueKey('episode-save-offline-${freeEpisode.id}')),
        findsNothing,
      );
    });

    testWidgets('saved by a guest fetches no page and reports it unsaved', (
      tester,
    ) async {
      origin.episodes = fixtureEpisodes(ageRating: SeriesAgeRating.r15);
      // A body another reader saved stays on the device, and is not this
      // guest's to report as saved.
      await seed(
        tester,
        fixtureEpisodes(ageRating: SeriesAgeRating.r15)[episodeKey(
          _series.id,
          _freeEpisode.id,
        )]!,
        ownerId: 'SomeoneElse01',
        pages: 0,
      );
      await pumpApp(
        tester,
        initialLocation: AppRoutes.seriesDetailPath(_series.id),
        signedIn: false,
      );

      final failure = await tester.runAsync(() async {
        try {
          await downloader.save(_series.id, _freeEpisode.id, locale: 'en');
        } on EpisodeDownloadFailure catch (failure) {
          return failure;
        }
        return null;
      });

      expect(failure?.kind, EpisodeDownloadFailureKind.notReadable);
      expect(imageRequests, isEmpty);
      final saved = await tester.runAsync(
        () => library.readEpisode(_series.id, _freeEpisode.id),
      );
      expect(saved?.ownerId, 'SomeoneElse01');
    });
  });
}
