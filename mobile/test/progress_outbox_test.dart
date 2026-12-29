import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/error_details.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/offline/offline_catalog_repository.dart';
import 'package:publira/offline/offline_library.dart';

import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';

const _seriesId = 'SeedSERSAAA1';
const _episodeId = 'SeedEPSDAAA1';
const _reader = 'SeedMMBRAAA1';
const _otherReader = 'SeedMMBRAAA2';
const _otherEpisodeId = 'SeedEPSDAAA2';

const _network = CatalogFailure(CatalogFailureKind.network);
const _unexpected = CatalogFailure(CatalogFailureKind.unexpected);
const _refused = CatalogFailure(CatalogFailureKind.unexpected, refused: true);
const _sessionExpired = CatalogFailure(CatalogFailureKind.sessionExpired);
const _rateLimited = CatalogFailure(CatalogFailureKind.rateLimited);
const _tenantSuspended = CatalogFailure(
  CatalogFailureKind.unexpected,
  reasons: [tenantSuspendedReason],
);

/// [FakeCatalogRepository] whose position sends can be held open, so a test
/// can queue a page while one is on its way.
class _GatedCatalog extends FakeCatalogRepository {
  Completer<void>? positionGate;

  /// The page [positionGate] holds back, or `null` to hold back every page.
  int? gatedPage;

  /// Every page sent, in the order the sends reached the API.
  final List<int> pagesSent = [];

  /// Episodes [markEpisodeAsRead] fails for with [markReadError], so one entry
  /// can fail while the others go through.
  Set<String>? markReadFailsFor;

  @override
  Future<void> saveReadingPosition(
    String seriesPublicId,
    String episodePublicId,
    int pageIndex, {
    required String episodeInternalId,
  }) async {
    final gate = positionGate;
    if (gate != null && (gatedPage == null || gatedPage == pageIndex)) {
      await gate.future;
    }
    if (readingPositionError == null) {
      pagesSent.add(pageIndex);
    }
    return super.saveReadingPosition(
      seriesPublicId,
      episodePublicId,
      pageIndex,
      episodeInternalId: episodeInternalId,
    );
  }

  @override
  Future<void> markEpisodeAsRead(
    String episodePublicId, {
    required String episodeInternalId,
  }) {
    final failsFor = markReadFailsFor;
    if (failsFor != null && !failsFor.contains(episodePublicId)) {
      markedRead.add(episodePublicId);
      return Future<void>.value();
    }
    return super.markEpisodeAsRead(
      episodePublicId,
      episodeInternalId: episodeInternalId,
    );
  }
}

