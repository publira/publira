import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/episode_image_client.dart';
import 'package:publira/api/image_cipher.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/pictures/picture_overlay.dart';
import 'package:publira/viewer/episode_image.dart';
import 'package:publira/viewer/episode_reader.dart';

import 'support/jwt_fixture.dart';
import 'support/puzzle_rendition.dart';

/// A 4x4 opaque PNG, small enough to inline and real enough for the engine to
/// decode into a frame.
final _png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGM4'
  'EaDxHxkzkC4AAMJ4I/G8zaebAAAAAElFTkSuQmCC',
);

const _keyId = 'cache-key-0001';

final _page = EpisodeImageItem(
  id: 'PAGE0001',
  url: Uri.parse('http://images.test/images/episodes/PAGE0001'),
  displayOrder: 1,
  width: 4,
  height: 4,
);

void main() {
  final readerToken = jwtWithSubject('USRPUBLIC0001');
  final headers = {
    'x-forwarded-host': 'localhost',
    'authorization': 'Bearer $readerToken',
  };

  TestWidgetsFlutterBinding.ensureInitialized();
  tearDown(() => imageCache.clear());

  testWidgets('an encrypted page is decrypted and drawn', (tester) async {
    final client = EpisodeImageClient(
      credentialOrigin: _page.url,
      httpClient: MockClient(
        (_) async => http.Response.bytes(
          decryptImageBytes(
            ciphertext: _png,
            keyId: _keyId,
            subject: 'USRPUBLIC0001',
            token: readerToken,
          ),
          200,
          headers: const {
            imageEncryptionHeader: imageEncryptionAlgorithm,
            imageContentTypeHeader: 'image/png',
            imageKeyIdHeader: _keyId,
          },
        ),
      ),
    );

    await _pumpReader(tester, client: client, headers: headers);
    final drawn = await _drawnImage(tester);

    expect(drawn, isNotNull);
    expect(drawn?.width, 4);
    expect(find.byKey(const ValueKey('episode-page-error')), findsNothing);
  });

  testWidgets('a free page is drawn for a reader with no credential', (
    tester,
  ) async {
    // Nothing to lose to the `Authorization` header: the material is the media
    // token the API put on the free page's own URL, whose subject names the
    // episode's readers collectively rather than any one of them.
    final freeToken = jwtWithSubject('anonymous-free-episode');
    final client = EpisodeImageClient(
      httpClient: MockClient(
        (_) async => http.Response.bytes(
          decryptImageBytes(
            ciphertext: _png,
            keyId: _keyId,
            subject: 'anonymous-free-episode',
            token: freeToken,
          ),
          200,
          headers: const {
            imageEncryptionHeader: imageEncryptionAlgorithm,
            imageContentTypeHeader: 'image/png',
            imageKeyIdHeader: _keyId,
          },
        ),
      ),
    );

    await _pumpReader(
      tester,
      client: client,
      headers: const {'x-forwarded-host': 'localhost'},
      page: EpisodeImageItem(
        id: _page.id,
        url: Uri.parse('${_page.url}?$mediaTokenQueryParam=$freeToken'),
        displayOrder: _page.displayOrder,
        width: _page.width,
        height: _page.height,
      ),
    );

    expect((await _drawnImage(tester))?.width, 4);
    expect(find.byKey(const ValueKey('episode-page-error')), findsNothing);
  });

  testWidgets('a plaintext page is drawn the same way', (tester) async {
    // The reader has to keep working when a server instance a rolling
    // deploy has not replaced yet answers with the image itself.
    final client = EpisodeImageClient(
      httpClient: MockClient(
        (_) async => http.Response.bytes(
          _png,
          200,
          headers: const {'content-type': 'image/png'},
        ),
      ),
    );

    await _pumpReader(tester, client: client, headers: headers);

    expect((await _drawnImage(tester))?.width, 4);
  });

  testWidgets('a page that cannot be decrypted offers a retry', (tester) async {
    // The response claims a stream this build cannot reverse, so the page
    // fails on its own rather than taking the reader down with it.
    final client = EpisodeImageClient(
      httpClient: MockClient(
        (_) async => http.Response.bytes(
          _png,
          200,
          headers: const {
            imageEncryptionHeader: 'aes-gcm-v2',
            imageContentTypeHeader: 'image/png',
            imageKeyIdHeader: _keyId,
          },
        ),
      ),
    );

    await _pumpReader(tester, client: client, headers: headers);
    await tester.pump();

    expect(find.byKey(const ValueKey('episode-page-error')), findsOneWidget);
    expect(find.byKey(const ValueKey('episode-page-retry')), findsOneWidget);
    expect(find.byKey(const ValueKey('episode-page-view')), findsOneWidget);
  });

  testWidgets('a rate-limited page says so and holds its retry until '
      'Retry-After has passed', (tester) async {
    var requests = 0;
    final client = EpisodeImageClient(
      httpClient: MockClient((_) async {
        requests++;
        return http.Response('', 429, headers: const {'retry-after': '5'});
      }),
    );

    await _pumpReader(tester, client: client, headers: headers);
    await tester.pump();

    expect(find.byKey(const ValueKey('episode-page-error')), findsOneWidget);
    expect(
      find.text(
        'Too many requests in a short time. '
        'Please wait a moment and try again.',
      ),
      findsOneWidget,
    );
    OutlinedButton retry() => tester.widget<OutlinedButton>(
      find.byKey(const ValueKey('episode-page-retry')),
    );
    expect(retry().onPressed, isNull);

    await tester.pump(const Duration(seconds: 5));
    expect(retry().onPressed, isNotNull);
    expect(requests, 1);
  });

  testWidgets('a failed page keeps its copy off the edges of the page', (
    tester,
  ) async {
    final client = EpisodeImageClient(
      httpClient: MockClient((_) async => http.Response('', 503)),
    );

    await _pumpReader(tester, client: client, headers: headers);
    await tester.pump();

    final error = find.byKey(const ValueKey('episode-page-error'));
    final page = tester.getRect(error);
    final copy = tester.getRect(
      find.descendant(of: error, matching: find.byType(Text)).first,
    );
    expect(copy.left - page.left, greaterThanOrEqualTo(24));
    expect(page.right - copy.right, greaterThanOrEqualTo(24));
  });

  test('two providers for the same page under the same credential match', () {
    final client = EpisodeImageClient(
      httpClient: MockClient((_) async => http.Response('', 404)),
    );
    final provider = EpisodeImage(_page.url, headers: headers, client: client);
    final same = EpisodeImage(
      _page.url,
      headers: Map.of(headers),
      // A second transport does not make it a second page.
      client: EpisodeImageClient(
        httpClient: MockClient((_) async => http.Response('', 404)),
      ),
    );

    expect(provider, same);
    expect(provider.hashCode, same.hashCode);
  });

  test('a provider for another reader is a different cache entry', () {
    final client = EpisodeImageClient(
      httpClient: MockClient((_) async => http.Response('', 404)),
    );
    final provider = EpisodeImage(_page.url, headers: headers, client: client);

    expect(
      provider,
      isNot(
        EpisodeImage(
          _page.url,
          headers: {...headers, 'authorization': 'Bearer other'},
          client: client,
        ),
      ),
    );
    expect(
      provider,
      isNot(
        EpisodeImage(
          Uri.parse('${_page.url}?v=2'),
          headers: headers,
          client: client,
        ),
      ),
    );
  });

  test('a provider keeps the media token out of what it prints', () {
    // The token in the query reads the paid body, so a failed page must not
    // write it into the device log or a crash report built from one.
    final token = jwtWithSubject('USRPUBLIC0001');
    final provider = EpisodeImage(
      Uri.parse('${_page.url}?$mediaTokenQueryParam=$token'),
      headers: headers,
      client: EpisodeImageClient(
        httpClient: MockClient((_) async => http.Response('', 404)),
      ),
    );

    expect(provider.toString(), isNot(contains(token)));
    expect(provider.toString(), isNot(contains('?')));
    expect(provider.toString(), contains(_page.url.path));
  });

  testWidgets('a reader never closes a client it was handed', (tester) async {
    final client = _RecordingClient(
      MockClient(
        (_) async => http.Response.bytes(
          _png,
          200,
          headers: const {'content-type': 'image/png'},
        ),
      ),
    );

    await _pumpReader(
      tester,
      client: EpisodeImageClient(httpClient: client),
      headers: headers,
    );
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();

    expect(client.closed, isFalse);
  });

  testWidgets('a reader that was handed a client keeps not owning it', (
    tester,
  ) async {
    // Ownership is settled when the client is adopted. A parent that stops
    // passing one afterwards must not turn the reader into its owner.
    final client = _RecordingClient(
      MockClient(
        (_) async => http.Response.bytes(
          _png,
          200,
          headers: const {'content-type': 'image/png'},
        ),
      ),
    );

    await _pumpReader(
      tester,
      client: EpisodeImageClient(httpClient: client),
      headers: headers,
    );
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppMessages.supportedLocales,
        home: EpisodeReader(images: [_page], imageHeaders: headers),
      ),
    );
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();

    expect(client.closed, isFalse);
  });

  testWidgets('closing the reader releases its decoded pages', (tester) async {
    final client = EpisodeImageClient(
      httpClient: MockClient(
        (_) async => http.Response.bytes(
          _png,
          200,
          headers: const {'content-type': 'image/png'},
        ),
      ),
    );

    await _pumpReader(tester, client: client, headers: headers);
    await _drawnImage(tester);
    expect(imageCache.currentSize, greaterThan(0));

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();

    expect(imageCache.currentSize, 0);
  });

  group('a page delivered as shuffled tiles', () {
    EpisodeImageClient answering(Uint8List bytes, {required String puzzle}) =>
        EpisodeImageClient(
          httpClient: MockClient(
            (_) async => http.Response.bytes(
              bytes,
              200,
              headers: {'content-type': 'image/png', imagePuzzleHeader: puzzle},
            ),
          ),
        );

    final shuffled = answering(
      shuffledPage.bytes,
      puzzle: shuffledPage.puzzle!.header,
    );
    final composed = find.byWidgetPredicate(
      (widget) => widget is CustomPaint && widget.painter is PuzzlePainter,
    );
    PuzzlePainter painterOf(WidgetTester tester) =>
        tester.widget<CustomPaint>(composed).painter! as PuzzlePainter;

    testWidgets('is drawn from its tiles over the whole page', (tester) async {
      await _pumpReader(tester, client: shuffled, headers: headers);
      // `Image` is given nothing to draw, rather than the tiles as they came.
      expect((await _drawnImage(tester))?.width, 1);

      final painter = painterOf(tester);
      expect(painter.puzzle.header, shuffledPage.puzzle!.header);
      expect((painter.atlas.width, painter.atlas.height), (240, 192));
      expect(tester.getRect(composed), tester.getRect(find.byType(Image)));
      expect(imageCache.currentSizeBytes, 240 * 192 * 4);
    });

    testWidgets('is let go of when the reader closes', (tester) async {
      await _pumpReader(tester, client: shuffled, headers: headers);
      await _drawnImage(tester);
      final atlas = painterOf(tester).atlas;
      expect(atlas.debugDisposed, isFalse);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();

      expect(atlas.debugDisposed, isTrue);
      expect(atlas.debugGetOpenHandleStackTraces(), isEmpty);
      expect(imageCache.currentSize, 0);
    });

    for (final (name, bytes, puzzle) in [
      ('a layout it cannot read', shuffledPage.bytes, 'v2'),
      ('a layout of another image', wholePage, shuffledPage.puzzle!.header),
    ]) {
      testWidgets('with $name offers a retry instead', (tester) async {
        await _pumpReader(
          tester,
          client: answering(bytes, puzzle: puzzle),
          headers: headers,
        );
        final error = find.byKey(const ValueKey('episode-page-error'));
        for (var tries = 0; tries < 200 && error.evaluate().isEmpty; tries++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 20)),
          );
          await tester.pump();
        }

        expect(error, findsOneWidget);
        expect(composed, findsNothing);
      });
    }
  });

  group('the screens either side of the one on display', () {
    // Portrait, so every page has a screen of its own.
    setUp(() {
      final view =
          TestWidgetsFlutterBinding.instance.platformDispatcher.views.first;
      view.physicalSize = const Size(600, 1000);
      view.devicePixelRatio = 1;
    });
    tearDown(
      () => TestWidgetsFlutterBinding.instance.platformDispatcher.views.first
          .reset(),
    );

    testWidgets('are requested before the reader turns to them', (
      tester,
    ) async {
      final requested = <String>{};
      final client = EpisodeImageClient(
        httpClient: MockClient((request) async {
          requested.add(request.url.pathSegments.last);
          return http.Response.bytes(
            _png,
            200,
            headers: const {'content-type': 'image/png'},
          );
        }),
      );

      await _pumpReader(
        tester,
        client: client,
        headers: headers,
        pages: _pages(4),
        initialPageIndex: 1,
      );
      await _waitFor(tester, () => requested.length >= 3);

      expect(requested, {'PAGE0001', 'PAGE0002', 'PAGE0003'});

      await tester.tap(find.byKey(const ValueKey('episode-next-page')));
      await tester.pump();
      await _waitFor(tester, () => requested.contains('PAGE0004'));

      expect(requested, contains('PAGE0004'));
    });

    testWidgets('are released when the reader closes', (tester) async {
      final client = EpisodeImageClient(
        httpClient: MockClient(
          (_) async => http.Response.bytes(
            _png,
            200,
            headers: const {'content-type': 'image/png'},
          ),
        ),
      );

      await _pumpReader(
        tester,
        client: client,
        headers: headers,
        pages: _pages(2),
      );
      await _waitFor(tester, () => imageCache.currentSize >= 2);
      expect(imageCache.currentSize, 2);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();

      expect(imageCache.currentSize, 0);
      expect(imageCache.liveImageCount, 0);
    });

    testWidgets('are released while still loading when the reader closes', (
      tester,
    ) async {
      // Only the page on display answers, so the one either side of it is
      // still pending when the reader goes away.
      final held = Completer<http.Response>();
      final client = EpisodeImageClient(
        httpClient: MockClient((request) async {
          if (request.url.pathSegments.last != 'PAGE0001') {
            return held.future;
          }
          return http.Response.bytes(
            _png,
            200,
            headers: const {'content-type': 'image/png'},
          );
        }),
      );

      await _pumpReader(
        tester,
        client: client,
        headers: headers,
        pages: _pages(2),
      );
      await _drawnImage(tester);
      expect(imageCache.pendingImageCount, 1);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();

      expect(imageCache.pendingImageCount, 0);
      expect(imageCache.currentSize, 0);

      // An answer arriving after the reader closed is not cached either.
      held.complete(
        http.Response.bytes(
          _png,
          200,
          headers: const {'content-type': 'image/png'},
        ),
      );
      await _waitFor(
        tester,
        () => false,
        timeout: const Duration(milliseconds: 200),
      );

      expect(imageCache.currentSize, 0);
    });
  });
}

