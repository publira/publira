import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';

void main() {
  group('refresh', () {
    test('completes once the first page has answered', () async {
      final answer = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) => answer.future,
      );
      addTearDown(pager.dispose);

      var refreshed = false;
      unawaited(pager.refresh().then((_) => refreshed = true));
      await pumpEventQueue();
      expect(refreshed, isFalse);

      answer.complete(const CatalogPageRead(items: [1]));
      await pumpEventQueue();
      expect(refreshed, isTrue);
      expect(pager.items, [1]);
    });

    test('completes when the first page fails', () async {
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => throw const CatalogFailure(CatalogFailureKind.network),
      );
      addTearDown(pager.dispose);

      await pager.refresh();

      expect(pager.failure?.kind, CatalogFailureKind.network);
    });

    test('completes when the pager is cleared before it answers', () async {
      final answer = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) => answer.future,
      );
      addTearDown(pager.dispose);

      var refreshed = false;
      unawaited(pager.refresh().then((_) => refreshed = true));
      pager.clear();
      await pumpEventQueue();

      expect(refreshed, isTrue);
    });
  });

  group('a read the pager has moved past', () {
    test('does not answer the list restarted since', () async {
      final first = Completer<CatalogPageRead<int, Null>?>();
      final second = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) => first.future,
      );
      addTearDown(pager.dispose);
      pager
        ..restart()
        ..restart((token) => second.future);

      second.complete(const CatalogPageRead(items: [2]));
      await pumpEventQueue();
      expect(pager.items, [2]);

      first.complete(const CatalogPageRead(items: [1], nextToken: 'b'));
      await pumpEventQueue();
      expect(pager.items, [2]);
      expect(pager.nextToken, isEmpty);
    });

    test('does not fail the list restarted since', () async {
      final first = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) => first.future,
      );
      addTearDown(pager.dispose);
      pager
        ..restart()
        ..restart((token) async => const CatalogPageRead(items: [2]));
      await pumpEventQueue();

      first.completeError(const CatalogFailure(CatalogFailureKind.network));
      await pumpEventQueue();

      expect(pager.failure, isNull);
      expect(pager.items, [2]);
    });

    test('does not put a later page into a cleared list', () async {
      final more = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) => token.isEmpty
            ? Future.value(const CatalogPageRead(items: [1], nextToken: 'b'))
            : more.future,
      );
      addTearDown(pager.dispose);
      await pager.refresh();

      pager
        ..readMore()
        ..clear();
      more.complete(const CatalogPageRead(items: [2], nextToken: 'c'));
      await pumpEventQueue();

      expect(pager.items, isNull);
      expect(pager.nextToken, isEmpty);
    });

    test('does not put a reread into the list restarted since', () async {
      final reread = Completer<CatalogPageRead<int, Null>?>();
      var answer = Future<CatalogPageRead<int, Null>?>.value(
        const CatalogPageRead(items: [1]),
      );
      final pager = CatalogPager<int, Null, CatalogFailure>((token) => answer);
      addTearDown(pager.dispose);
      await pager.refresh();

      answer = reread.future;
      unawaited(pager.reread());
      pager.restart((token) async => const CatalogPageRead(items: [2]));
      await pumpEventQueue();
      reread.complete(const CatalogPageRead(items: [3]));
      await pumpEventQueue();

      expect(pager.items, [2]);
    });
  });

  group('notFound', () {
    test('is what a first page of nothing the API knows answers', () async {
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => null,
      );
      addTearDown(pager.dispose);

      await pager.refresh();

      expect(pager.notFound, isTrue);
      expect(pager.items, isNull);
      expect(pager.failure, isNull);
    });

    test('is what a later page answers once the list is gone', () async {
      var gone = true;
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => token.isEmpty
            ? const CatalogPageRead(items: [1], nextToken: 'b')
            : gone
            ? null
            : const CatalogPageRead(items: [2]),
      );
      addTearDown(pager.dispose);
      await pager.refresh();
      expect(pager.notFound, isFalse);

      pager.readMore();
      await pumpEventQueue();
      expect(pager.notFound, isTrue);
      expect(pager.moreFailure, isNull);

      gone = false;
      await pager.refresh();
      expect(pager.notFound, isFalse);
      expect(pager.items, [1]);
    });
  });

  group('askAgain', () {
    test('takes the second answer for the page in flight', () async {
      final answers = <Completer<CatalogPageRead<int, Null>?>>[];
      final tokens = <String>[];
      final pager = CatalogPager<int, Null, CatalogFailure>((token) {
        tokens.add(token);
        answers.add(Completer());
        return answers.last.future;
      });
      addTearDown(pager.dispose);
      var refreshed = false;
      unawaited(pager.refresh().then((_) => refreshed = true));

      pager.askAgain();
      answers.first.complete(const CatalogPageRead(items: [1]));
      await pumpEventQueue();
      expect(pager.items, isNull);
      expect(refreshed, isFalse);

      answers.last.complete(const CatalogPageRead(items: [2], nextToken: 'b'));
      await pumpEventQueue();
      expect(pager.items, [2]);
      expect(refreshed, isTrue);

      pager
        ..readMore()
        ..askAgain();
      answers.last.complete(const CatalogPageRead(items: [3]));
      await pumpEventQueue();
      expect(pager.items, [2, 3]);
      expect(tokens, ['', '', 'b', 'b']);
    });

    test('asks nothing while no page is in flight', () async {
      var reads = 0;
      final pager = CatalogPager<int, Null, CatalogFailure>((token) async {
        reads++;
        return const CatalogPageRead(items: [1], nextToken: 'b');
      });
      addTearDown(pager.dispose);
      await pager.refresh();

      pager.askAgain();

      expect(reads, 1);
    });
  });

  test('a press for the next page tells the list it is being read', () async {
    final more = Completer<CatalogPageRead<int, Null>?>();
    final pager = CatalogPager<int, Null, CatalogFailure>(
      (token) async => token.isEmpty
          ? const CatalogPageRead(items: [1], nextToken: 'b')
          : await more.future,
    );
    addTearDown(pager.dispose);
    await pager.refresh();
    final heard = <bool>[];
    pager.addListener(() => heard.add(pager.isReading));

    pager.retryMore();
    expect(heard, [true]);

    more.complete(const CatalogPageRead(items: [2]));
    await pumpEventQueue();
    expect(heard, [true, false]);
  });

  test('an error of another type than the failure is not taken for one', () {
    final errors = <Object>[];
    runZonedGuarded(() {
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => throw StateError('a bug'),
      );
      addTearDown(pager.dispose);
      pager.restart();
      addTearDown(() => expect(pager.failure, isNull));
    }, (error, _) => errors.add(error));

    return pumpEventQueue().then((_) => expect(errors, [isStateError]));
  });

  group('reread', () {
    test('leaves the rows standing until the page answers', () async {
      var answer = Completer<CatalogPageRead<int, Null>?>()
        ..complete(const CatalogPageRead(items: [1]));
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) => answer.future,
      );
      addTearDown(pager.dispose);
      await pager.refresh();

      answer = Completer();
      final reread = pager.reread();
      expect(pager.items, [1]);

      answer.complete(const CatalogPageRead(items: [2, 1]));
      await reread;
      expect(pager.items, [2, 1]);
    });

    test('keeps every page read of a list that has not moved', () async {
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => token.isEmpty
            ? const CatalogPageRead(items: [3, 2], nextToken: 'next')
            : const CatalogPageRead(items: [1]),
      );
      addTearDown(pager.dispose);
      await pager.refresh();
      pager.readMore();
      await pumpEventQueue();
      expect(pager.items, [3, 2, 1]);

      await pager.reread(
        isUnchanged: (items, page) => items.first == page.first,
      );

      expect(pager.items, [3, 2, 1]);
      expect(pager.nextToken, isEmpty);
    });

    test('asks for every row on screen, up to what one page holds', () async {
      final limits = <int>[];
      late final CatalogPager<int, Null, CatalogFailure> pager;
      pager = CatalogPager((token) async {
        final limit = pager.limitFor(token, pageSize: 40);
        limits.add(limit);
        return CatalogPageRead(items: List.filled(limit, 0), nextToken: 'next');
      });
      addTearDown(pager.dispose);
      await pager.refresh();
      pager.readMore();
      await pumpEventQueue();
      await pager.reread();
      pager.readMore();
      await pumpEventQueue();
      await pager.reread();

      expect(limits, [40, 40, 80, 40, maxPageLimit]);
    });

    test('keeps the rows when the page fails', () async {
      var fails = false;
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => fails
            ? throw const CatalogFailure(CatalogFailureKind.network)
            : const CatalogPageRead(items: [1]),
      );
      addTearDown(pager.dispose);
      await pager.refresh();

      fails = true;
      await pager.reread();

      expect(pager.items, [1]);
      expect(pager.failure, isNull);
    });

    test('reads a list again whose first page failed', () async {
      var fails = true;
      final pager = CatalogPager<int, Null, CatalogFailure>(
        (token) async => fails
            ? throw const CatalogFailure(CatalogFailureKind.network)
            : const CatalogPageRead(items: [1]),
      );
      addTearDown(pager.dispose);
      await pager.refresh();

      fails = false;
      await pager.reread();

      expect(pager.items, [1]);
      expect(pager.failure, isNull);
    });

    test('lets the page it cut off be asked for again', () async {
      final more = <Completer<CatalogPageRead<int, Null>?>>[];
      final pager = CatalogPager<int, Null, CatalogFailure>((token) {
        if (token.isEmpty) {
          return Future.value(
            const CatalogPageRead(items: [2], nextToken: 'next'),
          );
        }
        more.add(Completer());
        return more.last.future;
      });
      addTearDown(pager.dispose);
      await pager.refresh();
      pager.readMore();

      await pager.reread(isUnchanged: (items, page) => true);
      more.single.complete(const CatalogPageRead(items: [0]));
      await pumpEventQueue();
      expect(pager.items, [2]);

      pager.readMore();
      more.last.complete(const CatalogPageRead(items: [1]));
      await pumpEventQueue();
      expect(pager.items, [2, 1]);
    });
  });
}
