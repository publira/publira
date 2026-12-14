import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:publira/api/episode_image_client.dart';
import 'package:publira/offline/episode_downloader.dart';
import 'package:publira/offline/offline_catalog_repository.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';

void main() {
  final series = fixtureSeries.last;
  final episode = fixtureDetail(series).episodes.first;

  test('a save stops once the reader it was for has left', () async {
    final library = InMemoryOfflineLibrary();
    var reader = fakeSession.userPublicId;
    final catalog = OfflineCatalogRepository(
      origin: FakeCatalogRepository(
        series: fixtureSeries,
        details: fixtureDetails(),
        episodes: fixtureEpisodes(),
      ),
      library: library,
      readerId: () => reader,
      imageRequestHeaders: fixtureImageHeaders,
    );
    final requests = <Uri>[];
    final firstPage = Completer<void>();
    final downloader = EpisodeDownloader(
      catalog: catalog,
      library: library,
      readerId: () => reader,
      openImages: (credentialOrigin) => EpisodeImageClient(
        pages: library,
        credentialOrigin: credentialOrigin,
        httpClient: MockClient((request) async {
          requests.add(request.url);
          await firstPage.future;
          return http.Response.bytes(Uint8List.fromList([1, 2, 3]), 200);
        }),
      ),
    );

    final saving = downloader.save(series.id, episode.id, locale: 'en');
    while (requests.isEmpty) {
      await pumpEventQueue();
    }
    reader = '';
    firstPage.complete();

    await expectLater(
      saving,
      throwsA(
        isA<EpisodeDownloadFailure>().having(
          (failure) => failure.kind,
          'kind',
          EpisodeDownloadFailureKind.notReadable,
        ),
      ),
    );
    expect(requests, hasLength(1));
    expect(downloader.isSaving, isFalse);
  });
}