/// [count] pages, numbered from 1 in their ids and URLs.
List<EpisodeImageItem> _pages(int count) => [
  for (var number = 1; number <= count; number++)
    EpisodeImageItem(
      id: 'PAGE${number.toString().padLeft(4, '0')}',
      url: Uri.parse(
        'http://images.test/images/episodes/PAGE${number.toString().padLeft(4, '0')}',
      ),
      displayOrder: number,
      width: 4,
      height: 4,
    ),
];

/// Lets real asynchronous work run until [done] holds, or [timeout] passes.
Future<void> _waitFor(
  WidgetTester tester,
  bool Function() done, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  final end = DateTime.now().add(timeout);
  while (!done() && DateTime.now().isBefore(end)) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump();
  }
}

/// Passes every request through and records whether it was ever closed.
class _RecordingClient extends http.BaseClient {
  _RecordingClient(this._inner);

  final http.Client _inner;
  var closed = false;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      _inner.send(request);

  @override
  void close() {
    closed = true;
    _inner.close();
  }
}

Future<void> _pumpReader(
  WidgetTester tester, {
  required EpisodeImageClient client,
  required Map<String, String> headers,
  EpisodeImageItem? page,
  List<EpisodeImageItem>? pages,
  int initialPageIndex = 0,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppMessages.supportedLocales,
      // The progress slider along the bottom, shown once there is more than
      // one page, is drawn on a Material.
      home: Material(
        child: EpisodeReader(
          images: pages ?? [page ?? _page],
          imageHeaders: headers,
          imageClient: client,
          initialPageIndex: initialPageIndex,
        ),
      ),
    ),
  );
  await tester.pump();
}

/// The frame the page ended up drawing, or null if it never got one.
///
/// Fetching and decoding are real asynchronous work, so they only run inside
/// [WidgetTester.runAsync]; the pump in between is what lets the arriving
/// frame reach the widget.
Future<ui.Image?> _drawnImage(
  WidgetTester tester, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump();
    final raw = find.byType(RawImage).evaluate();
    if (raw.isNotEmpty) {
      final image = (raw.first.widget as RawImage).image;
      if (image != null) {
        return image;
      }
    }
  }
  return null;
}
