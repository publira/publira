import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/device_key.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/offline/offline_cipher.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/tenant/tenant_brand.dart';

final _deviceKey = Uint8List.fromList(
  List<int>.generate(32, (index) => index * 7 % 256),
);

final _otherDeviceKey = Uint8List.fromList(
  List<int>.generate(32, (index) => index * 11 % 256),
);

const _seriesId = 'SeedSERSAAA1';

const _tenantHost = 'harbor.test';

/// A key the reader never fetched, so nothing but a sweep can remove it.
final _orphanPageKey = episodePageKey(Uri.parse('http://images.test/orphan'));

class _FixedDeviceKey implements DeviceKeyStore {
  const _FixedDeviceKey(this.key);

  final Uint8List key;

  @override
  Future<Uint8List> read() async => key;
}

class _NoDeviceKey implements DeviceKeyStore {
  const _NoDeviceKey();

  @override
  Future<Uint8List> read() async =>
      throw StateError('this platform has no credential store');
}

Uri _pageUrl(String episodeId, int page) =>
    Uri.parse('http://images.test/media/$episodeId-$page');

SavedEpisode _episode(
  String episodeId, {
  String ownerId = '',
  DateTime? checkedAt,
  DateTime? expiresAt,
  int pages = 1,
  EpisodeAccess access = EpisodeAccess.free,
}) {
  return SavedEpisode(
    ownerId: ownerId,
    checkedAt: checkedAt ?? DateTime.utc(2026, 9),
    expiresAt: expiresAt,
    detail: EpisodeDetail(
      episode: EpisodeItem(
        id: episodeId,
        title: 'Episode $episodeId',
        orderIndex: 1,
        price: ownerId.isEmpty ? 0 : 500,
      ),
      seriesId: _seriesId,
      seriesTitle: 'Seed Series 001',
      access: access,
      images: [
        for (var page = 1; page <= pages; page++)
          EpisodeImageItem(
            id: '$episodeId-page-$page',
            url: _pageUrl(episodeId, page),
            displayOrder: page,
            width: 800,
            height: 1200,
          ),
      ],
    ),
  );
}

Uint8List _bytes(int length, int seed) => Uint8List.fromList(
  List<int>.generate(length, (index) => (index + seed) % 256),
);

