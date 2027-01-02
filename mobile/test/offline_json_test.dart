import 'package:flutter_test/flutter_test.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/offline_json.dart';
import 'package:publira/offline/offline_library.dart';

Map<String, Object?> _index(
  Map<String, Object?> episode, {
  List<Map<String, Object?>>? series,
}) => {
  'version': offlineIndexVersion,
  'series': ?series,
  'details': const <String, Object?>{},
  'episodes': {'SeedSERSAAA1/SeedEPSDAAA1': episode},
};

/// One saved series whose covers mix a resolved URL with a relative one.
List<Map<String, Object?>> _series() => [
  {
    'id': 'SeedSERSAAA1',
    'title': 'Seed Series 001',
    'description': 'synopsis',
    'eyeCatchVariants': [
      {
        'variantType': 'portrait',
        'url': 'http://images.test/images/series/IMG/portrait/800',
        'width': 800,
        'height': 1066,
      },
      {
        'variantType': 'portrait',
        'url': 'images/series/IMG/portrait/400',
        'width': 400,
        'height': 533,
      },
    ],
  },
];

Map<String, Object?> _episode({
  required String access,
  String? ownerId = 'SeedMMBRAAA1',
  String? ageRating,
}) => {
  'ownerId': ?ownerId,
  'checkedAt': '2026-09-01T00:00:00.000Z',
  'seriesId': 'SeedSERSAAA1',
  'seriesTitle': 'Seed Series 001',
  'access': access,
  'ageRating': ?ageRating,
  'episode': const {
    'id': 'SeedEPSDAAA1',
    'title': 'Seed Episode 001-01',
    'orderIndex': 1,
    'price': 500,
  },
  'images': const <Object?>[],
};

