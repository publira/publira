import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';

void main() {
  group('refresh', () {
    test('completes once the first page has answered', () async {
      final answer = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null>((token) => answer.future);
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
      final pager = CatalogPager<int, Null>(
        (token) async => throw const CatalogFailure(CatalogFailureKind.network),
      );
      addTearDown(pager.dispose);

      await pager.refresh();

      expect(pager.failure?.kind, CatalogFailureKind.network);
    });

    test('completes when the pager is cleared before it answers', () async {
      final answer = Completer<CatalogPageRead<int, Null>?>();
      final pager = CatalogPager<int, Null>((token) => answer.future);
      addTearDown(pager.dispose);

      var refreshed = false;
      unawaited(pager.refresh().then((_) => refreshed = true));
      pager.clear();
      await pumpEventQueue();

      expect(refreshed, isTrue);
    });
  });

  group('reread', () {
    test('leaves the rows standing until the page answers', () async {
      var answer = Completer<CatalogPageRead<int, Null>?>()
        ..complete(const CatalogPageRead(items: [1]));
      final pager = CatalogPager<int, Null>((token) => answer.future);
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
      final pager = CatalogPager<int, Null>(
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

    test('keeps the rows when the page fails', () async {
      var fails = false;
      final pager = CatalogPager<int, Null>(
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
      final pager = CatalogPager<int, Null>(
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
      final pager = CatalogPager<int, Null>((token) {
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
