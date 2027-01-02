import 'dart:typed_data';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/episode_image_client.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/api/image_cipher.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/hdr/hdr_network_image.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/pictures/picture_overlay.dart';
import 'package:publira/viewer/episode_reader.dart';

import 'support/connect_fixture_server.dart';
import 'support/fake_offline_library.dart';
import 'support/hdr_rendition.dart';
import 'support/puzzle_rendition.dart';

const _channel = MethodChannel('dev.publira.app/hdr_images');

final _page = EpisodeImageItem(
  id: 'PAGE0001',
  url: Uri.parse('http://images.test/images/episodes/PAGE0001?token=t'),
  displayOrder: 1,
  width: 64,
  height: 96,
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  /// What the app asked the platform for, and the views it created.
  late List<MethodCall> calls;
  late List<Object?> views;
  late List<Object?> params;
  late bool showsHdr;
  late bool decodes;

  /// The size the platform reads from an image.
  late (int, int) decodedSize;

  setUp(() {
    calls = [];
    views = [];
    params = [];
    decodedSize = (64, 96);
    showsHdr = true;
    decodes = true;
    var id = 0;
    messenger
      ..setMockMethodCallHandler(_channel, (call) async {
        calls.add(call);
        return switch (call.method) {
          'showsHdr' => showsHdr,
          'decode' when decodes => {
            'id': id++,
            'byteCount': 1000,
            'width': decodedSize.$1,
            'height': decodedSize.$2,
          },
          'decode' => throw PlatformException(code: 'undecodable'),
          _ => null,
        };
      })
      ..setMockMethodCallHandler(SystemChannels.platform_views, (call) async {
        if (call.method == 'create') {
          final arguments = call.arguments as Map;
          views.add(arguments['viewType']);
          // A copy of its own begins where a list of numbers may.
          final encoded = Uint8List.fromList(arguments['params'] as Uint8List);
          params.add(
            const StandardMessageCodec().decodeMessage(
              ByteData.sublistView(encoded),
            ),
          );
        }
        return null;
      });
  });

  tearDown(() {
    imageCache
      ..clear()
      ..clearLiveImages();
    messenger
      ..setMockMethodCallHandler(_channel, null)
      ..setMockMethodCallHandler(SystemChannels.platform_views, null);
  });

  Iterable<String> methods() => calls.map((call) => call.method);

  group('a page', () {
    late List<http.Request> requests;

    setUp(() => requests = []);

    /// A client whose server has an HDR rendition of every page.
    EpisodeImageClient client({required bool hdr, EpisodePageStore? pages}) =>
        EpisodeImageClient(
          hdr: hdr,
          pages: pages,
          httpClient: MockClient((request) async {
            requests.add(request);
            final asked =
                request.url.queryParameters['hdr'] == '1' &&
                request.headers['accept']!.contains('image/avif');
            return http.Response.bytes(
              asked ? pqRendition : ConnectFixtureServer.pageBytes,
              200,
            );
          }),
        );

    Future<void> pumpReader(WidgetTester tester, EpisodeImageClient client) =>
        tester.pumpWidget(
          MaterialApp(
            localizationsDelegates: appLocalizationsDelegates,
            supportedLocales: AppMessages.supportedLocales,
            home: Scaffold(
              body: EpisodeReader(
                images: [_page],
                imageHeaders: const {},
                imageClient: client,
              ),
            ),
          ),
        );

    test('is asked for in SDR where the screen shows no HDR', () async {
      await client(hdr: false).fetch(_page.url);

      expect(requests.single.url, aesPageUrl(_page.url));
      expect(requests.single.headers['accept'], EpisodeImageClient.imageAccept);
    });

    test('is asked for in HDR with the rest of its URL as it is', () async {
      final image = await client(hdr: true).fetch(_page.url);

      expect(image.bytes, pqRendition);
      expect(requests.single.url.path, _page.url.path);
      expect(requests.single.url.queryParameters, {
        'token': 't',
        'hdr': '1',
        'aes': '1',
      });
      // An SDR answer is made in the format named first.
      expect(requests.single.headers['accept'], startsWith('image/webp,'));
    });

    test('is saved in HDR under the name it has in SDR', () async {
      final library = InMemoryOfflineLibrary();

      await client(hdr: true, pages: library).keep(_page.url);

      expect(await library.readPage(episodePageKey(_page.url)), pqRendition);
      expect(methods(), ['decode', 'release']);
    });

    test('the device does not decode is saved in SDR', () async {
      decodes = false;
      final library = InMemoryOfflineLibrary();

      await client(hdr: true, pages: library).keep(_page.url);

      expect(
        await library.readPage(episodePageKey(_page.url)),
        ConnectFixtureServer.pageBytes,
      );
    });

    testWidgets(
      'in HDR is drawn by the platform until the reader closes',
      (tester) async {
        await pumpReader(tester, client(hdr: true));
        await _pumpUntil(tester, () => views.isNotEmpty);

        expect(views, ['dev.publira.app/hdr_image']);
        expect(calls.single.method, 'decode');
        expect((calls.single.arguments as Map)['image'], pqRendition);

        await tester.pumpWidget(const SizedBox());
        await tester.pump();

        expect(methods(), ['decode', 'release']);
      },
      variant: const TargetPlatformVariant({
        TargetPlatform.android,
        TargetPlatform.iOS,
      }),
    );

    group('delivered as shuffled tiles', () {
      /// A client whose server has an atlas of every page, in HDR and in SDR.
      EpisodeImageClient shuffling() => EpisodeImageClient(
        hdr: true,
        httpClient: MockClient((request) async {
          requests.add(request);
          final atlas = request.url.queryParameters['hdr'] == '1'
              ? shuffledPqRendition
              : shuffledPage;
          return http.Response.bytes(
            atlas.bytes,
            200,
            headers: {imagePuzzleHeader: atlas.puzzle!.header},
          );
        }),
      );

      testWidgets(
        'is composed by the platform',
        (tester) async {
          decodedSize = (128, 192);

          await pumpReader(tester, shuffling());
          await _pumpUntil(tester, () => views.isNotEmpty);

          final layout = (params.single as Map)['puzzle'] as Map;
          expect((layout['width'], layout['height']), (64, 96));
          expect((layout['atlasWidth'], layout['atlasHeight']), (128, 192));
          final tiles = layout['tiles'] as Int32List;
          expect(tiles, hasLength(24 * 6));
          expect(tiles.sublist(6, 12), [16, 0, 16, 16, 72, 136]);

          await tester.pumpWidget(const SizedBox());
          await tester.pump();
          expect(methods(), ['decode', 'release']);
        },
        variant: const TargetPlatformVariant({
          TargetPlatform.android,
          TargetPlatform.iOS,
        }),
      );

      testWidgets('of another size is asked for again in SDR', (tester) async {
        decodedSize = (64, 96);

        await pumpReader(tester, shuffling());
        await _pumpUntilDrawn(tester);

        expect(requests, hasLength(2));
        expect(methods(), ['decode', 'release']);
        expect(views, isEmpty);
        expect(
          find.byWidgetPredicate(
            (widget) =>
                widget is CustomPaint && widget.painter is PuzzlePainter,
          ),
          findsOneWidget,
        );
      });
    });

    testWidgets('with no HDR rendition is drawn by Flutter', (tester) async {
      final sdr = EpisodeImageClient(
        hdr: true,
        httpClient: MockClient(
          (_) async => http.Response.bytes(ConnectFixtureServer.pageBytes, 200),
        ),
      );

      await pumpReader(tester, sdr);
      await _pumpUntilDrawn(tester);

      expect(methods(), isEmpty);
      expect(views, isEmpty);
    });

    testWidgets('the device does not decode is asked for again in SDR', (
      tester,
    ) async {
      decodes = false;

      await pumpReader(tester, client(hdr: true));
      await _pumpUntilDrawn(tester);

      expect(requests.map((request) => request.url.queryParameters['hdr']), [
        '1',
        null,
      ]);
      expect(views, isEmpty);
    });
  });

  group('a cover', () {
    Future<void> pumpCover(WidgetTester tester, HdrDisplay? display) =>
        tester.pumpWidget(
          MaterialApp(
            home: HdrScope(
              display: display,
              child: Center(
                child: SizedBox(
                  width: 100,
                  child: EyeCatchCover(
                    kind: 'series',
                    id: 'SERIES000001',
                    variants: [
                      EyeCatchVariant(
                        variantType: eyeCatchTestType,
                        url: Uri.parse('http://images.test/cover'),
                        width: 400,
                        height: 600,
                      ),
                    ],
                    requestHeaders: const {'x-forwarded-host': 'localhost'},
                    preferredTypes: const [eyeCatchTestType],
                    aspectRatio: 2 / 3,
                  ),
                ),
              ),
            ),
          ),
        );

    ImageProvider<Object> request(WidgetTester tester) {
      final image = tester.widget<Image>(find.byType(Image)).image;
      return (image as ResizeImage).imageProvider;
    }

    testWidgets('follows the screen the app is on', (tester) async {
      final display = HdrDisplay();
      addTearDown(display.dispose);

      await pumpCover(tester, display);
      expect(request(tester), isA<NetworkImage>());

      display.value = true;
      await tester.pump();

      expect(
        request(tester),
        isA<HdrNetworkImage>()
            .having((image) => image.maxWidth, 'maxWidth', 300)
            .having((image) => image.headers, 'headers', {
              'x-forwarded-host': 'localhost',
            }),
      );
    });

    testWidgets('is asked for in SDR where no scope says otherwise', (
      tester,
    ) async {
      await pumpCover(tester, null);

      expect(request(tester), isA<NetworkImage>());
    });
  });

  testWidgets(
    'the display is read again when the app comes back',
    (tester) async {
      final display = await HdrDisplay.connect();
      addTearDown(display.dispose);
      expect(display.value, isTrue);

      showsHdr = false;
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
      }
      await tester.pump();

      expect(display.value, isFalse);
    },
    variant: const TargetPlatformVariant({
      TargetPlatform.android,
      TargetPlatform.iOS,
    }),
  );
}

const eyeCatchTestType = 'portrait';

Future<void> _pumpUntilDrawn(WidgetTester tester) => _pumpUntil(
  tester,
  () => tester
      .widgetList<RawImage>(find.byType(RawImage))
      .any((raw) => raw.image != null),
);

/// Pumps until [condition] holds, letting the engine decode in between, which it
/// does outside the test's clock.
Future<void> _pumpUntil(WidgetTester tester, bool Function() condition) async {
  final waited = Stopwatch()..start();
  while (!condition()) {
    if (waited.elapsed > const Duration(seconds: 10)) {
      fail('Timed out');
    }
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump();
  }
}