void main() {
  group('unsent progress', () {
    const queued = UnsentProgress(
      readerId: _reader,
      episodeId: _episodeId,
      episodeInternalId: 'internal-$_episodeId',
      seriesId: _seriesId,
      pageIndex: 2,
    );

    test('a later page replaces the queued one, and a finish stays', () {
      final merged = queued
          .mergedWith(
            const UnsentProgress(
              readerId: _reader,
              episodeId: _episodeId,
              episodeInternalId: 'internal-$_episodeId',
              finished: true,
            ),
          )
          .mergedWith(
            const UnsentProgress(
              readerId: _reader,
              episodeId: _episodeId,
              episodeInternalId: 'internal-$_episodeId',
              seriesId: _seriesId,
              pageIndex: 5,
            ),
          );

      expect(merged.pageIndex, 5);
      expect(merged.seriesId, _seriesId);
      expect(merged.finished, isTrue);
    });

    test('a page sent before a newer one was queued leaves the newer one', () {
      final left = queued
          .mergedWith(
            const UnsentProgress(
              readerId: _reader,
              episodeId: _episodeId,
              episodeInternalId: 'internal-$_episodeId',
              seriesId: _seriesId,
              pageIndex: 4,
            ),
          )
          .settledBy(queued);

      expect(left.pageIndex, 4);
      expect(left.isEmpty, isFalse);
    });

    test('the newest page sent drops whichever page is queued', () {
      final left = queued.settledBy(
        const UnsentProgress(
          readerId: _reader,
          episodeId: _episodeId,
          episodeInternalId: 'internal-$_episodeId',
          seriesId: _seriesId,
          pageIndex: 7,
        ),
        newest: true,
      );

      expect(left.isEmpty, isTrue);
    });
  });

  group('the outbox', () {
    late _GatedCatalog origin;
    late InMemoryOfflineLibrary library;
    late String readerId;

    setUp(() {
      origin = _GatedCatalog();
      library = InMemoryOfflineLibrary();
      readerId = _reader;
    });

    OfflineCatalogRepository build() {
      return OfflineCatalogRepository(
        origin: origin,
        library: library,
        readerId: () => readerId,
        imageRequestHeaders: const {},
      );
    }

    /// The episodes [_reader] has progress queued for, in the order queued.
    Future<List<String>> queuedEpisodes() async {
      final unsent = await library.readUnsentProgress(readerId: _reader);
      return [for (final progress in unsent) progress.episodeId];
    }

    /// Queues page 1 of [_episodeId], then page 2 of [_otherEpisodeId].
    Future<void> queueTwoPages(OfflineCatalogRepository catalog) async {
      origin.readingPositionError = _network;
      await catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        1,
        episodeInternalId: 'internal-$_episodeId',
      );
      await catalog.saveReadingPosition(
        _seriesId,
        _otherEpisodeId,
        2,
        episodeInternalId: 'internal-$_otherEpisodeId',
      );
      origin.readingPositionError = null;
    }

    test('a finish made with the API gone is kept, not reported', () async {
      origin.markReadError = _network;

      await build().markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );

      expect(await library.readUnsentProgress(readerId: _reader), [
        isA<UnsentProgress>()
            .having((p) => p.episodeId, 'episodeId', _episodeId)
            .having((p) => p.finished, 'finished', isTrue),
      ]);
    });

    test('a finish is sent once the API is back, then dropped', () async {
      final catalog = build();
      origin.markReadError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.markReadError = null;
      await catalog.outbox.flush();

      expect(origin.markedRead, [_episodeId, _episodeId]);
      expect(await library.readUnsentProgress(readerId: _reader), isEmpty);
    });

    test('only the last page turned to with the API gone is sent', () async {
      final catalog = build();
      origin.readingPositionError = _network;
      await catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        1,
        episodeInternalId: 'internal-$_episodeId',
      );
      await catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        2,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.readingPositionError = null;
      await catalog.outbox.flush();

      expect(origin.readingPositions, {episodeKey(_seriesId, _episodeId): 2});
      expect(await library.readUnsentProgress(readerId: _reader), isEmpty);
    });

    test('a read the API answers sends what was queued', () async {
      final catalog = build();
      origin.markReadError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.markReadError = null;
      await catalog.listSeries(locale: 'en');
      await pumpEventQueue();

      expect(origin.markedRead, [_episodeId, _episodeId]);
    });

    for (final (reason, failure) in [
      ('a lost connection', _network),
      ('an ended session', _sessionExpired),
      ('a rate limit', _rateLimited),
    ]) {
      test('$reason ends the flush and keeps every entry', () async {
        final catalog = build();
        origin.markReadError = _network;
        await catalog.markEpisodeAsRead(
          _episodeId,
          episodeInternalId: 'internal-$_episodeId',
        );
        await catalog.markEpisodeAsRead(
          _otherEpisodeId,
          episodeInternalId: 'internal-$_otherEpisodeId',
        );
        origin.markedRead.clear();

        // The second entry would go through, so only the flush ending can
        // keep it queued.
        origin
          ..markReadError = failure
          ..markReadFailsFor = {_episodeId};
        await catalog.outbox.flush();

        expect(origin.markedRead, [_episodeId]);
        expect(await queuedEpisodes(), [_episodeId, _otherEpisodeId]);
      });
    }

    test('an error that is no API failure ends the flush', () async {
      final catalog = build();
      await queueTwoPages(catalog);

      final gate = origin.positionGate = Completer<void>();
      origin.gatedPage = 1;
      final flushed = catalog.outbox.flush();
      await pumpEventQueue();
      gate.completeError(StateError('broken'));
      await flushed;

      expect(origin.pagesSent, isEmpty);
      expect(await queuedEpisodes(), [_episodeId, _otherEpisodeId]);
    });

    test('a suspended tenant keeps the queue until it is resumed', () async {
      final catalog = build();
      origin
        ..markReadError = _network
        ..readingPositionError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );
      await catalog.markEpisodeAsRead(
        _otherEpisodeId,
        episodeInternalId: 'internal-$_otherEpisodeId',
      );
      await catalog.saveReadingPosition(
        _seriesId,
        _otherEpisodeId,
        3,
        episodeInternalId: 'internal-$_otherEpisodeId',
      );

      origin
        ..markReadError = _tenantSuspended
        ..readingPositionError = _tenantSuspended;
      await catalog.outbox.flush();

      // The first refusal ends the flush, so nothing behind it is asked.
      expect(origin.markedRead, [_episodeId, _otherEpisodeId, _episodeId]);
      expect(await library.readUnsentProgress(readerId: _reader), hasLength(2));

      origin
        ..markReadError = null
        ..readingPositionError = null;
      await catalog.outbox.flush();

      expect(origin.markedRead.skip(3), [_episodeId, _otherEpisodeId]);
      expect(origin.readingPositions, {
        episodeKey(_seriesId, _otherEpisodeId): 3,
      });
      expect(await library.readUnsentProgress(readerId: _reader), isEmpty);
    });

    test('a send the API refuses is dropped', () async {
      final catalog = build();
      origin.markReadError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.markReadError = _refused;
      await catalog.outbox.flush();

      expect(await library.readUnsentProgress(readerId: _reader), isEmpty);
    });

    test('a server fault keeps the entry and lets the next one go', () async {
      final catalog = build();
      origin.markReadError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );
      await catalog.markEpisodeAsRead(
        _otherEpisodeId,
        episodeInternalId: 'internal-$_otherEpisodeId',
      );

      origin
        ..markReadError = _unexpected
        ..markReadFailsFor = {_episodeId};
      await catalog.outbox.flush();

      expect(origin.markedRead.last, _otherEpisodeId);
      expect(await library.readUnsentProgress(readerId: _reader), [
        isA<UnsentProgress>().having(
          (p) => p.episodeId,
          'episodeId',
          _episodeId,
        ),
      ]);
    });

    test('an episode opens on the page still queued, not the API\'s', () async {
      final catalog = build();
      origin.readingPositions = {episodeKey(_seriesId, _episodeId): 3};
      origin.readingPositionError = _network;
      await catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        10,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.readingPositionError = null;

      expect(
        await catalog.getReadingPosition(
          _seriesId,
          _episodeId,
          episodeInternalId: 'internal-$_episodeId',
        ),
        10,
      );
    });

    test(
      'a page the viewer sends waits for the older one being replayed',
      () async {
        final catalog = build();
        origin.readingPositionError = _network;
        await catalog.saveReadingPosition(
          _seriesId,
          _episodeId,
          1,
          episodeInternalId: 'internal-$_episodeId',
        );
        origin.readingPositionError = null;

        final gate = origin.positionGate = Completer<void>();
        origin.gatedPage = 1;
        final flushed = catalog.outbox.flush();
        await pumpEventQueue();
        final live = catalog.saveReadingPosition(
          _seriesId,
          _episodeId,
          2,
          episodeInternalId: 'internal-$_episodeId',
        );
        await pumpEventQueue();
        gate.complete();
        await Future.wait([flushed, live]);

        expect(origin.pagesSent, [1, 2]);
        expect(origin.readingPositions, {episodeKey(_seriesId, _episodeId): 2});
      },
    );

    test('a page recorded online drops an older one still queued', () async {
      final catalog = build();
      origin.readingPositionError = _network;
      await catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        1,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.readingPositionError = null;
      await catalog.saveReadingPosition(
        _seriesId,
        _episodeId,
        3,
        episodeInternalId: 'internal-$_episodeId',
      );
      await catalog.outbox.flush();

      expect(origin.readingPositions, {episodeKey(_seriesId, _episodeId): 3});
    });

    test(
      'a page queued while an older one is on its way is sent next',
      () async {
        final catalog = build();
        origin.readingPositionError = _network;
        await catalog.saveReadingPosition(
          _seriesId,
          _episodeId,
          1,
          episodeInternalId: 'internal-$_episodeId',
        );
        origin.readingPositionError = null;

        final gate = origin.positionGate = Completer<void>();
        final flushed = catalog.outbox.flush();
        await pumpEventQueue();
        await library.queueUnsentProgress(
          const UnsentProgress(
            readerId: _reader,
            episodeId: _episodeId,
            episodeInternalId: 'internal-$_episodeId',
            seriesId: _seriesId,
            pageIndex: 2,
          ),
        );
        origin.positionGate = null;
        gate.complete();
        await flushed;
        await catalog.outbox.flush();

        expect(origin.readingPositions, {episodeKey(_seriesId, _episodeId): 2});
        expect(await library.readUnsentProgress(readerId: _reader), isEmpty);
      },
    );

    test("another reader's queue is never sent under this session", () async {
      final catalog = build();
      origin.markReadError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );

      origin.markReadError = null;
      readerId = _otherReader;
      await catalog.outbox.flush();
      readerId = '';
      await catalog.outbox.flush();

      expect(origin.markedRead, [_episodeId]);
      expect(await library.readUnsentProgress(readerId: _reader), hasLength(1));
    });

    test(
      'a reader who changes mid-flush ends it before the next send',
      () async {
        final catalog = build();
        await queueTwoPages(catalog);

        final gate = origin.positionGate = Completer<void>();
        origin.gatedPage = 1;
        final flushed = catalog.outbox.flush();
        await pumpEventQueue();
        readerId = _otherReader;
        gate.complete();
        await flushed;

        expect(origin.pagesSent, [1]);
        expect(await queuedEpisodes(), [_otherEpisodeId]);
      },
    );

    test('signing out drops only that reader\'s queue', () async {
      final catalog = build();
      origin.markReadError = _network;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );
      readerId = _otherReader;
      await catalog.markEpisodeAsRead(
        _episodeId,
        episodeInternalId: 'internal-$_episodeId',
      );

      await catalog.outbox.forget(_reader);

      expect(await library.readUnsentProgress(readerId: _reader), isEmpty);
      expect(
        await library.readUnsentProgress(readerId: _otherReader),
        hasLength(1),
      );
    });

    test('a guest queues nothing', () async {
      readerId = '';
      origin.markReadError = _network;

      await expectLater(
        build().markEpisodeAsRead(
          _episodeId,
          episodeInternalId: 'internal-$_episodeId',
        ),
        throwsA(isA<CatalogFailure>()),
      );
      expect(library.unsent, isEmpty);
    });
  });
}
