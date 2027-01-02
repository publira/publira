import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/offline_catalog_repository.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/wait_free/wait_free_repository.dart';

import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_wait_free.dart';

const _seriesId = 'SeedSERSAAA1';
const _episodeId = 'SeedEPSDAAA1';
const _reader = 'SeedMMBRAAA1';
const _seriesInternalId = 'internal-$_seriesId';
const _episodeInternalId = 'internal-$_episodeId';

/// What this build sends with a cover request, which is configuration rather
/// than anything the device saved.
const _imageHeaders = {'x-forwarded-host': 'localhost'};

/// A cover as the API resolved it, which the device keeps but the headers do
/// not travel with.
final _coverVariant = EyeCatchVariant(
  variantType: 'portrait',
  url: Uri.parse('http://images.test/images/series/IMG/portrait/800'),
  width: 800,
  height: 1066,
);

const _network = CatalogFailure(CatalogFailureKind.network);
const _unexpected = CatalogFailure(CatalogFailureKind.unexpected);

final _checkedAt = DateTime.utc(2026, 9);

/// A paid page as the API hands it over: the media token that reads it sits in
/// the query, and the reader's bearer travels beside it.
final _pageUrl = Uri.parse(
  'http://images.test/media/$_episodeId-1?t=media-token',
);

EpisodeDetail _detail({
  EpisodeAccess access = EpisodeAccess.free,
  EpisodeEntitlementSource entitlementSource =
      EpisodeEntitlementSource.unspecified,
  Map<String, String> headers = const {'authorization': 'Bearer reader-token'},
  ReadingDirection readingDirection = ReadingDirection.rtl,
  int spreadStartIndex = 1,
  int price = 0,
  DateTime? freeUntil,
  DateTime? entitlementEndsAt,
  SeriesAgeRating? ageRating,
}) {
  return EpisodeDetail(
    episode: EpisodeItem(
      id: _episodeId,
      internalId: _episodeInternalId,
      title: 'Seed Episode 001-01',
      orderIndex: 1,
      price: price,
      freeUntil: freeUntil,
    ),
    seriesId: _seriesId,
    seriesInternalId: _seriesInternalId,
    seriesTitle: 'Seed Series 001',
    access: access,
    entitlementSource: entitlementSource,
    entitlementEndsAt: entitlementEndsAt,
    nextEpisode: const EpisodeNeighbor(
      id: 'SeedEPSDAAA2',
      title: 'Seed Episode 001-02',
      orderIndex: 2,
      price: 500,
      isFree: false,
    ),
    images: [
      EpisodeImageItem(
        id: '$_episodeId-page-1',
        url: _pageUrl,
        displayOrder: 1,
        width: 800,
        height: 1200,
      ),
    ],
    imageRequestHeaders: headers,
    readingDirection: readingDirection,
    spreadStartIndex: spreadStartIndex,
    ageRating: ageRating,
  );
}

SeriesDetail _seriesDetail() {
  return SeriesDetail(
    series: SeriesItem(
      id: _seriesId,
      title: 'Seed Series 001',
      description: 'synopsis',
      eyeCatchVariants: [_coverVariant],
      imageRequestHeaders: _imageHeaders,
    ),
    episodes: const [
      EpisodeItem(
        id: _episodeId,
        title: 'Seed Episode 001-01',
        orderIndex: 1,
        price: 0,
      ),
    ],
  );
}