void main() {
  late Directory root;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('publira-offline-');
  });

  tearDown(() async {
    if (await root.exists()) {
      await root.delete(recursive: true);
    }
  });

  FileOfflineLibrary open({
    String tenantHost = _tenantHost,
    Uint8List? deviceKey,
    int byteLimit = offlineByteLimit,
  }) {
    return FileOfflineLibrary(
      tenantHost: tenantHost,
      keys: _FixedDeviceKey(deviceKey ?? _deviceKey),
      root: () async => root,
      byteLimit: byteLimit,
    );
  }

  test('a saved catalog is read back by the next launch', () async {
    await open().writeSeriesList(
      const SeriesPage(
        series: [
          SeriesItem(
            id: _seriesId,
            title: 'Seed Series 001',
            description: 'Summer holidays',
          ),
        ],
        nextToken: 'page-2',
      ),
    );

    // A second instance stands in for the next launch: nothing carries over in
    // memory, so what comes back came off the disk.
    final restored = await open().readSeriesList();

    expect(restored!.series, hasLength(1));
    expect(restored.series.single.id, _seriesId);
    expect(restored.series.single.description, 'Summer holidays');
    // The token comes back with the page, so a launch without a network still
    // knows there is a page under the saved one to ask for.
    expect(restored.nextToken, 'page-2');
  });

  test('the tenant brand is read back by the next launch', () async {
    await open().writeTenantBrand(
      _tenantHost,
      TenantBrand(
        name: 'Harbor Comics',
        palette: TenantPalette.fromWire(const {'primaryColor': '#0b6e4f'}),
        darkPalette: TenantPalette.darkFromWire({
          for (final color in TenantColor.values) color.wireName: '#0c1a15',
          'primaryColor': '#6fd3a8',
        }),
        logo: TenantImage(
          url: Uri.parse('http://images.test/images/tenants/LOGO/logo'),
          width: 320,
          height: 80,
        ),
        signInImage: TenantImage(
          url: Uri.parse('http://images.test/images/tenants/SIGNIN/sign_in'),
          width: 1600,
          height: 1200,
        ),
      ),
    );

    final restored = await open().readTenantBrand(_tenantHost);

    expect(restored!.name, 'Harbor Comics');
    expect(restored.palette[TenantColor.primary], const Color(0xFF0B6E4F));
    expect(
      restored.palette[TenantColor.secondary],
      TenantColor.secondary.fallback,
    );
    expect(restored.darkPalette?[TenantColor.primary], const Color(0xFF6FD3A8));
    expect(
      restored.darkPalette?[TenantColor.background],
      const Color(0xFF0C1A15),
    );
    expect(
      restored.logo?.url,
      Uri.parse('http://images.test/images/tenants/LOGO/logo'),
    );
    expect(restored.logo?.height, 80);
    expect(
      restored.signInImage?.url,
      Uri.parse('http://images.test/images/tenants/SIGNIN/sign_in'),
    );
    expect(restored.signInImage?.width, 1600);
  });

  test('a brand with no dark palette is read back with none', () async {
    await open().writeTenantBrand(
      _tenantHost,
      const TenantBrand(name: 'Harbor Comics'),
    );

    final restored = await open().readTenantBrand(_tenantHost);

    expect(restored?.darkPalette, isNull);
  });

  test('clearing the library forgets the tenant brand', () async {
    final library = open();
    await library.writeTenantBrand(
      _tenantHost,
      const TenantBrand(name: 'Harbor Comics'),
    );

    await library.clear();

    expect(await open().readTenantBrand(_tenantHost), isNull);
  });

  test('a brand saved for another tenant is not answered', () async {
    await open().writeTenantBrand(
      _tenantHost,
      const TenantBrand(name: 'Harbor Comics'),
    );

    expect(
      await open(tenantHost: 'ember.test').readTenantBrand('ember.test'),
      isNull,
    );
  });

  test('a library opened for another tenant answers nothing saved', () async {
    final pageKey = episodePageKey(_pageUrl('EP1', 1));
    final harbor = open();
    await harbor.writeTenantBrand(
      _tenantHost,
      const TenantBrand(name: 'Harbor Comics'),
    );
    await harbor.writeSeriesList(
      const SeriesPage(
        series: [
          SeriesItem(id: _seriesId, title: 'Seed Series 001', description: ''),
        ],
      ),
    );
    await harbor.writeSeriesDetail(
      const SeriesDetail(
        series: SeriesItem(
          id: _seriesId,
          title: 'Seed Series 001',
          description: '',
        ),
        episodes: [],
      ),
    );
    await harbor.writeEpisode(
      _episode('EP1', ownerId: 'SeedMMBRAAA1', access: EpisodeAccess.entitled),
    );
    await harbor.writePage(pageKey, _bytes(64, 3));
    await harbor.writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );

    final ember = open(tenantHost: 'ember.test');

    expect(await ember.readSeriesList(), isNull);
    expect(await ember.readSeriesDetail(_seriesId), isNull);
    expect(await ember.readEpisode(_seriesId, 'EP1'), isNull);
    expect(
      await ember.readableEpisodeIds(_seriesId, readerId: 'SeedMMBRAAA1'),
      isEmpty,
    );
    expect(await ember.readPage(pageKey), isNull);
    expect(
      await ember.readReadingPosition(
        _seriesId,
        'EP1',
        readerId: 'SeedMMBRAAA1',
      ),
      isNull,
    );
    // The pages go with the index rather than sitting on the device under a
    // tenant this build will never read for.
    expect(await Directory('${root.path}/pages').list().toList(), isEmpty);
  });

  test('a page left on the disk without an index is not answered', () async {
    final pageKey = episodePageKey(_pageUrl('EP1', 1));
    await open().writePage(pageKey, _bytes(64, 3));
    // A run that died before its index landed leaves the page behind alone.
    final index = File('${root.path}/index.json');
    if (await index.exists()) {
      await index.delete();
    }

    expect(await open(tenantHost: 'ember.test').readPage(pageKey), isNull);
    expect(await Directory('${root.path}/pages').list().toList(), isEmpty);
  });

  test('what a build saves after a tenant switch stays its own', () async {
    await open().writeEpisode(_episode('EP1'));
    await open(tenantHost: 'ember.test').writeEpisode(_episode('EP2'));

    final ember = open(tenantHost: 'ember.test');
    expect(await ember.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await ember.readEpisode(_seriesId, 'EP2'), isNotNull);
    expect(await open().readEpisode(_seriesId, 'EP2'), isNull);
  });

  test('a saved catalog that ended keeps no token', () async {
    await open().writeSeriesList(
      const SeriesPage(
        series: [
          SeriesItem(id: _seriesId, title: 'Seed Series 001', description: ''),
        ],
      ),
    );

    expect((await open().readSeriesList())!.nextToken, isEmpty);
  });

  test('a saved catalog keeps the cover renditions of its series', () async {
    await open().writeSeriesList(
      SeriesPage(
        series: [
          SeriesItem(
            id: _seriesId,
            title: 'Seed Series 001',
            description: 'Summer holidays',
            eyeCatchVariants: [
              EyeCatchVariant(
                variantType: 'portrait',
                url: Uri.parse(
                  'http://images.test/images/series/IMG/portrait/800',
                ),
                width: 800,
                height: 1066,
              ),
            ],
          ),
        ],
      ),
    );

    final restored = await open().readSeriesList();

    final cover = restored!.series.single.eyeCatchVariants.single;
    expect(cover.variantType, 'portrait');
    expect(
      cover.url.toString(),
      'http://images.test/images/series/IMG/portrait/800',
    );
    expect(cover.width, 800);
    expect(cover.height, 1066);
  });

  test('a catalog that was never saved reads as absent', () async {
    expect(await open().readSeriesList(), isNull);
  });

  test('a saved episode keeps its pages in reading order', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1', pages: 2));

    final restored = await open().readEpisode(_seriesId, 'EP1');

    expect(restored, isNotNull);
    expect(restored!.detail.episode.title, 'Episode EP1');
    expect(restored.detail.images.map((image) => image.url), [
      _pageUrl('EP1', 1),
      _pageUrl('EP1', 2),
    ]);
  });

  test('a saved page comes back as the bytes that went in', () async {
    final page = _bytes(64, 3);
    await open().writePage('page-key', page);

    expect(await open().readPage('page-key'), page);
  });

  test('a page is not left on the disk in the clear', () async {
    final page = _bytes(64, 3);
    await open().writePage('page-key', page);

    final onDisk = await File('${root.path}/pages/page-key.bin').readAsBytes();

    // The nonce and authentication tag surround the ciphertext.
    expect(
      onDisk,
      hasLength(offlineNonceLength + page.length + offlineTagLength),
    );
    expect(onDisk.sublist(offlineNonceLength), isNot(page));
  });

  test('a changed saved page is refused', () async {
    final key = episodePageKey(_pageUrl('EP1', 1));
    await open().writePage(key, _bytes(64, 3));
    final file = File('${root.path}/pages/$key.bin');
    final onDisk = await file.readAsBytes();
    onDisk[offlineNonceLength + 2] ^= 1;
    await file.writeAsBytes(onDisk);

    expect(await open().readPage(key), isNull);
  });

  test('a changed index is refused and its saved pages are cleared', () async {
    final key = episodePageKey(_pageUrl('EP1', 1));
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writePage(key, _bytes(64, 3));
    final file = File('${root.path}/index.json');
    final onDisk = await file.readAsBytes();
    onDisk[offlineNonceLength + 2] ^= 1;
    await file.writeAsBytes(onDisk);

    final reopened = open();
    expect(await reopened.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await reopened.readPage(key), isNull);
  });

  test('a library whose device key is gone starts empty', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writePage(episodePageKey(_pageUrl('EP1', 1)), _bytes(64, 3));

    final reopened = open(deviceKey: _otherDeviceKey);

    expect(await reopened.readEpisode(_seriesId, 'EP1'), isNull);
    // Nothing under the old key reads, so the pages go with the index rather
    // than sitting on the device unreadable.
    expect(await reopened.readPage(episodePageKey(_pageUrl('EP1', 1))), isNull);
  });

  test(
    'an index cut short is refused and its saved pages are cleared',
    () async {
      final key = episodePageKey(_pageUrl('EP1', 1));
      final library = open();
      await library.writeEpisode(_episode('EP1'));
      await library.writePage(key, _bytes(64, 3));
      final file = File('${root.path}/index.json');
      final onDisk = await file.readAsBytes();
      await file.writeAsBytes(onDisk.sublist(0, offlineNonceLength - 1));

      final reopened = open();
      expect(await reopened.readEpisode(_seriesId, 'EP1'), isNull);
      expect(await reopened.readPage(key), isNull);

      await reopened.writeEpisode(_episode('EP2'));
      expect(await open().readEpisode(_seriesId, 'EP2'), isNotNull);
    },
  );

  test('an episode whose index write fails is not answered', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    // A directory where the index is staged refuses the write and leaves the
    // index already on the disk whole, as a full device does.
    final blocker = await Directory('${root.path}/index.json.writing').create();

    await library.writeEpisode(_episode('EP2'));

    for (final reader in [library, open()]) {
      expect(await reader.readEpisode(_seriesId, 'EP2'), isNull);
      expect(await reader.readEpisode(_seriesId, 'EP1'), isNotNull);
    }

    await blocker.delete();
    await library.writeEpisode(_episode('EP2'));
    expect(await open().readEpisode(_seriesId, 'EP2'), isNotNull);
  });

  test('an episode whose page write fails is not readable', () async {
    final key = episodePageKey(_pageUrl('EP1', 1));
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    final blocker = await Directory(
      '${root.path}/pages/$key.bin.writing',
    ).create();

    await library.writePage(key, _bytes(64, 3));

    for (final reader in [library, open()]) {
      expect(await reader.readPage(key), isNull);
      expect(await reader.readableEpisodeIds(_seriesId, readerId: ''), isEmpty);
    }

    await blocker.delete();
    await library.writePage(key, _bytes(64, 3));
    expect(await library.readableEpisodeIds(_seriesId, readerId: ''), {'EP1'});
  });

  test('a reading position is read back by the next launch', () async {
    await open().writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );

    expect(
      await open().readReadingPosition(
        _seriesId,
        'EP1',
        readerId: 'SeedMMBRAAA1',
      ),
      11,
    );
  });

  test('reading positions are kept in their own authenticated file', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );

    final index = openOfflineBytes(
      sealed: await File('${root.path}/index.json').readAsBytes(),
      deviceKey: _deviceKey,
      label: 'index',
    );
    final positions = await File('${root.path}/positions.json').readAsBytes();

    expect(jsonDecode(utf8.decode(index!)), isNot(contains('positions')));
    expect(
      openOfflineBytes(
        sealed: positions,
        deviceKey: _deviceKey,
        label: 'positions',
      ),
      isNotNull,
    );
  });

  test('a changed position is refused without discarding the index', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );
    final file = File('${root.path}/positions.json');
    final onDisk = await file.readAsBytes();
    onDisk[offlineNonceLength + 2] ^= 1;
    await file.writeAsBytes(onDisk);

    final reopened = open();
    expect(await reopened.readEpisode(_seriesId, 'EP1'), isNotNull);
    expect(
      await reopened.readReadingPosition(
        _seriesId,
        'EP1',
        readerId: 'SeedMMBRAAA1',
      ),
      isNull,
    );
  });

  test('a reading position is closed to a second reader', () async {
    final library = open();
    await library.writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );

    expect(
      await library.readReadingPosition(
        _seriesId,
        'EP1',
        readerId: 'SeedMMBRAAA2',
      ),
      isNull,
    );
  });

  test('a position is dropped with the episode it points into', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );

    await library.removeEpisode(_seriesId, 'EP1');

    expect(
      await library.readReadingPosition(
        _seriesId,
        'EP1',
        readerId: 'SeedMMBRAAA1',
      ),
      isNull,
    );
  });

  group('forgetting progress', () {
    const reader = 'SeedMMBRAAA1';
    const other = 'SeedMMBRAAA2';

    Future<void> read(
      FileOfflineLibrary library,
      String episodeId, {
      String readerId = reader,
    }) async {
      await library.writeReadingPosition(
        _seriesId,
        episodeId,
        readerId: readerId,
        pageIndex: 4,
      );
      await library.queueUnsentProgress(
        UnsentProgress(
          readerId: readerId,
          episodeId: episodeId,
          episodeInternalId: 'internal-$episodeId',
          seriesId: _seriesId,
          pageIndex: 4,
          finished: true,
        ),
      );
    }

    /// The page [readerId] resumes [episodeId] at, and whether the device
    /// still has progress of it to send.
    Future<(int?, bool)> left(String episodeId, String readerId) async {
      final library = open();
      final unsent = await library.readUnsentProgress(readerId: readerId);
      return (
        await library.readReadingPosition(
          _seriesId,
          episodeId,
          readerId: readerId,
        ),
        unsent.any((progress) => progress.episodeId == episodeId),
      );
    }

    test('of one episode keeps the others, and its saved body', () async {
      final library = open();
      await library.writeEpisode(_episode('EP1'));
      await read(library, 'EP1');
      await read(library, 'EP2');

      await library.forgetEpisodeProgress(_seriesId, 'EP1', readerId: reader);

      expect(await left('EP1', reader), (null, false));
      expect(await left('EP2', reader), (4, true));
      expect(await open().readEpisode(_seriesId, 'EP1'), isNotNull);
    });

    test('of every episode keeps what another reader left', () async {
      final library = open();
      await read(library, 'EP1');
      await read(library, 'EP2', readerId: other);

      await library.forgetEpisodeProgress(_seriesId, 'EP2', readerId: reader);
      await library.forgetAllProgress(readerId: reader);

      expect(await left('EP1', reader), (null, false));
      expect(await left('EP2', other), (4, true));
    });
  });

  test('unsent progress is read back by the next launch', () async {
    await open().queueUnsentProgress(
      const UnsentProgress(
        readerId: 'SeedMMBRAAA1',
        episodeId: 'EP1',
        episodeInternalId: 'internal-EP1',
        seriesId: _seriesId,
        pageIndex: 4,
      ),
    );
    await open().queueUnsentProgress(
      const UnsentProgress(
        readerId: 'SeedMMBRAAA1',
        episodeId: 'EP1',
        episodeInternalId: 'internal-EP1',
        finished: true,
      ),
    );

    final unsent = await open().readUnsentProgress(readerId: 'SeedMMBRAAA1');

    expect(unsent, hasLength(1));
    expect(unsent.single.seriesId, _seriesId);
    expect(unsent.single.pageIndex, 4);
    expect(unsent.single.finished, isTrue);
  });

  test('unsent progress outlives the episode and the downloads', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.queueUnsentProgress(
      const UnsentProgress(
        readerId: 'SeedMMBRAAA1',
        episodeId: 'EP1',
        episodeInternalId: 'internal-EP1',
        finished: true,
      ),
    );

    await library.removeSeries(_seriesId);
    await library.clear();

    expect(
      await open().readUnsentProgress(readerId: 'SeedMMBRAAA1'),
      hasLength(1),
    );
  });

  test('settled progress leaves the device', () async {
    const finish = UnsentProgress(
      readerId: 'SeedMMBRAAA1',
      episodeId: 'EP1',
      episodeInternalId: 'internal-EP1',
      finished: true,
    );
    final library = open();
    await library.queueUnsentProgress(finish);

    await library.settleUnsentProgress(finish);

    expect(await open().readUnsentProgress(readerId: 'SeedMMBRAAA1'), isEmpty);
  });

  test('forgetting a reader keeps every other reader\'s progress', () async {
    final library = open();
    for (final readerId in ['SeedMMBRAAA1', 'SeedMMBRAAA2']) {
      await library.queueUnsentProgress(
        UnsentProgress(
          readerId: readerId,
          episodeId: 'EP1',
          episodeInternalId: 'internal-EP1',
          finished: true,
        ),
      );
    }

    await library.forgetUnsentProgress(readerId: 'SeedMMBRAAA1');

    expect(await open().readUnsentProgress(readerId: 'SeedMMBRAAA1'), isEmpty);
    expect(
      await open().readUnsentProgress(readerId: 'SeedMMBRAAA2'),
      hasLength(1),
    );
  });

  test('forgetting a reader takes off what was saved for them alone', () async {
    const deleted = 'SeedMMBRAAA1';
    const other = 'SeedMMBRAAA2';
    final library = open();
    final paidPage = episodePageKey(_pageUrl('EP1', 1));
    final freePage = episodePageKey(_pageUrl('EP2', 1));
    final otherPage = episodePageKey(_pageUrl('EP3', 1));
    await library.writeEpisode(_episode('EP1', ownerId: deleted));
    await library.writeEpisode(_episode('EP2'));
    await library.writeEpisode(_episode('EP3', ownerId: other));
    await library.writePage(paidPage, _bytes(64, 1));
    await library.writePage(freePage, _bytes(64, 2));
    await library.writePage(otherPage, _bytes(64, 3));
    for (final (episodeId, readerId) in [
      ('EP1', deleted),
      ('EP2', deleted),
      ('EP3', other),
    ]) {
      await library.writeReadingPosition(
        _seriesId,
        episodeId,
        readerId: readerId,
        pageIndex: 2,
      );
    }
    for (final readerId in [deleted, other]) {
      await library.queueUnsentProgress(
        UnsentProgress(
          readerId: readerId,
          episodeId: 'EP2',
          episodeInternalId: 'internal-EP2',
          finished: true,
        ),
      );
    }

    await library.forgetReader(readerId: deleted);

    final next = open();
    expect(await next.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await next.readPage(paidPage), isNull);
    expect(
      await next.readReadingPosition(_seriesId, 'EP2', readerId: deleted),
      isNull,
    );
    expect(await next.readUnsentProgress(readerId: deleted), isEmpty);

    expect(await next.readEpisode(_seriesId, 'EP2'), isNotNull);
    expect(await next.readPage(freePage), isNotNull);
    expect(await next.readEpisode(_seriesId, 'EP3'), isNotNull);
    expect(await next.readPage(otherPage), isNotNull);
    expect(
      await next.readReadingPosition(_seriesId, 'EP3', readerId: other),
      2,
    );
    expect(await next.readUnsentProgress(readerId: other), hasLength(1));
  });

  test('what reaches a forgotten reader afterwards is not filed', () async {
    const deleted = 'SeedMMBRAAA1';
    final library = open();
    final paidPage = episodePageKey(_pageUrl('EP1', 1));
    final freePage = episodePageKey(_pageUrl('EP2', 1));
    await library.writeEpisode(_episode('EP1', ownerId: deleted, pages: 2));
    await library.writePage(paidPage, _bytes(64, 1));

    await library.forgetReader(readerId: deleted);
    // Still on its way when the account went.
    await library.writePage(paidPage, _bytes(64, 1));
    await library.writePage(episodePageKey(_pageUrl('EP1', 2)), _bytes(64, 2));
    await library.writeEpisode(_episode('EP3', ownerId: deleted));
    await library.writeReadingPosition(
      _seriesId,
      'EP3',
      readerId: deleted,
      pageIndex: 4,
    );
    await library.queueUnsentProgress(
      const UnsentProgress(
        readerId: deleted,
        episodeId: 'EP3',
        episodeInternalId: 'internal-EP3',
        finished: true,
      ),
    );
    await library.writeEpisode(_episode('EP2'));
    await library.writePage(freePage, _bytes(64, 3));

    expect(await library.readPage(paidPage), isNull);
    expect(await library.readEpisode(_seriesId, 'EP3'), isNull);
    expect(
      await library.readReadingPosition(_seriesId, 'EP3', readerId: deleted),
      isNull,
    );
    expect(await library.readUnsentProgress(readerId: deleted), isEmpty);
    final storage = await library.readStorage();
    expect(
      [
        for (final entry in Directory('${root.path}/pages').listSync())
          entry.uri.pathSegments.last,
      ],
      ['$freePage.bin'],
    );
    expect(
      [for (final stored in storage.episodes) stored.episode.key],
      [savedEpisodeKey(_seriesId, 'EP2')],
    );
  });

  test('forgetting a reader announces the change', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1', ownerId: 'SeedMMBRAAA1'));
    final announced = library.changes.first;

    await library.forgetReader(readerId: 'SeedMMBRAAA1');

    await expectLater(announced, completes);
  });

  test('a series the API dropped takes its positions with it', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writeReadingPosition(
      _seriesId,
      'EP1',
      readerId: 'SeedMMBRAAA1',
      pageIndex: 11,
    );

    await library.removeSeries(_seriesId);

    expect(
      await library.readReadingPosition(
        _seriesId,
        'EP1',
        readerId: 'SeedMMBRAAA1',
      ),
      isNull,
    );
  });

  test('removing an episode takes its pages with it', () async {
    final library = open();
    final pageKey = episodePageKey(_pageUrl('EP1', 1));
    await library.writeEpisode(_episode('EP1'));
    await library.writePage(pageKey, _bytes(64, 3));

    await library.removeEpisode(_seriesId, 'EP1');

    expect(await library.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await library.readPage(pageKey), isNull);
  });

  test('storage counts the pages each saved episode holds', () async {
    final library = open(byteLimit: 4096);
    await library.writeEpisode(
      _episode('OLD', pages: 2, checkedAt: DateTime.utc(2026, 8)),
    );
    await library.writePage(episodePageKey(_pageUrl('OLD', 1)), _bytes(64, 1));
    await library.writePage(episodePageKey(_pageUrl('OLD', 2)), _bytes(64, 2));
    await library.writeEpisode(
      _episode('NEW', checkedAt: DateTime.utc(2026, 9)),
    );
    await library.writePage(episodePageKey(_pageUrl('NEW', 1)), _bytes(64, 3));
    await library.writePage(_orphanPageKey, _bytes(64, 4));

    final storage = await library.readStorage();

    expect(storage.byteLimit, 4096);
    expect(
      [for (final stored in storage.episodes) stored.episode.detail.episode.id],
      ['NEW', 'OLD'],
    );
    final newBytes = storage.episodes.first.bytes;
    final oldBytes = storage.episodes.last.bytes;
    // Every page is sealed the same way, so two pages weigh twice one.
    expect(newBytes, greaterThan(64));
    expect(oldBytes, newBytes * 2);
    // A page no episode claims still takes room under the limit.
    expect(storage.bytes, newBytes * 4);
  });

  test('removing an episode frees the bytes storage reports', () async {
    final library = open();
    await library.writeEpisode(_episode('EP1'));
    await library.writePage(episodePageKey(_pageUrl('EP1', 1)), _bytes(64, 1));
    await library.writeEpisode(_episode('EP2'));
    await library.writePage(episodePageKey(_pageUrl('EP2', 1)), _bytes(64, 2));
    final before = await library.readStorage();

    await library.removeEpisode(_seriesId, 'EP1');

    final after = await library.readStorage();
    expect(after.bytes, before.bytes - before.episodes.first.bytes);
    expect(after.episodes.single.episode.detail.episode.id, 'EP2');
  });

  test('storage on a device with nowhere to write is empty', () async {
    final library = FileOfflineLibrary(
      tenantHost: _tenantHost,
      keys: const _NoDeviceKey(),
      root: () async => root,
    );

    final storage = await library.readStorage();

    expect(storage.bytes, 0);
    expect(storage.episodes, isEmpty);
  });

  test('a change to the saved episodes is announced', () async {
    final library = open(byteLimit: 100);
    var changes = 0;
    final subscription = library.changes.listen((_) => changes++);
    addTearDown(subscription.cancel);

    Future<int> countAfter(Future<void> Function() action) async {
      final before = changes;
      await action();
      // A broadcast stream delivers on a later microtask.
      await Future<void>.delayed(Duration.zero);
      return changes - before;
    }

    expect(
      await countAfter(() => library.writeEpisode(_episode('OLD', pages: 2))),
      1,
    );
    expect(
      await countAfter(
        () => library.writePage(
          episodePageKey(_pageUrl('OLD', 1)),
          _bytes(40, 1),
        ),
      ),
      0,
    );
    // The last page it lacked makes the episode readable offline.
    expect(
      await countAfter(
        () => library.writePage(
          episodePageKey(_pageUrl('OLD', 2)),
          _bytes(40, 2),
        ),
      ),
      1,
    );
    // Writing a page the device already holds completes nothing.
    expect(
      await countAfter(
        () => library.writePage(
          episodePageKey(_pageUrl('OLD', 2)),
          _bytes(40, 2),
        ),
      ),
      0,
    );
    expect(await countAfter(() => library.writeEpisode(_episode('NEW'))), 1);
    // Over the limit, so the first episode is evicted.
    expect(
      await countAfter(
        () => library.writePage(
          episodePageKey(_pageUrl('NEW', 1)),
          _bytes(80, 2),
        ),
      ),
      1,
    );
    expect(await countAfter(() => library.removeEpisode(_seriesId, 'NEW')), 1);
    expect(await countAfter(library.clear), 1);
  });

  test('the byte limit drops the least recently confirmed episode', () async {
    final library = open(byteLimit: 128);
    await library.writeEpisode(
      _episode('OLD', checkedAt: DateTime.utc(2026, 8)),
    );
    await library.writePage(episodePageKey(_pageUrl('OLD', 1)), _bytes(80, 1));
    await library.writeEpisode(
      _episode('NEW', checkedAt: DateTime.utc(2026, 9)),
    );
    await library.writePage(episodePageKey(_pageUrl('NEW', 1)), _bytes(80, 2));

    expect(await library.readEpisode(_seriesId, 'OLD'), isNull);
    expect(await library.readPage(episodePageKey(_pageUrl('OLD', 1))), isNull);
    expect(await library.readEpisode(_seriesId, 'NEW'), isNotNull);
    expect(
      await library.readPage(episodePageKey(_pageUrl('NEW', 1))),
      hasLength(80),
    );
  });

  test('a page no episode claims is swept before any episode is', () async {
    final library = open(byteLimit: 128);
    await library.writePage(_orphanPageKey, _bytes(80, 1));
    await library.writeEpisode(_episode('KEPT'));
    await library.writePage(episodePageKey(_pageUrl('KEPT', 1)), _bytes(80, 2));

    expect(await library.readPage(_orphanPageKey), isNull);
    expect(await library.readEpisode(_seriesId, 'KEPT'), isNotNull);
  });

  test(
    'readableEpisodeIds leaves out an episode with only some of its pages',
    () async {
      final library = open();
      await library.writeEpisode(_episode('WHOLE', pages: 2));
      await library.writeEpisode(_episode('HALF', pages: 2));
      await library.writePage(
        episodePageKey(_pageUrl('WHOLE', 1)),
        _bytes(64, 1),
      );
      await library.writePage(
        episodePageKey(_pageUrl('WHOLE', 2)),
        _bytes(64, 2),
      );
      await library.writePage(
        episodePageKey(_pageUrl('HALF', 1)),
        _bytes(64, 3),
      );

      expect(await library.readableEpisodeIds(_seriesId, readerId: ''), {
        'WHOLE',
      });
      final storage = await library.readStorage();
      final half = storage.episodes.singleWhere(
        (stored) => stored.episode.detail.episode.id == 'HALF',
      );
      expect((half.savedPages, half.pageCount, half.isWhole), (1, 2, false));
      final whole = storage.episodes.singleWhere(
        (stored) => stored.episode.detail.episode.id == 'WHOLE',
      );
      expect(whole.isWhole, isTrue);

      await library.writePage(
        episodePageKey(_pageUrl('HALF', 2)),
        _bytes(64, 4),
      );

      // A second instance stands in for the next launch, which reads the pages
      // off the disk rather than from anything kept in memory.
      expect(await open().readableEpisodeIds(_seriesId, readerId: ''), {
        'WHOLE',
        'HALF',
      });
    },
  );

  test('a page with no bytes does not complete an episode', () async {
    final library = open();
    final episode = _episode('EMPTY');
    await library.writeEpisode(episode);
    var changes = 0;
    final subscription = library.changes.listen((_) => changes++);
    addTearDown(subscription.cancel);

    await library.writePage(episode.pageKeys.single, Uint8List(0));
    await Future<void>.delayed(Duration.zero);

    expect(changes, 0);
    expect(await library.readableEpisodeIds(_seriesId, readerId: ''), isEmpty);
    final stored = (await library.readStorage()).episodes.single;
    expect((stored.savedPages, stored.isWhole), (0, false));
  });

  test(
    'readableEpisodeIds leaves out a body granted to another reader',
    () async {
      final library = open();
      for (final episode in [
        _episode('FREE'),
        _episode('MINE', ownerId: 'READER1', access: EpisodeAccess.entitled),
        _episode('THEIRS', ownerId: 'READER2', access: EpisodeAccess.entitled),
      ]) {
        await library.writeEpisode(episode);
        for (final key in episode.pageKeys) {
          await library.writePage(key, _bytes(64, 1));
        }
      }

      expect(
        await library.readableEpisodeIds(
          _seriesId,
          readerId: 'READER1',
          now: DateTime.utc(2026, 9),
        ),
        {'FREE', 'MINE'},
      );
    },
  );

  test(
    'readableEpisodeIds leaves out a body past its offline window',
    () async {
      final library = open();
      final episode = _episode(
        'MINE',
        ownerId: 'READER1',
        access: EpisodeAccess.entitled,
        checkedAt: DateTime.utc(2026, 9),
      );
      await library.writeEpisode(episode);
      await library.writePage(episode.pageKeys.single, _bytes(64, 1));

      expect(
        await library.readableEpisodeIds(
          _seriesId,
          readerId: 'READER1',
          now: DateTime.utc(2026, 9).add(offlineGracePeriod * 2),
        ),
        isEmpty,
      );
    },
  );

  test('readableEpisodeIds leaves out a body whose grant has ended', () async {
    final library = open();
    final ends = DateTime.utc(2026, 9, 3);
    final windowed = _episode('WINDOWED', expiresAt: ends);
    final ticketed = _episode(
      'TICKETED',
      ownerId: 'READER1',
      access: EpisodeAccess.entitled,
      expiresAt: ends,
    );
    for (final episode in [windowed, ticketed]) {
      await library.writeEpisode(episode);
      await library.writePage(episode.pageKeys.single, _bytes(64, 1));
    }

    Future<Set<String>> readableAt(DateTime now) =>
        library.readableEpisodeIds(_seriesId, readerId: 'READER1', now: now);

    expect(await readableAt(ends.subtract(const Duration(seconds: 1))), {
      'WINDOWED',
      'TICKETED',
    });
    expect(await readableAt(ends), isEmpty);
  });

  test('dropping a series takes its episodes and pages with it', () async {
    final library = open();
    final pageKey = episodePageKey(_pageUrl('EP1', 1));
    await library.writeSeriesDetail(
      const SeriesDetail(
        series: SeriesItem(
          id: _seriesId,
          title: 'Seed Series 001',
          description: '',
        ),
        episodes: [],
      ),
    );
    await library.writeEpisode(_episode('EP1'));
    await library.writePage(pageKey, _bytes(64, 3));

    await library.removeSeries(_seriesId);

    expect(await library.readSeriesDetail(_seriesId), isNull);
    expect(await library.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await library.readPage(pageKey), isNull);
  });

  test('rewriting a page does not reuse its keystream', () async {
    final library = open();
    final pageKey = episodePageKey(_pageUrl('EP1', 1));
    final file = File('${root.path}/pages/$pageKey.bin');

    await library.writePage(pageKey, _bytes(64, 3));
    final first = await file.readAsBytes();
    await library.writePage(pageKey, _bytes(64, 3));
    final second = await file.readAsBytes();

    expect(first, isNot(second));
    expect(await library.readPage(pageKey), _bytes(64, 3));
  });

  test(
    'readableEpisodeIds refuses a confirmation dated in the future',
    () async {
      final library = open();
      final episode = _episode(
        'MINE',
        ownerId: 'READER1',
        access: EpisodeAccess.entitled,
        checkedAt: DateTime.utc(2026, 10),
      );
      await library.writeEpisode(episode);
      await library.writePage(episode.pageKeys.single, _bytes(64, 1));

      // A clock pushed forward and back would otherwise leave the body inside a
      // window that has not started yet.
      expect(
        await library.readableEpisodeIds(
          _seriesId,
          readerId: 'READER1',
          now: DateTime.utc(2026, 9),
        ),
        isEmpty,
      );
    },
  );

  test('clear leaves nothing behind', () async {
    final library = open();
    final pageKey = episodePageKey(_pageUrl('EP1', 1));
    await library.writeSeriesList(
      const SeriesPage(
        series: [
          SeriesItem(id: _seriesId, title: 'Seed Series 001', description: ''),
        ],
      ),
    );
    await library.writeEpisode(_episode('EP1'));
    await library.writePage(pageKey, _bytes(64, 3));

    await library.clear();

    expect(await library.readSeriesList(), isNull);
    expect(await library.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await library.readPage(pageKey), isNull);
  });

  test(
    'close lets a save already asked for land and stops any later one',
    () async {
      final library = open();
      final pageKey = episodePageKey(_pageUrl('EP1', 1));
      var saved = false;
      unawaited(
        library.writePage(pageKey, _bytes(64, 3)).then((_) => saved = true),
      );

      await library.close();

      expect(saved, isTrue);
      final written = await root
          .list(recursive: true)
          .map((entity) => entity.path)
          .toList();
      await library.writeEpisode(_episode('EP2'));
      expect(
        await root.list(recursive: true).map((entity) => entity.path).toList(),
        unorderedEquals(written),
      );
      expect(await library.readPage(pageKey), isNull);
      expect(await open().readPage(pageKey), isNotNull);
      expect(await open().readEpisode(_seriesId, 'EP2'), isNull);
    },
  );

  test('a device with nowhere to keep a key reads as empty', () async {
    final library = FileOfflineLibrary(
      tenantHost: _tenantHost,
      keys: const _NoDeviceKey(),
      root: () async => root,
    );

    await library.writeEpisode(_episode('EP1'));

    expect(await library.readEpisode(_seriesId, 'EP1'), isNull);
    expect(await library.readSeriesList(), isNull);
    expect(await library.readableEpisodeIds(_seriesId, readerId: ''), isEmpty);
  });

  test('the library keeps its directory out of backups before writing to '
      'it', () async {
    final excluded = <String>[];
    final library = FileOfflineLibrary(
      tenantHost: _tenantHost,
      keys: _FixedDeviceKey(_deviceKey),
      root: () async => root,
      backupExcluder: (directory) async {
        expect(
          root.listSync(recursive: true).whereType<File>(),
          isEmpty,
          reason: 'nothing is written before the directory is excluded',
        );
        excluded.add(directory.path);
      },
    );

    await library.writePage('page-key', _bytes(64, 3));

    expect(excluded, [root.path]);
    expect(await library.readPage('page-key'), isNotNull);
  });

  test('a wipe empties the directory rather than replacing it', () async {
    // What keeps the directory out of backups is a mark on the directory
    // itself, which a directory removed and made again no longer carries. A
    // parent that refuses removals tells the two apart: the first save wipes
    // the library, since no index exists yet.
    final home = await Directory('${root.path}/offline').create();
    await Process.run('chmod', ['a-w', root.path]);
    addTearDown(() => Process.run('chmod', ['u+w', root.path]));
    final library = FileOfflineLibrary(
      tenantHost: _tenantHost,
      keys: _FixedDeviceKey(_deviceKey),
      root: () async => home,
    );

    await library.writePage('page-key', _bytes(64, 3));
    expect(await library.readPage('page-key'), isNotNull);

    await library.clear();
    expect(await library.readPage('page-key'), isNull);
    await library.writePage('page-key', _bytes(64, 4));
    expect(await library.readPage('page-key'), isNotNull);
  });

  test('a device that will not keep the directory out of backups saves '
      'nothing', () async {
    final library = FileOfflineLibrary(
      tenantHost: _tenantHost,
      keys: _FixedDeviceKey(_deviceKey),
      root: () async => root,
      backupExcluder: (_) async =>
          throw const FileSystemException('not excluded from backup'),
    );

    await library.writePage('page-key', _bytes(64, 3));

    expect(await library.readPage('page-key'), isNull);
    expect(root.listSync(recursive: true).whereType<File>(), isEmpty);
  });

  test('a device with nowhere to write reads as empty', () async {
    final library = FileOfflineLibrary(
      tenantHost: _tenantHost,
      keys: _FixedDeviceKey(_deviceKey),
      root: () async => throw const FileSystemException('no such directory'),
    );

    await library.writePage('page-key', _bytes(64, 3));

    expect(await library.readPage('page-key'), isNull);
  });
}
