import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/links/share_sheet.dart';
import 'package:share_plus/share_plus.dart';

void main() {
  late Directory cache;

  setUp(() async {
    cache = await Directory.systemTemp.createTemp('share-sheet-test');
    addTearDown(() => cache.delete(recursive: true));
  });

  /// The files under the cache the share sheet writes into.
  List<File> filesInCache() => [
    for (final entry in Directory(
      '${cache.path}/shared-files',
    ).listSync(recursive: true))
      if (entry is File) entry,
  ];

  test('hands text to the sheet on its own, under its title', () async {
    final shared = <ShareParams>[];
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (params) async => shared.add(params),
    );

    await sheet.shareText(text: 'one\ntwo', title: 'Recovery codes');

    expect(shared.single.text, 'one\ntwo');
    expect(shared.single.title, 'Recovery codes');
    expect(shared.single.subject, 'Recovery codes');
    expect(shared.single.files, isNull);
  });

  test('hands the whole download to the sheet as one named file', () async {
    final shared = <ShareParams>[];
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (params) async => shared.add(params),
    );

    await sheet.shareFileStream(
      bytes: Stream.fromIterable([
        [1, 2],
        [3],
      ]),
      name: 'data-export.zip',
      mimeType: 'application/zip',
      title: 'Download your data',
    );

    final file = shared.single.files!.single;
    expect(file.name, 'data-export.zip');
    expect(file.mimeType, 'application/zip');
    expect(await file.readAsBytes(), [1, 2, 3]);
    expect(shared.single.title, 'Download your data');
  });

  test('a download that fails opens no sheet and leaves no file', () async {
    final shared = <ShareParams>[];
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (params) async => shared.add(params),
    );

    await expectLater(
      sheet.shareFileStream(
        bytes: Stream.fromIterable([
          [1],
        ]).followedBy(Stream.error(StateError('cut off'))),
        name: 'data-export.zip',
        mimeType: 'application/zip',
        title: 'Download your data',
      ),
      throwsStateError,
    );

    expect(shared, isEmpty);
    expect(filesInCache(), isEmpty);
  });

  test(
    'a download started while another is under way leaves it alone',
    () async {
      final shared = <ShareParams>[];
      final firstPieces = StreamController<List<int>>();
      final sheet = PluginShareSheet(
        cache: () async => cache,
        present: (params) async => shared.add(params),
      );

      final first = sheet.shareFileStream(
        bytes: firstPieces.stream,
        name: 'data-export.zip',
        mimeType: 'application/zip',
        title: 'Download your data',
      );
      firstPieces.add([1, 1]);
      await pumpEventQueue();
      await sheet.shareFileStream(
        bytes: Stream.value([2, 2, 2]),
        name: 'data-export.zip',
        mimeType: 'application/zip',
        title: 'Download your data',
      );
      firstPieces.add([1]);
      await firstPieces.close();
      await first;

      expect(
        [for (final params in shared) await params.files!.single.readAsBytes()],
        [
          [2, 2, 2],
          [1, 1, 1],
        ],
      );
    },
  );

  test('only the file shared last is kept once nothing is under way', () async {
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (_) async {},
    );
    for (final piece in [
      [1],
      [2],
    ]) {
      await sheet.shareFileStream(
        bytes: Stream.value(piece),
        name: 'data-export.zip',
        mimeType: 'application/zip',
        title: 'Download your data',
      );
    }

    expect(
      [for (final file in filesInCache()) file.readAsBytesSync()],
      [
        [2],
      ],
    );
  });

  test(
    'a file handed over as bytes is written where the sweep reaches',
    () async {
      final shared = <ShareParams>[];
      final sheet = PluginShareSheet(
        cache: () async => cache,
        present: (params) async => shared.add(params),
      );

      await sheet.shareFile(
        bytes: Uint8List.fromList([4, 5]),
        name: 'purchases.csv',
        mimeType: 'text/csv',
        title: 'Purchase history',
      );

      final file = shared.single.files!.single;
      expect(file.name, 'purchases.csv');
      expect(file.mimeType, 'text/csv');
      expect(file.path, startsWith('${cache.path}/shared-files/'));
      expect(
        [for (final file in filesInCache()) file.readAsBytesSync()],
        [
          [4, 5],
        ],
      );
    },
  );

  test(
    'forgetting shared files removes the last one and the plugin\'s copy',
    () async {
      final sheet = PluginShareSheet(
        cache: () async => cache,
        present: (_) async {},
      );
      await sheet.shareFileStream(
        bytes: Stream.value([1]),
        name: 'data-export.zip',
        mimeType: 'application/zip',
        title: 'Download your data',
      );
      // Where share_plus copies a file it shares on Android.
      final copy = File('${cache.path}/share_plus/data-export.zip');
      await copy.create(recursive: true);

      await sheet.forgetSharedFiles();

      expect(filesInCache(), isEmpty);
      expect(Directory('${cache.path}/share_plus').existsSync(), isFalse);
    },
  );

  test('forgetting shared files removes what earlier releases left', () async {
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (_) async {},
    );
    // Where share_plus writes data it is handed, which it never removes.
    final left = File(
      '${cache.path}/0b6f8a52-3c1d-4e7a-9f20-6d4c1e8b5a73/purchases.csv',
    );
    await left.create(recursive: true);
    final other = Directory('${cache.path}/libCachedImageData');
    await other.create();

    await sheet.forgetSharedFiles();

    expect(left.parent.existsSync(), isFalse);
    expect(other.existsSync(), isTrue);
  });

  test('forgetting shared files leaves a share under way alone', () async {
    final pieces = StreamController<List<int>>();
    final shared = <ShareParams>[];
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (params) async => shared.add(params),
    );
    final copy = File('${cache.path}/share_plus/data-export.zip');
    await copy.create(recursive: true);

    final sharing = sheet.shareFileStream(
      bytes: pieces.stream,
      name: 'data-export.zip',
      mimeType: 'application/zip',
      title: 'Download your data',
    );
    pieces.add([1]);
    await pumpEventQueue();
    await sheet.forgetSharedFiles();
    pieces.add([2]);
    await pieces.close();
    await sharing;

    expect(await shared.single.files!.single.readAsBytes(), [1, 2]);
    expect(copy.existsSync(), isTrue);
  });

  test('forgetting shared files with nothing shared yet is quiet', () async {
    final sheet = PluginShareSheet(
      cache: () async => cache,
      present: (_) async {},
    );

    await expectLater(sheet.forgetSharedFiles(), completes);
  });

  test('forgetting shared files never throws', () async {
    final sheet = PluginShareSheet(
      cache: () async => throw const FileSystemException('no cache'),
      present: (_) async {},
    );

    await expectLater(sheet.forgetSharedFiles(), completes);
  });
}

extension<T> on Stream<T> {
  /// This stream, then [next].
  Stream<T> followedBy(Stream<T> next) async* {
    yield* this;
    yield* next;
  }
}