void main() {
  test('an index written under another version is dropped whole', () {
    final decoded = OfflineIndex.fromJson({
      ..._index(_episode(access: 'free')),
      'version': offlineIndexVersion + 1,
    });

    expect(decoded, isNull);
  });

  test('an entitled record keeps the reader it was granted to', () {
    final decoded = OfflineIndex.fromJson(_index(_episode(access: 'entitled')));

    expect(decoded!.episodes.values.single.ownerId, 'SeedMMBRAAA1');
    expect(
      decoded.episodes.values.single.detail.access,
      EpisodeAccess.entitled,
    );
  });

  test('an entitled record naming no reader is dropped, not opened up', () {
    // An empty owner is what marks a free body, so reading this leniently
    // would turn a paid body into one a signed-out device may open.
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'entitled', ownerId: null)),
    );

    expect(decoded!.episodes, isEmpty);
  });

  test('a free record needs no reader', () {
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'free', ownerId: '')),
    );

    expect(decoded!.episodes.values.single.detail.access, EpisodeAccess.free);
  });

  test('a free record of a series open to all ages needs no reader', () {
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'free', ownerId: '', ageRating: 'all')),
    );

    expect(decoded!.episodes.values.single.ownerId, isEmpty);
  });

  // A rating this build does not know is read back as `unknown`, which closes
  // the body like any other restricted rating.
  for (final ageRating in ['r15', 'r18', 'unknown', 'r21']) {
    test('a free $ageRating record naming no reader is dropped', () {
      final decoded = OfflineIndex.fromJson(
        _index(_episode(access: 'free', ownerId: '', ageRating: ageRating)),
      );

      expect(decoded!.episodes, isEmpty);
    });

    test('a free $ageRating record keeps the reader it was saved for', () {
      final decoded = OfflineIndex.fromJson(
        _index(_episode(access: 'free', ageRating: ageRating)),
      );

      final saved = decoded!.episodes.values.single;
      expect(saved.ownerId, 'SeedMMBRAAA1');
      expect(isRestrictedAgeRating(saved.detail.ageRating), isTrue);
    });
  }

  test('why an entitled record opens survives the round trip', () {
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: 'SeedMMBRAAA1',
          checkedAt: DateTime.utc(2026, 9, 1),
          detail: const EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 500,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            access: EpisodeAccess.entitled,
            entitlementSource: EpisodeEntitlementSource.creator,
            images: [],
          ),
        ),
      },
    ).toJson();

    final decoded = OfflineIndex.fromJson(written);

    expect(
      decoded!.episodes.values.single.detail.entitlementSource,
      EpisodeEntitlementSource.creator,
    );
  });

  test('when the grant ends survives the round trip', () {
    final expiresAt = DateTime.utc(2026, 9, 4, 12);
    final freeUntil = DateTime.utc(2026, 9, 7, 14, 59);
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: 'SeedMMBRAAA1',
          checkedAt: DateTime.utc(2026, 9, 1),
          expiresAt: expiresAt,
          detail: EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 500,
              freeUntil: freeUntil,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            access: EpisodeAccess.entitled,
            entitlementSource: EpisodeEntitlementSource.accessTicket,
            images: const [],
          ),
        ),
      },
    ).toJson();

    final saved = OfflineIndex.fromJson(written)!.episodes.values.single;

    expect(saved.expiresAt, expiresAt);
    expect(saved.detail.episode.freeUntil?.toUtc(), freeUntil);
    // The end of the episode says until when the reader's own grant lasts.
    expect(saved.detail.entitlementEndsAt?.toUtc(), expiresAt);
  });

  test('what an episode is rented for survives the round trip', () {
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: 'SeedMMBRAAA1',
          checkedAt: DateTime.utc(2026, 9, 1),
          detail: const EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 500,
              rentalPrice: 200,
              rentalPeriodHours: 48,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            access: EpisodeAccess.entitled,
            entitlementSource: EpisodeEntitlementSource.purchase,
            images: [],
          ),
        ),
      },
    ).toJson();

    final episode = OfflineIndex.fromJson(
      written,
    )!.episodes.values.single.detail.episode;

    expect(episode.rentalPrice, 200);
    expect(episode.rentalPeriodHours, 48);
  });

  test('a record saved before grants had an end names none', () {
    final saved = OfflineIndex.fromJson(
      _index(_episode(access: 'entitled')),
    )!.episodes.values.single;

    expect(saved.expiresAt, isNull);
    expect(saved.detail.episode.freeUntil, isNull);
  });

  test('an entitled record saved before its source was saved names none', () {
    final decoded = OfflineIndex.fromJson(_index(_episode(access: 'entitled')));

    final detail = decoded!.episodes.values.single.detail;
    expect(detail.access, EpisodeAccess.entitled);
    expect(detail.entitlementSource, EpisodeEntitlementSource.unspecified);
  });

  test('a record with an access this build cannot read is unknown', () {
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'EPISODE_ACCESS_SOMETHING_NEW')),
    );

    final saved = decoded!.episodes.values.single;
    expect(saved.ownerId, 'SeedMMBRAAA1');
    expect(saved.detail.access, EpisodeAccess.unknown);
  });

  test('a cover rendition this build cannot address is dropped', () {
    // A cover is written down already resolved against the image base, so a
    // relative reference names no server to ask.
    final decoded = OfflineIndex.fromJson(
      _index(
        _episode(access: 'free', ownerId: ''),
        series: _series(),
      ),
    );

    final variants = decoded!.series!.single.eyeCatchVariants;
    expect(variants, hasLength(1));
    expect(
      variants.single.url.toString(),
      'http://images.test/images/series/IMG/portrait/800',
    );
  });

  test('the credits of a saved series survive the round trip', () {
    final written = OfflineIndex(
      series: const [
        SeriesItem(
          id: 'SeedSERSAAA1',
          title: 'Seed Series 001',
          description: 'synopsis',
          creators: [
            SeriesCreator(
              id: 'SeedCRTRAAA1',
              name: 'Seed Author 001',
              roleName: 'Story',
            ),
            SeriesCreator(id: 'SeedCRTRAAA2', name: 'Seed Author 002'),
          ],
        ),
      ],
    ).toJson();

    final decoded = OfflineIndex.fromJson(written);

    final creators = decoded!.series!.single.creators;
    expect(creators.map((creator) => creator.name), [
      'Seed Author 001',
      'Seed Author 002',
    ]);
    expect(creators.first.id, 'SeedCRTRAAA1');
    expect(creators.map((creator) => creator.roleName), ['Story', '']);
  });

  test('the label of a saved series survives the round trip', () {
    final written = OfflineIndex(
      series: const [
        SeriesItem(
          id: 'SeedSERSAAA1',
          title: 'Seed Series 001',
          description: 'synopsis',
          labelId: 'SeedLABLAAA1',
          labelName: 'Seed Label 01',
        ),
      ],
    ).toJson();

    final series = OfflineIndex.fromJson(written)!.series!.single;

    expect(series.labelId, 'SeedLABLAAA1');
    expect(series.labelName, 'Seed Label 01');
  });

  test('the locale a saved series was served in survives the round trip', () {
    final written = OfflineIndex(
      series: const [
        SeriesItem(
          id: 'SeedSERSAAA1',
          title: 'Seed Series 001',
          description: 'synopsis',
          locale: 'ja',
        ),
      ],
    ).toJson();

    expect(OfflineIndex.fromJson(written)!.series!.single.locale, 'ja');
  });

  test('the locale a saved episode, its series, and its neighbour were served '
      'in survive the round trip', () {
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          detail: const EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Episode 1',
              locale: 'ja',
              orderIndex: 1,
              price: 0,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            seriesLocale: 'ko',
            access: EpisodeAccess.free,
            images: [],
            nextEpisode: EpisodeNeighbor(
              id: 'SeedEPSDAAA2',
              title: 'Episode 2',
              locale: 'en',
              orderIndex: 2,
              price: 0,
              isFree: true,
            ),
          ),
          ownerId: '',
          checkedAt: DateTime.utc(2026, 10, 17),
        ),
      },
    ).toJson();

    final detail = OfflineIndex.fromJson(
      written,
    )!.episodes.values.single.detail;

    expect(detail.episode.locale, 'ja');
    expect(detail.seriesLocale, 'ko');
    expect(detail.nextEpisode!.locale, 'en');
  });

  test("the eye-catch of a saved series screen's episodes survives the round "
      'trip', () {
    final variant = EyeCatchVariant(
      variantType: 'landscape',
      url: Uri.parse(
        'http://images.test/images/episode-eye-catches/IMG/landscape/800',
      ),
      width: 800,
      height: 450,
    );
    final written = OfflineIndex(
      details: {
        'SeedSERSAAA1': SeriesDetail(
          series: const SeriesItem(
            id: 'SeedSERSAAA1',
            title: 'Seed Series 001',
            description: 'synopsis',
          ),
          episodes: [
            const EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Episode 1',
              orderIndex: 1,
              price: 0,
            ),
            EpisodeItem(
              id: 'SeedEPSDAAA2',
              title: 'Episode 2',
              orderIndex: 2,
              price: 0,
              eyeCatchVariants: [variant],
            ),
          ],
        ),
      },
    ).toJson();

    final episodes = OfflineIndex.fromJson(
      written,
    )!.details['SeedSERSAAA1']!.episodes;

    expect(episodes.first.eyeCatchVariants, isEmpty);
    final saved = episodes.last.eyeCatchVariants.single;
    expect(saved.variantType, 'landscape');
    expect(saved.url, variant.url);
    expect((saved.width, saved.height), (800, 450));
  });

  test('an episode saved before its eye-catch was kept carries none', () {
    final decoded = OfflineIndex.fromJson(_index(_episode(access: 'free')));

    expect(
      decoded!.episodes.values.single.detail.episode.eyeCatchVariants,
      isEmpty,
    );
  });

  test('the eye-catches of a saved episode and its series survive the round '
      'trip', () {
    EyeCatchVariant variant(String path) => EyeCatchVariant(
      variantType: 'landscape',
      url: Uri.parse('http://images.test/images/$path/IMG/landscape/800'),
      width: 800,
      height: 450,
    );
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: '',
          checkedAt: DateTime.utc(2026, 9, 1),
          detail: EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 0,
              eyeCatchVariants: [variant('episode-eye-catches')],
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            seriesEyeCatchVariants: [variant('series')],
            access: EpisodeAccess.free,
            images: const [],
          ),
        ),
      },
    ).toJson();

    final detail = OfflineIndex.fromJson(
      written,
    )!.episodes.values.single.detail;

    expect(
      detail.episode.eyeCatchVariants.single.url,
      variant('episode-eye-catches').url,
    );
    final series = detail.seriesEyeCatchVariants.single;
    expect(series.variantType, 'landscape');
    expect(series.url, variant('series').url);
    expect((series.width, series.height), (800, 450));
  });

  test("a body saved before its series' eye-catch was kept carries none", () {
    final decoded = OfflineIndex.fromJson(_index(_episode(access: 'free')));

    expect(
      decoded!.episodes.values.single.detail.seriesEyeCatchVariants,
      isEmpty,
    );
  });

  test('a series saved before its locale was kept names none', () {
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'free'), series: _series()),
    );

    expect(decoded!.series!.single.locale, isEmpty);
  });

  test('a label saved before its id was kept is named without one', () {
    final decoded = OfflineIndex.fromJson(
      _index(
        _episode(access: 'free'),
        series: [
          {..._series().single, 'labelName': 'Seed Label 01'},
        ],
      ),
    );

    final series = decoded!.series!.single;
    expect(series.labelName, 'Seed Label 01');
    expect(series.labelId, isEmpty);
  });

  test('the credits of a saved episode survive the round trip', () {
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: '',
          checkedAt: DateTime.utc(2026, 9, 1),
          detail: const EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 0,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            access: EpisodeAccess.free,
            images: [],
            creators: [
              SeriesCreator(
                id: 'SeedCRTRAAA4',
                name: 'Guest Artist',
                roleName: 'Art',
              ),
            ],
          ),
        ),
      },
    ).toJson();

    final decoded = OfflineIndex.fromJson(written);

    final creator = decoded!.episodes.values.single.detail.creators.single;
    expect(creator.id, 'SeedCRTRAAA4');
    expect(creator.name, 'Guest Artist');
    expect(creator.roleName, 'Art');
  });

  test('the layout of a saved episode survives the round trip', () {
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: '',
          checkedAt: DateTime.utc(2026, 9, 1),
          detail: const EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 0,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            access: EpisodeAccess.free,
            images: [],
            readingDirection: ReadingDirection.ltr,
            spreadStartIndex: 0,
          ),
        ),
      },
    ).toJson();

    final decoded = OfflineIndex.fromJson(written);

    final detail = decoded!.episodes.values.single.detail;
    expect(detail.readingDirection, ReadingDirection.ltr);
    expect(detail.spreadStartIndex, 0);
  });

  test(
    'a body saved before layout was saved reads as it was laid out then',
    () {
      final decoded = OfflineIndex.fromJson(
        _index(_episode(access: 'free', ownerId: '')),
      );

      final detail = decoded!.episodes.values.single.detail;
      expect(detail.readingDirection, ReadingDirection.rtl);
      expect(detail.spreadStartIndex, 1);
    },
  );

  test('a negative spread start is read as the cover standing alone', () {
    final decoded = OfflineIndex.fromJson(
      _index({
        ..._episode(access: 'free', ownerId: ''),
        'spreadStartIndex': -2,
      }),
    );

    expect(decoded!.episodes.values.single.detail.spreadStartIndex, 1);
  });

  test('a credit saved before roles were saved reads without a role', () {
    final decoded = OfflineIndex.fromJson(
      _index(
        _episode(access: 'free', ownerId: ''),
        series: [
          {
            'id': 'SeedSERSAAA1',
            'title': 'Seed Series 001',
            'description': 'synopsis',
            'creators': [
              {'id': 'SeedCRTRAAA1', 'name': 'Seed Author 001'},
            ],
          },
        ],
      ),
    );

    final creator = decoded!.series!.single.creators.single;
    expect(creator.name, 'Seed Author 001');
    expect(creator.roleName, isEmpty);
  });

  test('the classification of a saved series survives the round trip', () {
    final written = OfflineIndex(
      series: const [
        SeriesItem(
          id: 'SeedSERSAAA1',
          title: 'Seed Series 001',
          description: 'synopsis',
          status: SeriesStatus.ongoing,
          scheduleWeekdays: [1, 4],
          ageRating: SeriesAgeRating.r15,
          genres: [
            SeriesGenre(id: 'SeedGENRAAA1', name: 'Fantasy', locale: 'en'),
          ],
          tags: [SeriesTag(slug: 'time-travel', name: 'Time travel')],
        ),
      ],
    ).toJson();

    final decoded = OfflineIndex.fromJson(written);
    final series = decoded!.series!.single;

    expect(series.status, SeriesStatus.ongoing);
    expect(series.scheduleWeekdays, [1, 4]);
    expect(series.ageRating, SeriesAgeRating.r15);
    expect(series.genres.single.name, 'Fantasy');
    expect(series.genres.single.id, 'SeedGENRAAA1');
    expect(series.genres.single.locale, 'en');
    expect(series.tags.single.slug, 'time-travel');
    expect(series.tags.single.name, 'Time travel');
  });

  test('a genre saved before its locale was kept is read with none', () {
    final decoded = OfflineIndex.fromJson(
      _index(
        _episode(access: 'free', ownerId: ''),
        series: [
          {
            ..._series().single,
            'genres': [
              {'id': 'SeedGENRAAA1', 'name': 'Fantasy'},
            ],
          },
        ],
      ),
    );

    final genre = decoded!.series!.single.genres.single;
    expect(genre.name, 'Fantasy');
    expect(genre.locale, isEmpty);
    expect(genre.textLocale, isNull);
  });

  test('an unrecognized stored age rating is read as unknown', () {
    final decoded = OfflineIndex.fromJson(
      _index(
        _episode(access: 'free', ownerId: ''),
        series: [
          {
            'id': 'SeedSERSAAA1',
            'title': 'Seed Series 001',
            'description': 'synopsis',
            'ageRating': 'r20',
          },
        ],
      ),
    );

    expect(decoded!.series!.single.ageRating, SeriesAgeRating.unknown);
  });

  test(
    'a series saved before this build carries no credits or classification',
    () {
      // Files written by an earlier build hold no `creators` or classification,
      // and they are read rather than dropped: the series shows none until it
      // is loaded again.
      final decoded = OfflineIndex.fromJson(
        _index(
          _episode(access: 'free', ownerId: ''),
          series: _series(),
        ),
      );

      expect(decoded!.series!.single.creators, isEmpty);
      expect(decoded.series!.single.status, isNull);
      expect(decoded.series!.single.genres, isEmpty);
      expect(decoded.series!.single.tags, isEmpty);
      expect(decoded.series!.single.ageRating, isNull);
    },
  );

  test('the episodes either side of a saved body survive the round trip', () {
    final written = OfflineIndex(
      episodes: {
        'SeedSERSAAA1/SeedEPSDAAA1': SavedEpisode(
          ownerId: '',
          checkedAt: DateTime.utc(2026, 9, 1),
          detail: const EpisodeDetail(
            episode: EpisodeItem(
              id: 'SeedEPSDAAA1',
              title: 'Seed Episode 001-02',
              orderIndex: 2,
              price: 0,
            ),
            seriesId: 'SeedSERSAAA1',
            seriesTitle: 'Seed Series 001',
            access: EpisodeAccess.free,
            images: [],
            previousEpisode: EpisodeNeighbor(
              id: 'SeedEPSDAAA0',
              title: 'Seed Episode 001-01',
              orderIndex: 1,
              price: 0,
              isFree: true,
            ),
            nextEpisode: EpisodeNeighbor(
              id: 'SeedEPSDAAA2',
              title: 'Seed Episode 001-03',
              orderIndex: 3,
              price: 500,
              isFree: false,
              purchaseSurface: EpisodePurchaseSurface.web,
            ),
          ),
        ),
      },
    ).toJson();

    final decoded = OfflineIndex.fromJson(written);

    final detail = decoded!.episodes.values.single.detail;
    expect(detail.previousEpisode!.id, 'SeedEPSDAAA0');
    expect(detail.previousEpisode!.purchaseSurface, EpisodePurchaseSurface.all);
    expect(detail.nextEpisode!.title, 'Seed Episode 001-03');
    expect(detail.nextEpisode!.price, 500);
    expect(detail.nextEpisode!.purchaseSurface, EpisodePurchaseSurface.web);
    expect(detail.nextEpisode!.isFree, isFalse);
  });

  test('a saved body at the end of its series carries no next episode', () {
    // A neighbour that is not there is written as no key at all, which is what
    // a body at either end of its series is saved as.
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'free', ownerId: '')),
    );

    final detail = decoded!.episodes.values.single.detail;
    expect(detail.previousEpisode, isNull);
    expect(detail.nextEpisode, isNull);
  });

  test('a neighbour naming no episode is dropped', () {
    // There is nothing to open behind a neighbour with no public id, so the
    // body is read as one with no episode on that side rather than offering
    // something that goes nowhere.
    final decoded = OfflineIndex.fromJson(
      _index({
        ..._episode(access: 'free', ownerId: ''),
        'nextEpisode': const {'title': 'Seed Episode 001-02', 'orderIndex': 2},
      }),
    );

    expect(decoded!.episodes.values.single.detail.nextEpisode, isNull);
  });

  test('a reading position survives the round trip', () {
    final written = readingPositionsToJson({
      'SeedSERSAAA1/SeedEPSDAAA1': const SavedReadingPosition(
        readerId: 'SeedMMBRAAA1',
        pageIndex: 11,
      ),
    });

    final decoded = readingPositionsFromJson(written);

    final position = decoded['SeedSERSAAA1/SeedEPSDAAA1']!;
    expect(position.readerId, 'SeedMMBRAAA1');
    expect(position.pageIndex, 11);
  });

  test('a position naming no reader is dropped', () {
    // A position belongs to the member who left it, so one that names nobody
    // is not a page to answer whoever is holding the phone with.
    final decoded = readingPositionsFromJson({
      'version': offlineIndexVersion,
      'positions': const {
        'SeedSERSAAA1/SeedEPSDAAA1': {'readerId': '', 'pageIndex': 11},
      },
    });

    expect(decoded, isEmpty);
  });

  test('a position file written under another version is dropped whole', () {
    final decoded = OfflineIndex.fromJson(
      _index(_episode(access: 'free', ownerId: '')),
    );
    final positions = readingPositionsFromJson({
      'version': offlineIndexVersion - 1,
      'positions': const {
        'SeedSERSAAA1/SeedEPSDAAA1': {
          'readerId': 'SeedMMBRAAA1',
          'pageIndex': 11,
        },
      },
    });

    expect(decoded!.episodes, hasLength(1));
    expect(decoded.positions, isEmpty);
    expect(positions, isEmpty);
  });

  group('unsent progress', () {
    const sendable = <String, Object?>{
      'readerId': 'SeedMMBRAAA1',
      'episodeId': 'SeedEPSDAAA1',
      'episodeInternalId': 'internal-SeedEPSDAAA1',
      'seriesId': 'SeedSERSAAA1',
      'pageIndex': 3,
      'finished': false,
    };

    Map<String, UnsentProgress> read(List<Object?> rows) =>
        OfflineIndex.fromJson({
          'version': offlineIndexVersion,
          'unsent': rows,
        })!.unsent;

    for (final (name, row) in <(String, Object?)>[
      ('that is not an object', 'SeedMMBRAAA1/SeedEPSDAAA1'),
      ('naming no reader', {...sendable, 'readerId': ''}),
      ('naming no episode', {...sendable, 'episodeId': ''}),
      ('naming no internal episode id', {...sendable, 'episodeInternalId': ''}),
      ('with a page but no series', {...sendable, 'seriesId': ''}),
      ('with neither a page nor a finish', {...sendable, 'pageIndex': null}),
      ('with only a negative page', {...sendable, 'pageIndex': -1}),
      (
        'with only a page that is not a number',
        {...sendable, 'pageIndex': '3'},
      ),
    ]) {
      test('a row $name is dropped, and the row after it is kept', () {
        final unsent = read([
          row,
          {...sendable, 'episodeId': 'SeedEPSDAAA2'},
        ]);

        expect(unsent.keys, ['SeedMMBRAAA1/SeedEPSDAAA2']);
        expect(unsent.values.single.pageIndex, 3);
      });
    }

    test('a finish beside a negative page is kept without the page', () {
      final progress = read([
        {...sendable, 'pageIndex': -1, 'finished': true},
      ]).values.single;

      expect(progress.pageIndex, isNull);
      expect(progress.finished, isTrue);
    });

    test('a finish needs no series', () {
      final progress = read([
        {...sendable, 'seriesId': '', 'pageIndex': null, 'finished': true},
      ]).values.single;

      expect(progress.seriesId, isEmpty);
      expect(progress.finished, isTrue);
    });
  });
}