void main() {
  late FakeCatalogRepository origin;
  late InMemoryOfflineLibrary library;
  late String readerId;
  late DateTime now;
  late FakeWaitFreeRepository waitFree;

  setUp(() {
    origin = FakeCatalogRepository(
      series: [
        SeriesItem(
          id: _seriesId,
          title: 'Seed Series 001',
          description: '',
          eyeCatchVariants: [_coverVariant],
          imageRequestHeaders: _imageHeaders,
        ),
      ],
      details: {_seriesId: _seriesDetail()},
      episodes: {episodeKey(_seriesId, _episodeId): _detail()},
    );
    library = InMemoryOfflineLibrary();
    readerId = '';
    now = _checkedAt;
    waitFree = FakeWaitFreeRepository();
  });

  OfflineCatalogRepository build() {
    return OfflineCatalogRepository(
      origin: origin,
      library: library,
      readerId: () => readerId,
      imageRequestHeaders: _imageHeaders,
      now: () => now,
      waitFree: waitFree,
    );
  }

  Future<CatalogFailureKind> failureOf(Future<Object?> Function() read) async {
    try {
      await read();
    } on CatalogFailure catch (failure) {
      return failure.kind;
    }
    fail('expected the read to fail');
  }

  group('reads in two languages answering out of order', () {
    SeriesDetail titled(String title, String locale) {
      final detail = _seriesDetail();
      return SeriesDetail(
        series: SeriesItem(
          id: _seriesId,
          title: title,
          description: detail.series.description,
          locale: locale,
        ),
        episodes: detail.episodes,
      );
    }

    test('keep the series the newer read answered', () async {
      final catalog = build();
      final older = Completer<void>();
      origin.localeGates['ja'] = older;

      final first = catalog.getSeries(_seriesId, locale: 'ja');
      origin.details = {_seriesId: titled('Newer', 'en')};
      await catalog.getSeries(_seriesId, locale: 'en');
      origin.details = {_seriesId: titled('Older', 'ja')};
      older.complete();
      await first;

      final saved = await library.readSeriesDetail(_seriesId);
      expect(saved!.series.title, 'Newer');
      expect(saved.series.locale, 'en');
    });

    test('keep the catalog the newer read answered', () async {
      final catalog = build();
      final older = Completer<void>();
      origin.localeGates['ja'] = older;

      final first = catalog.listSeries(locale: 'ja');
      origin.series = [titled('Newer', 'en').series];
      await catalog.listSeries(locale: 'en');
      origin.series = [titled('Older', 'ja').series];
      older.complete();
      await first;

      expect(library.series!.series.single.title, 'Newer');
    });

    test(
      'still take a body away when the newer read could not reach the API',
      () async {
        final catalog = build();
        await catalog.getEpisode(_seriesId, _episodeId, locale: 'en');
        expect(await library.readEpisode(_seriesId, _episodeId), isNotNull);
        final older = Completer<void>();
        origin.localeGates['ja'] = older;
        final key = episodeKey(_seriesId, _episodeId);
        final saved = origin.episodes[key]!;

        final first = catalog.getEpisode(_seriesId, _episodeId, locale: 'ja');
        origin.episodeError = _network;
        await catalog.getEpisode(_seriesId, _episodeId, locale: 'en');
        origin.episodeError = null;
        origin.episodes[key] = EpisodeDetail(
          episode: saved.episode,
          seriesId: saved.seriesId,
          seriesTitle: saved.seriesTitle,
          access: EpisodeAccess.locked,
          images: const [],
        );
        older.complete();
        await first;

        expect(await library.readEpisode(_seriesId, _episodeId), isNull);
      },
    );

    test(
      'still drop a series when the newer read could not reach the API',
      () async {
        final catalog = build();
        await catalog.getSeries(_seriesId, locale: 'en');
        final older = Completer<void>();
        origin.localeGates['ja'] = older;

        final first = catalog.getSeries(_seriesId, locale: 'ja');
        origin.detailError = _network;
        await catalog.getSeries(_seriesId, locale: 'en');
        origin.detailError = null;
        origin.details = {};
        older.complete();
        await first;

        expect(await library.readSeriesDetail(_seriesId), isNull);
      },
    );

    test('keep the episode the newer read answered', () async {
      final catalog = build();
      final older = Completer<void>();
      origin.localeGates['ja'] = older;
      final key = episodeKey(_seriesId, _episodeId);
      EpisodeDetail titledEpisode(String title) {
        final detail = _detail();
        return EpisodeDetail(
          episode: EpisodeItem(
            id: _episodeId,
            title: title,
            orderIndex: 1,
            price: 0,
          ),
          seriesId: detail.seriesId,
          seriesTitle: detail.seriesTitle,
          access: detail.access,
          images: detail.images,
        );
      }

      final first = catalog.getEpisode(_seriesId, _episodeId, locale: 'ja');
      origin.episodes[key] = titledEpisode('Newer');
      await catalog.getEpisode(_seriesId, _episodeId, locale: 'en');
      origin.episodes[key] = titledEpisode('Older');
      older.complete();
      await first;

      final saved = await library.readEpisode(_seriesId, _episodeId);
      expect(saved!.detail.episode.title, 'Newer');
    });
  });

  test('listSeries keeps the catalog the API answered', () async {
    await build().listSeries(locale: 'en');

    expect(library.series!.series, hasLength(1));
    expect(library.series!.series.single.id, _seriesId);
  });

  test(
    'listSeries answers from the device when the API is unreachable',
    () async {
      await build().listSeries(locale: 'en');
      origin.listError = _network;

      final page = await build().listSeries(locale: 'en');

      expect(page.series.single.id, _seriesId);
    },
  );

  test(
    'listSeries reports an unreachable API the device cannot cover',
    () async {
      origin.listError = _network;

      expect(
        await failureOf(() => build().listSeries(locale: 'en')),
        CatalogFailureKind.notSaved,
      );
    },
  );

  test('a catalog read off the device can still address its covers', () async {
    await build().listSeries(locale: 'en');
    origin.listError = _network;

    // A failed catalog call is not a failed cover request: the saved catalog
    // has to come back with the headers a cover request needs.
    final page = await build().listSeries(locale: 'en');

    expect(page.series.single.eyeCatchVariants.single.url, _coverVariant.url);
    expect(page.series.single.imageRequestHeaders, _imageHeaders);
  });

  test('a series read off the device can still address its cover', () async {
    await build().getSeries(_seriesId, locale: 'en');
    origin.detailError = _network;

    final detail = await build().getSeries(_seriesId, locale: 'en');

    expect(detail!.series.eyeCatchVariants.single.url, _coverVariant.url);
    expect(detail.series.imageRequestHeaders, _imageHeaders);
    expect(detail.episodes.single.id, _episodeId);
  });

  test('the catalog kept on the device carries its next token', () async {
    origin
      ..series = fixtureCatalog(3)
      ..seriesPageSize = 2;

    final page = await build().listSeries(locale: 'en');

    expect(library.series!.series, hasLength(2));
    expect(page.nextToken, isNotEmpty);
    expect(library.series!.nextToken, page.nextToken);
  });

  test('a page under the first one does not replace the saved one', () async {
    origin
      ..series = fixtureCatalog(3)
      ..seriesPageSize = 2;
    final catalog = build();
    final first = await catalog.listSeries(locale: 'en');

    await catalog.listSeries(token: first.nextToken, locale: 'en');

    // The device keeps the page a launch without a network opens on, which is
    // the first one however far the reader scrolled past it.
    expect(library.series!.series, hasLength(2));
    expect(library.series!.series.first.id, first.series.first.id);
  });

  test('the saved catalog comes back with the page left to read', () async {
    origin
      ..series = fixtureCatalog(3)
      ..seriesPageSize = 2;
    final saved = await build().listSeries(locale: 'en');
    origin.listError = _network;

    final page = await build().listSeries(locale: 'en');

    expect(page.series, hasLength(2));
    expect(page.nextToken, saved.nextToken);
  });

  test('a page under the saved one is reported, not answered', () async {
    origin
      ..series = fixtureCatalog(3)
      ..seriesPageSize = 2;
    final saved = await build().listSeries(locale: 'en');
    origin.listMoreError = _network;

    // The device holds the first page and nothing under it, so scrolling past
    // it reaches the API or nothing at all.
    expect(
      await failureOf(
        () => build().listSeries(token: saved.nextToken, locale: 'en'),
      ),
      CatalogFailureKind.network,
    );
  });

  test('listSeries does not cover a failure that is not the network', () async {
    await build().listSeries(locale: 'en');
    origin.listError = _unexpected;

    expect(
      await failureOf(() => build().listSeries(locale: 'en')),
      CatalogFailureKind.unexpected,
    );
  });

  test(
    'getSeries answers from the device when the API is unreachable',
    () async {
      await build().getSeries(_seriesId, locale: 'en');
      origin.detailError = _network;

      final detail = await build().getSeries(_seriesId, locale: 'en');

      expect(detail?.series.id, _seriesId);
      expect(detail?.episodes, hasLength(1));
    },
  );

  test('getSeries drops a series the API no longer has', () async {
    await build().getSeries(_seriesId, locale: 'en');
    origin.details = const {};

    expect(await build().getSeries(_seriesId, locale: 'en'), isNull);
    expect(library.details, isEmpty);
  });

  test('a series the API drops takes its saved episodes with it', () async {
    await build().getSeries(_seriesId, locale: 'en');
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');
    origin.details = const {};

    expect(await build().getSeries(_seriesId, locale: 'en'), isNull);
    expect(library.details, isEmpty);
    expect(library.episodes, isEmpty);
  });

  test('a free body is kept without an owner', () async {
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    final saved = library.episodes.values.single;
    expect(saved.ownerId, isEmpty);
    expect(saved.checkedAt, _checkedAt);
  });

  group('a free body of a series behind an age rating', () {
    const otherReader = 'SeedMMBRAAA2';

    void answerRated(SeriesAgeRating ageRating) {
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(ageRating: ageRating),
      };
    }

    for (final ageRating in [
      SeriesAgeRating.r15,
      SeriesAgeRating.r18,
      SeriesAgeRating.unknown,
    ]) {
      test(
        'rated ${ageRating.name} is kept for the reader who read it',
        () async {
          readerId = _reader;
          answerRated(ageRating);

          await build().getEpisode(_seriesId, _episodeId, locale: 'en');

          final saved = library.episodes.values.single;
          expect(saved.ownerId, _reader);
          expect(
            offlineReadableUntil(saved),
            _checkedAt.add(offlineGracePeriod),
          );
        },
      );

      test('rated ${ageRating.name} is not kept for a guest', () async {
        answerRated(ageRating);

        await build().getEpisode(_seriesId, _episodeId, locale: 'en');

        expect(library.episodes, isEmpty);
      });
    }

    test('a series open to all ages is still kept without an owner', () async {
      readerId = _reader;
      answerRated(SeriesAgeRating.all);

      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      expect(library.episodes.values.single.ownerId, isEmpty);
    });

    test('opens without the API for the reader who read it', () async {
      readerId = _reader;
      answerRated(SeriesAgeRating.r18);
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');
      origin.episodeError = _network;

      final detail = await build().getEpisode(
        _seriesId,
        _episodeId,
        locale: 'en',
      );

      expect(detail?.access, EpisodeAccess.free);
      expect(detail?.ageRating, SeriesAgeRating.r18);
    });

    for (final (name, reader) in [
      ('a guest', ''),
      ('another reader', otherReader),
    ]) {
      test('stays closed without the API to $name', () async {
        readerId = _reader;
        answerRated(SeriesAgeRating.r18);
        await build().getEpisode(_seriesId, _episodeId, locale: 'en');
        origin.episodeError = _network;

        readerId = reader;

        expect(
          await failureOf(
            () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
          ),
          CatalogFailureKind.notSaved,
        );
        expect(library.episodes.values.single.ownerId, _reader);
      });
    }

    test('closes once the grace window has passed', () async {
      readerId = _reader;
      answerRated(SeriesAgeRating.r18);
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');
      origin.episodeError = _network;

      now = _checkedAt.add(offlineGracePeriod + const Duration(seconds: 1));

      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.saveExpired,
      );
      expect(library.episodes, isEmpty);
    });

    test('read by a guest takes an ownerless copy off the device', () async {
      // A copy saved without an owner, as a build that did not bind a rated
      // body to its reader left it.
      await library.writeEpisode(
        SavedEpisode(
          detail: _detail(headers: const {}, ageRating: SeriesAgeRating.r18),
          ownerId: '',
          checkedAt: _checkedAt,
        ),
      );
      answerRated(SeriesAgeRating.r18);

      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      expect(library.episodes, isEmpty);
    });

    test('read by a guest leaves the copy saved for a reader', () async {
      readerId = _reader;
      answerRated(SeriesAgeRating.r18);
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      readerId = '';
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      expect(library.episodes.values.single.ownerId, _reader);
    });
  });

  test('an entitled body is kept for the reader it was granted to', () async {
    readerId = _reader;
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
      ),
    };

    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(library.episodes.values.single.ownerId, _reader);
  });

  test(
    'an entitled body stays with the reader who fetched it when another signs '
    'in before it arrives',
    () async {
      readerId = _reader;
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
        ),
      };

      final read = build().getEpisode(_seriesId, _episodeId, locale: 'en');
      readerId = 'SeedMMBRAAA2';
      await read;

      expect(library.episodes.values.single.ownerId, _reader);
    },
  );

  test('an entitled body with nobody signed in is not kept', () async {
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
      ),
    };

    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(library.episodes, isEmpty);
  });

  test('a saved body carries no credential to the device', () async {
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    final saved = library.episodes.values.single;
    expect(saved.detail.imageRequestHeaders, isEmpty);
    expect(saved.detail.images.single.url.hasQuery, isFalse);
    expect(
      saved.detail.images.single.url.toString(),
      isNot(contains('media-token')),
    );
  });

  test('a saved body keeps the layout it was saved with', () async {
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        readingDirection: ReadingDirection.ltr,
        spreadStartIndex: 0,
      ),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');
    origin.episodeError = _network;

    final detail = await build().getEpisode(
      _seriesId,
      _episodeId,
      locale: 'en',
    );

    expect(detail!.readingDirection, ReadingDirection.ltr);
    expect(detail.spreadStartIndex, 0);
  });

  test('a saved body keeps the episode after it', () async {
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');
    origin.episodeError = _network;

    final detail = await build().getEpisode(
      _seriesId,
      _episodeId,
      locale: 'en',
    );

    // The offer at the end of a body read without a network is the same one
    // the API made when the body was saved.
    expect(detail!.nextEpisode!.id, 'SeedEPSDAAA2');
    expect(detail.nextEpisode!.price, 500);
  });

  test('a body that came back locked is taken off the device', () async {
    readerId = _reader;
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
      ),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(access: EpisodeAccess.locked),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(library.episodes, isEmpty);
  });

  test(
    'a body withheld over the reader\'s age is taken off the device',
    () async {
      readerId = _reader;
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.ageRestricted,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      expect(library.episodes, isEmpty);
    },
  );

  group('a body saved for another reader survives', () {
    const otherReader = 'SeedMMBRAAA2';

    Future<void> saveForReader() async {
      readerId = _reader;
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');
    }

    for (final (name, reader) in [
      ('a guest', ''),
      ('another reader', otherReader),
    ]) {
      for (final access in [
        EpisodeAccess.locked,
        EpisodeAccess.ageRestricted,
      ]) {
        test('the episode read by $name and answered ${access.name}', () async {
          await saveForReader();

          readerId = reader;
          origin.episodes = {
            episodeKey(_seriesId, _episodeId): _detail(access: access),
          };
          await build().getEpisode(_seriesId, _episodeId, locale: 'en');

          expect(library.episodes.values.single.ownerId, _reader);

          // The reader it was saved for opens it again without a network.
          readerId = _reader;
          origin.episodeError = _network;
          final detail = await build().getEpisode(
            _seriesId,
            _episodeId,
            locale: 'en',
          );
          expect(detail?.access, EpisodeAccess.entitled);
        });
      }
    }
  });

  test(
    'a free body that came back locked to a guest is taken off the device',
    () async {
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.locked,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      expect(library.episodes, isEmpty);
    },
  );

  test('a body the API no longer has is taken off the device', () async {
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');
    origin.episodes = const {};

    expect(
      await build().getEpisode(_seriesId, _episodeId, locale: 'en'),
      isNull,
    );
    expect(library.episodes, isEmpty);
  });

  test('a saved free body opens without the API', () async {
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');
    origin.episodeError = _network;

    final detail = await build().getEpisode(
      _seriesId,
      _episodeId,
      locale: 'en',
    );

    expect(detail?.episode.id, _episodeId);
    expect(detail?.images, hasLength(1));
  });

  test(
    'a saved entitled body opens for the reader it was granted to',
    () async {
      readerId = _reader;
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
          entitlementSource: EpisodeEntitlementSource.creator,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');
      origin.episodeError = _network;

      final detail = await build().getEpisode(
        _seriesId,
        _episodeId,
        locale: 'en',
      );

      expect(detail?.access, EpisodeAccess.entitled);
      // The author is still told why the body opens without a network.
      expect(detail?.entitlementSource, EpisodeEntitlementSource.creator);
    },
  );

  test(
    'a saved entitled body stays closed once the reader signs out',
    () async {
      readerId = _reader;
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      origin.episodeError = _network;
      readerId = '';

      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.notSaved,
      );
    },
  );

  for (final access in [
    EpisodeAccess.locked,
    EpisodeAccess.ageRestricted,
    EpisodeAccess.unknown,
  ]) {
    test('a saved body whose access is ${access.name} stays closed to its own '
        'reader and is dropped', () async {
      readerId = _reader;
      await library.writeEpisode(
        SavedEpisode(
          detail: _detail(access: access, headers: const {}),
          ownerId: _reader,
          checkedAt: _checkedAt,
        ),
      );
      origin.episodeError = _network;

      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.saveExpired,
      );
      expect(library.episodes, isEmpty);
    });
  }

  test(
    'a saved body outliving its offline window is reported and dropped',
    () async {
      readerId = _reader;
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      origin.episodeError = _network;
      now = _checkedAt.add(offlineGracePeriod + const Duration(seconds: 1));

      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.saveExpired,
      );
      expect(library.episodes, isEmpty);
    },
  );

  test(
    'a body a wait-for-free ticket opened closes offline with the ticket',
    () async {
      readerId = _reader;
      final expiresAt = _checkedAt.add(const Duration(days: 3));
      waitFree.state = WaitFreeTicketState(
        nextAvailableAt: _checkedAt.add(const Duration(hours: 23)),
        openTickets: [
          WaitFreeTicket(episodeId: _episodeInternalId, expiresAt: expiresAt),
        ],
      );
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.entitled,
          entitlementSource: EpisodeEntitlementSource.accessTicket,
          price: 500,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      expect(waitFree.stateReads, [_seriesInternalId]);
      final saved = library.episodes.values.single;
      expect(saved.expiresAt, expiresAt);
      expect(offlineReadableUntil(saved), expiresAt);

      origin.episodeError = _network;
      now = expiresAt.subtract(const Duration(seconds: 1));
      expect(
        (await build().getEpisode(
          _seriesId,
          _episodeId,
          locale: 'en',
        ))?.episode.id,
        _episodeId,
      );

      // Well inside the grace window, which the ticket was never going to
      // last.
      now = expiresAt;
      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.saveExpired,
      );
      expect(library.episodes, isEmpty);
    },
  );

  test('a ticket the reader\'s wait-for-free tickets do not list keeps the '
      'offline window', () async {
    readerId = _reader;
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.accessTicket,
        price: 500,
      ),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    final saved = library.episodes.values.single;
    expect(saved.expiresAt, isNull);
    expect(offlineReadableUntil(saved), _checkedAt.add(offlineGracePeriod));
  });

  test('a wait-for-free ticket that closes while its end is asked takes the '
      'body off the device', () async {
    readerId = _reader;
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.accessTicket,
        price: 500,
      ),
    };
    // The ticket closes after the body was read and before the reader's
    // open tickets are listed, so the list no longer names it.
    waitFree.onStateRead = () {
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          access: EpisodeAccess.locked,
          price: 500,
        ),
      };
    };

    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(library.episodes, isEmpty);
  });

  test('a bought body never asks after a ticket', () async {
    readerId = _reader;
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.purchase,
        price: 500,
      ),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(waitFree.stateReads, isEmpty);
    expect(library.episodes.values.single.expiresAt, isNull);
  });

  test('a rented body closes offline when the rental ends', () async {
    readerId = _reader;
    final rentalEndsAt = _checkedAt.add(const Duration(days: 2));
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.purchase,
        entitlementEndsAt: rentalEndsAt,
        price: 500,
      ),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(waitFree.stateReads, isEmpty);
    final saved = library.episodes.values.single;
    expect(saved.ownerId, _reader);
    expect(saved.expiresAt, rentalEndsAt);
    expect(offlineReadableUntil(saved), rentalEndsAt);

    origin.episodeError = _network;
    now = rentalEndsAt.subtract(const Duration(seconds: 1));
    expect(
      (await build().getEpisode(
        _seriesId,
        _episodeId,
        locale: 'en',
      ))?.episode.id,
      _episodeId,
    );

    // Well inside the grace window, which the rental was never going to last.
    now = rentalEndsAt.add(const Duration(seconds: 1));
    expect(
      await failureOf(
        () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
      ),
      CatalogFailureKind.saveExpired,
    );
    expect(library.episodes, isEmpty);
  });

  test('a ticket whose end the read names is not looked up', () async {
    readerId = _reader;
    final expiresAt = _checkedAt.add(const Duration(days: 3));
    origin.episodes = {
      episodeKey(_seriesId, _episodeId): _detail(
        access: EpisodeAccess.entitled,
        entitlementSource: EpisodeEntitlementSource.accessTicket,
        entitlementEndsAt: expiresAt,
        price: 500,
      ),
    };
    await build().getEpisode(_seriesId, _episodeId, locale: 'en');

    expect(waitFree.stateReads, isEmpty);
    expect(library.episodes.values.single.expiresAt, expiresAt);
  });

  test(
    'a priced episode read inside a free window closes offline with it',
    () async {
      final freeUntil = _checkedAt.add(const Duration(days: 2));
      origin.episodes = {
        episodeKey(_seriesId, _episodeId): _detail(
          price: 500,
          freeUntil: freeUntil,
        ),
      };
      await build().getEpisode(_seriesId, _episodeId, locale: 'en');

      final saved = library.episodes.values.single;
      expect(saved.ownerId, isEmpty);
      expect(offlineReadableUntil(saved), freeUntil);

      origin.episodeError = _network;
      // Saved by a guest and opened by a reader who has since signed in: a
      // free body is anyone's, and so is the end of its window.
      readerId = _reader;
      now = freeUntil;
      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.saveExpired,
      );
      expect(library.episodes, isEmpty);
    },
  );

  test(
    'an unreachable API over a body nothing saved reports notSaved',
    () async {
      origin.episodeError = _network;

      expect(
        await failureOf(
          () => build().getEpisode(_seriesId, _episodeId, locale: 'en'),
        ),
        CatalogFailureKind.notSaved,
      );
    },
  );

  test('the position the API holds is what the reader resumes at', () async {
    readerId = _reader;
    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      3,
      episodeInternalId: 'internal-$_episodeId',
    );
    // What the reader left on another device, which is what a position saved
    // on the website looks like from here.
    origin.readingPositions = {episodeKey(_seriesId, _episodeId): 11};

    expect(
      await build().getReadingPosition(
        _seriesId,
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      ),
      11,
    );
    // And the device is brought up to date with it, so the next launch
    // without a network resumes there too.
    expect(
      await library.readReadingPosition(
        _seriesId,
        _episodeId,
        readerId: _reader,
      ),
      11,
    );
  });

  test('a page turned with the API gone is answered from the device', () async {
    readerId = _reader;
    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      3,
      episodeInternalId: 'internal-$_episodeId',
    );
    origin.readingPositionError = _network;

    expect(
      await build().getReadingPosition(
        _seriesId,
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      ),
      3,
    );
  });

  test(
    'a position only the device holds is not overruled by silence',
    () async {
      readerId = _reader;
      await build().saveReadingPosition(
        _seriesId,
        _episodeId,
        3,
        episodeInternalId: 'internal-$_episodeId',
      );

      // The API knows of no position in this episode, which says nothing about
      // the page the reader turned to while it was unreachable.
      expect(
        await build().getReadingPosition(
          _seriesId,
          _episodeId,
          episodeInternalId: 'internal-$_episodeId',
        ),
        3,
      );
    },
  );

  test('a recorded page reaches the API as well as the device', () async {
    readerId = _reader;

    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      3,
      episodeInternalId: 'internal-$_episodeId',
    );

    expect(origin.readingPositions[episodeKey(_seriesId, _episodeId)], 3);
  });

  test('a page recorded with the API gone stays on the device', () async {
    readerId = _reader;
    origin.readingPositionError = _network;

    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      3,
      episodeInternalId: 'internal-$_episodeId',
    );

    expect(
      await library.readReadingPosition(
        _seriesId,
        _episodeId,
        readerId: _reader,
      ),
      3,
    );
  });

  test('an unexpected failure recording a page is reported', () async {
    readerId = _reader;
    origin.readingPositionError = _unexpected;

    expect(
      await failureOf(
        () => build().saveReadingPosition(
          _seriesId,
          _episodeId,
          3,
          episodeInternalId: 'internal-$_episodeId',
        ),
      ),
      CatalogFailureKind.unexpected,
    );
  });

  test('a guest has no position, and records none', () async {
    readerId = _reader;
    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      3,
      episodeInternalId: 'internal-$_episodeId',
    );

    readerId = '';
    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      7,
      episodeInternalId: 'internal-$_episodeId',
    );

    expect(
      await build().getReadingPosition(
        _seriesId,
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      ),
      isNull,
    );
    expect(
      await library.readReadingPosition(
        _seriesId,
        _episodeId,
        readerId: _reader,
      ),
      3,
    );
  });

  group('the reading history', () {
    /// Stops on a page the API takes, then on one it cannot, in two episodes.
    Future<void> readTwoEpisodes() async {
      readerId = _reader;
      for (final episodeId in [_episodeId, 'another-episode']) {
        origin.readingPositionError = null;
        await build().saveReadingPosition(
          _seriesId,
          episodeId,
          3,
          episodeInternalId: 'internal-$episodeId',
        );
        origin.readingPositionError = _network;
        await build().saveReadingPosition(
          _seriesId,
          episodeId,
          5,
          episodeInternalId: 'internal-$episodeId',
        );
      }
      origin.readingPositionError = null;
    }

    Future<int?> resumed(String episodeId) => build().getReadingPosition(
      _seriesId,
      episodeId,
      episodeInternalId: 'internal-$episodeId',
    );

    Future<Iterable<String>> unsent() async =>
        (await library.readUnsentProgress(
          readerId: _reader,
        )).map((progress) => progress.episodeId);

    test('an episode removed is not resumed or recorded again', () async {
      await readTwoEpisodes();

      await build().removeFromReadingHistory(
        _seriesId,
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );
      await pumpEventQueue();

      expect(await resumed(_episodeId), isNull);
      expect(await resumed('another-episode'), 5);
      expect(origin.readingPositions, {
        episodeKey(_seriesId, 'another-episode'): 5,
      });
    });

    test('a history cleared leaves nothing to resume or send', () async {
      await readTwoEpisodes();

      await build().clearReadingHistory();
      await pumpEventQueue();

      expect(await resumed(_episodeId), isNull);
      expect(await resumed('another-episode'), isNull);
      expect(await unsent(), isEmpty);
      expect(origin.readingPositions, isEmpty);
    });

    test(
      'a removal the API did not take leaves the device as it was',
      () async {
        await readTwoEpisodes();
        origin.historyRemovalError = _network;

        expect(
          await failureOf(
            () => build().removeFromReadingHistory(
              _seriesId,
              _episodeId,
              episodeInternalId: 'internal-$_episodeId',
            ),
          ),
          CatalogFailureKind.network,
        );
        expect(
          await failureOf(() => build().clearReadingHistory()),
          CatalogFailureKind.network,
        );

        expect(await unsent(), [_episodeId, 'another-episode']);
        expect(
          await library.readReadingPosition(
            _seriesId,
            _episodeId,
            readerId: _reader,
          ),
          5,
        );
      },
    );

    Future<void> save(OfflineCatalogRepository catalog) =>
        catalog.saveReadingPosition(
          _seriesId,
          _episodeId,
          3,
          episodeInternalId: 'internal-$_episodeId',
        );

    /// Clears the history while [underWay] is held by [gate], and expects
    /// nothing of it to be left on the device or at the API.
    Future<void> expectClearedAfter(
      OfflineCatalogRepository catalog,
      Future<void> underWay,
      Completer<void> gate,
    ) async {
      final clearing = catalog.clearReadingHistory();
      await pumpEventQueue();
      gate.complete();
      await underWay;
      await clearing;
      await pumpEventQueue();

      expect(origin.readingPositions, isEmpty);
      expect(library.positions, isEmpty);
      expect(await unsent(), isEmpty);
    }

    test('a page on its way when it is cleared does not outlive it', () async {
      readerId = _reader;
      final catalog = build();
      final gate = origin.readingPositionSaveGate = Completer<void>();
      final saving = save(catalog);
      await pumpEventQueue();

      await expectClearedAfter(catalog, saving, gate);
    });

    test('a page the device is still writing does not outlive it', () async {
      readerId = _reader;
      final catalog = build();
      final gate = library.progressWriteGate = Completer<void>();

      await expectClearedAfter(catalog, save(catalog), gate);
    });

    test('a page about to be queued does not outlive it', () async {
      readerId = _reader;
      final catalog = build();
      origin.readingPositionError = _network;
      final saving = save(catalog);
      final gate = library.progressWriteGate = Completer<void>();
      await pumpEventQueue();

      await expectClearedAfter(catalog, saving, gate);
    });

    test('a position being read does not outlive it', () async {
      readerId = _reader;
      final catalog = build();
      await save(catalog);
      final gate = origin.readingPositionAnswerGate = Completer<void>();
      final reading = catalog.getReadingPosition(
        _seriesId,
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );
      await pumpEventQueue();

      await expectClearedAfter(catalog, reading, gate);
    });

    test('a reader signed in before its turn keeps their own', () async {
      readerId = _reader;
      final catalog = build();
      final gate = origin.readingPositionSaveGate = Completer<void>();
      final saving = catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        3,
        episodeInternalId: 'internal-$_episodeId',
      );
      await pumpEventQueue();
      final clearing = failureOf(catalog.clearReadingHistory);
      readerId = 'SeedMMBRAAA2';
      gate.complete();
      await saving;

      expect(await clearing, CatalogFailureKind.sessionExpired);
      expect(origin.readingPositions, hasLength(1));
    });
  });

  test('a second reader on the device resumes nowhere', () async {
    readerId = _reader;
    await build().saveReadingPosition(
      _seriesId,
      _episodeId,
      3,
      episodeInternalId: 'internal-$_episodeId',
    );

    readerId = 'SeedMMBRAAA2';
    origin.readingPositionError = _network;

    expect(
      await build().getReadingPosition(
        _seriesId,
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      ),
      isNull,
    );
  });

  test('the continue-reading row is answered by the API alone', () async {
    origin.recentSeries = [
      RecentSeriesItem(
        series: origin.series.single,
        episode: _seriesDetail().episodes.single,
      ),
    ];

    final items = (await build().listRecentSeries(
      limit: 10,
      locale: 'en',
    )).series;

    expect(items.single.episode.id, _episodeId);
    expect(origin.recentSeriesLimits, [10]);
  });

  test('the new-arrivals shelf does not replace the saved catalog', () async {
    final catalog = build();
    await catalog.listSeries(locale: 'en');
    origin.newestSeries = const [
      SeriesItem(
        id: 'series-kitchen',
        title: 'The Little Kitchen',
        description: '',
      ),
    ];

    final shelf = await catalog.listNewestSeries(limit: 10, locale: 'en');

    expect(shelf.single.id, 'series-kitchen');
    expect(origin.newestSeriesLimits, [10]);
    // The device still holds the catalog page rather than the few rows the
    // shelf asked for.
    expect((await library.readSeriesList())!.series.single.id, _seriesId);
  });

  test(
    'a shelf the API cannot answer is not answered from the device',
    () async {
      final catalog = build();
      await catalog.listSeries(locale: 'en');
      origin
        ..newestSeriesError = _network
        ..rankedSeriesError = _network;

      await expectLater(
        catalog.listNewestSeries(limit: 10, locale: 'en'),
        throwsA(_network),
      );
      await expectLater(
        catalog.listRankedSeries(
          limit: 10,
          period: RankingPeriod.weekly,
          ageRating: SeriesAgeRating.all,
          locale: 'en',
        ),
        throwsA(_network),
      );
    },
  );

  test('a search is answered by the API alone', () async {
    final catalog = build();
    await catalog.listSeries(locale: 'en');
    origin.searchResults = const [
      SeriesItem(
        id: 'series-kitchen',
        title: 'The Little Kitchen',
        description: '',
      ),
    ];

    final results = await catalog.searchSeries(query: 'Kitchen', locale: 'en');

    expect(results.series.single.id, 'series-kitchen');
    expect(origin.searchRequests.single.query, 'Kitchen');
    // The results are another read over the catalog, so they do not replace
    // the page the device keeps for reading without a network.
    expect((await library.readSeriesList())!.series.single.id, _seriesId);
  });

  test(
    'a search the API cannot answer is not answered from the device',
    () async {
      final catalog = build();
      origin.searchError = _network;

      await expectLater(
        catalog.searchSeries(query: 'Seed', locale: 'en'),
        throwsA(_network),
      );
    },
  );

  test('the ranking is answered by the API alone', () async {
    origin.rankedSeries = [
      RankedSeriesItem(rank: 1, series: origin.series.single),
    ];

    final ranked = await build().listRankedSeries(
      limit: 10,
      period: RankingPeriod.weekly,
      ageRating: SeriesAgeRating.all,
      token: '0',
      locale: 'en',
    );

    expect(ranked.rankedSeries.single.rank, 1);
    expect(origin.rankedSeriesPeriods, [RankingPeriod.weekly]);
    expect(origin.rankedSeriesAgeRatings, [SeriesAgeRating.all]);
    expect(origin.rankedSeriesRequests.single.token, '0');
  });

  test("a genre's ranking is answered by the API alone", () async {
    origin.genreRankedSeries = {
      'SeedGENRAAA1': [RankedSeriesItem(rank: 2, series: origin.series.single)],
    };

    final ranked = await build().listRankedSeries(
      limit: 10,
      period: RankingPeriod.weekly,
      ageRating: SeriesAgeRating.all,
      genreId: 'SeedGENRAAA1',
      locale: 'en',
    );

    expect(ranked.rankedSeries.single.rank, 2);
    expect(origin.rankedSeriesGenres, ['SeedGENRAAA1']);
  });
}
