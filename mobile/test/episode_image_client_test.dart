import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:publira/api/episode_image_client.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/api/image_cipher.dart';

import 'support/encrypted_puzzle.dart';
import 'support/fake_offline_library.dart';
import 'support/jwt_fixture.dart';
import 'support/page_encryption.dart';
import 'support/puzzle_rendition.dart';

const _pageUrl = 'http://images.test/media/PAGE0001';
const _keyId = 'cache-key-0001';

/// Subject of the media token a free body's image URL carries
/// (`server/internal/auth`.`FreeEpisodeMediaSubject`). It stands in for the
/// reader that path does not have, so it names nobody and is the same for
/// every reader of the episode inside one rotation window.
const _freeSubject = 'anonymous-free-episode';

final _plaintext = Uint8List.fromList(
  List<int>.generate(200, (index) => index % 251),
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final readerToken = jwtWithSubject('USRPUBLIC0001');
  final mediaToken = jwtWithSubject('USRPUBLIC0002');
  final freeToken = jwtWithSubject(_freeSubject);

  /// image-server's stream is its own inverse, so the fixtures are built with
  /// the very function under test. What pins that function to the server is
  /// the known-answer vector in `image_cipher_test.dart`.
  Uint8List encrypted(String token, String subject) => decryptImageBytes(
    ciphertext: _plaintext,
    keyId: _keyId,
    subject: subject,
    token: token,
  );

  Map<String, String> encryptionHeaders({
    String algorithm = xorImageEncryption,
    String contentType = 'image/webp',
    String keyId = _keyId,
  }) => {
    imageEncryptionHeader: algorithm,
    imageContentTypeHeader: contentType,
    imageKeyIdHeader: keyId,
  };

  EpisodeImageClient clientAnswering(
    Future<http.Response> Function(http.Request request) handler, {
    EpisodePageStore? pages,
    Uri? credentialOrigin,
    Duration timeout = const Duration(seconds: 20),
  }) => EpisodeImageClient(
    httpClient: MockClient(handler),
    pages: pages,
    credentialOrigin: credentialOrigin ?? Uri.parse(_pageUrl),
    timeout: timeout,
  );

  Matcher throwsImageException(EpisodeImageFailureKind kind) => throwsA(
    isA<EpisodeImageException>().having((error) => error.kind, 'kind', kind),
  );

  /// Lets the write the client did not wait for land before it is asserted on.
  Future<void> settle() => Future<void>.delayed(Duration.zero);

  test('fetch passes an unencrypted page through untouched', () async {
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        _plaintext,
        200,
        headers: const {'content-type': 'image/webp'},
      ),
    );

    expect((await client.fetch(Uri.parse(_pageUrl))).bytes, _plaintext);
  });

  test(
    'fetch decrypts a page authorized by the Authorization header',
    () async {
      final client = clientAnswering(
        (_) async => http.Response.bytes(
          encrypted(readerToken, 'USRPUBLIC0001'),
          200,
          headers: encryptionHeaders(),
        ),
      );

      final image = await client.fetch(
        Uri.parse(_pageUrl),
        headers: {'authorization': 'Bearer $readerToken'},
      );

      expect(image.bytes, _plaintext);
    },
  );

  test(
    'fetch decrypts a page authorized by the media token in the URL',
    () async {
      final client = clientAnswering(
        (_) async => http.Response.bytes(
          encrypted(mediaToken, 'USRPUBLIC0002'),
          200,
          headers: encryptionHeaders(),
        ),
      );

      final image = await client.fetch(
        Uri.parse('$_pageUrl?$mediaTokenQueryParam=$mediaToken'),
      );

      expect(image.bytes, _plaintext);
    },
  );

  test('fetch prefers the Authorization header over the media token', () async {
    // image-server reads the two in that order and derives the key from the
    // one it picked, so a URL carrying both still decrypts with the header.
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(readerToken, 'USRPUBLIC0001'),
        200,
        headers: encryptionHeaders(),
      ),
    );

    final image = await client.fetch(
      Uri.parse('$_pageUrl?$mediaTokenQueryParam=$mediaToken'),
      headers: {'authorization': 'Bearer $readerToken'},
    );

    expect(image.bytes, _plaintext);
  });

  test('fetch decrypts a free page for a reader with no credential', () async {
    // The API puts a per-episode, per-window media token on a free body's
    // image URL, and image-server encrypts under it. A signed-out reader sends
    // no header, so that token is the whole of the material they hold.
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(freeToken, _freeSubject),
        200,
        headers: encryptionHeaders(),
      ),
    );

    final image = await client.fetch(
      Uri.parse('$_pageUrl?$mediaTokenQueryParam=$freeToken'),
    );

    expect(image.bytes, _plaintext);
  });

  test('fetch decrypts a free page for a signed-in reader', () async {
    // The same URL, read with a bearer. image-server resolves the header
    // first, finds a reader this body is readable by, and encrypts under that
    // token instead of under the free material the URL still carries.
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(readerToken, 'USRPUBLIC0001'),
        200,
        headers: encryptionHeaders(),
      ),
    );

    final image = await client.fetch(
      Uri.parse('$_pageUrl?$mediaTokenQueryParam=$freeToken'),
      headers: {'authorization': 'Bearer $readerToken'},
    );

    expect(image.bytes, _plaintext);
  });

  test('fetch reports a free page whose material it cannot read', () async {
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(freeToken, _freeSubject),
        200,
        headers: encryptionHeaders(),
      ),
    );

    // A `t` that is not a JWT has no subject to derive a key from, which is
    // the same dead end as a URL that carries no `t` at all.
    await expectLater(
      client.fetch(Uri.parse('$_pageUrl?$mediaTokenQueryParam=not-a-jwt')),
      throwsA(
        isA<EpisodeImageException>().having(
          (error) => error.kind,
          'kind',
          EpisodeImageFailureKind.decryption,
        ),
      ),
    );
  });

  test('fetch asks for a rendition this app can decode', () async {
    String? accept;
    final client = clientAnswering((request) async {
      accept = request.headers['accept'];
      return http.Response.bytes(_plaintext, 200);
    });

    await client.fetch(Uri.parse(_pageUrl));

    // Flutter has no AVIF codec, so the converter must not be offered one.
    expect(accept, isNotNull);
    expect(accept, contains('image/webp'));
    expect(accept, isNot(contains('image/avif')));
  });

  test('fetch sends the tenant and reader headers it was given', () async {
    Map<String, String>? sent;
    final client = clientAnswering((request) async {
      sent = request.headers;
      return http.Response.bytes(_plaintext, 200);
    });

    await client.fetch(
      Uri.parse(_pageUrl),
      headers: {
        'x-forwarded-host': 'localhost',
        'authorization': 'Bearer $readerToken',
      },
    );

    expect(sent?['x-forwarded-host'], 'localhost');
    expect(sent?['authorization'], 'Bearer $readerToken');
  });

  group('fetch keeps Authorization to its credential origin', () {
    Future<Map<String, String>?> sentTo(
      String page, {
      Uri? credentialOrigin,
    }) async {
      Map<String, String>? sent;
      final client = clientAnswering((request) async {
        sent = request.headers;
        return http.Response.bytes(_plaintext, 200);
      }, credentialOrigin: credentialOrigin);
      await client.fetch(
        Uri.parse(page),
        headers: {
          'x-forwarded-host': 'localhost',
          'Authorization': 'Bearer $readerToken',
        },
      );
      return sent;
    }

    test('sends it to another page on that origin', () async {
      final sent = await sentTo(
        'http://IMAGES.test:80/images/episodes/PAGE0002',
      );

      expect(sent?['authorization'], 'Bearer $readerToken');
    });

    for (final (name, page) in [
      ('another host', 'http://images.elsewhere.test/media/PAGE0001'),
      ('another scheme', 'https://images.test/media/PAGE0001'),
      ('another port', 'http://images.test:8080/media/PAGE0001'),
    ]) {
      test('leaves it off a page on $name', () async {
        final sent = await sentTo(page);

        expect(
          sent?.keys.map((key) => key.toLowerCase()),
          isNot(contains('authorization')),
        );
        expect(sent?['x-forwarded-host'], 'localhost');
      });
    }

    test('leaves it off every page when it was given no origin', () async {
      Map<String, String>? sent;
      final client = EpisodeImageClient(
        httpClient: MockClient((request) async {
          sent = request.headers;
          return http.Response.bytes(_plaintext, 200);
        }),
      );

      await client.fetch(
        Uri.parse(_pageUrl),
        headers: {'authorization': 'Bearer $readerToken'},
      );

      expect(sent?.containsKey('authorization'), isFalse);
    });

    test('decrypts with the media token when it left the bearer off', () async {
      // The bearer it did not send is not the key the server encrypted under,
      // so the page decrypts with the material the request did carry.
      final client = clientAnswering(
        (_) async => http.Response.bytes(
          encrypted(freeToken, _freeSubject),
          200,
          headers: encryptionHeaders(),
        ),
        credentialOrigin: Uri.parse('http://api.test'),
      );

      final image = await client.fetch(
        Uri.parse('$_pageUrl?$mediaTokenQueryParam=$freeToken'),
        headers: {'authorization': 'Bearer $readerToken'},
      );

      expect(image.bytes, _plaintext);
    });

    test('keep leaves it off a page on another origin', () async {
      Map<String, String>? sent;
      final client = clientAnswering((request) async {
        sent = request.headers;
        return http.Response.bytes(_plaintext, 200);
      }, pages: InMemoryOfflineLibrary());

      await client.keep(
        Uri.parse('http://images.elsewhere.test/media/PAGE0001'),
        headers: {'authorization': 'Bearer $readerToken'},
      );

      expect(sent?.containsKey('authorization'), isFalse);
    });
  });

  test(
    'fetch rejects an encryption algorithm this build cannot reverse',
    () async {
      final client = clientAnswering(
        (_) async => http.Response.bytes(
          _plaintext,
          200,
          headers: encryptionHeaders(algorithm: 'aes-gcm-v2'),
        ),
      );

      await expectLater(
        client.fetch(
          Uri.parse(_pageUrl),
          headers: {'authorization': 'Bearer $readerToken'},
        ),
        throwsA(
          isA<EpisodeImageException>().having(
            (error) => error.kind,
            'kind',
            EpisodeImageFailureKind.decryption,
          ),
        ),
      );
    },
  );

  test('fetch rejects an encrypted page missing its key id', () async {
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(readerToken, 'USRPUBLIC0001'),
        200,
        headers: encryptionHeaders(keyId: ''),
      ),
    );

    await expectLater(
      client.fetch(
        Uri.parse(_pageUrl),
        headers: {'authorization': 'Bearer $readerToken'},
      ),
      throwsImageException(EpisodeImageFailureKind.decryption),
    );
  });

  for (final (name, contentType) in [
    ('without a content type', null),
    ('whose content type is not an image', 'text/html'),
  ]) {
    test('fetch rejects an encrypted page $name', () async {
      final responseHeaders = encryptionHeaders();
      if (contentType == null) {
        responseHeaders.remove(imageContentTypeHeader);
      } else {
        responseHeaders[imageContentTypeHeader] = contentType;
      }
      final client = clientAnswering(
        (_) async => http.Response.bytes(
          encrypted(readerToken, 'USRPUBLIC0001'),
          200,
          headers: responseHeaders,
        ),
      );

      await expectLater(
        client.fetch(
          Uri.parse(_pageUrl),
          headers: {'authorization': 'Bearer $readerToken'},
        ),
        throwsImageException(EpisodeImageFailureKind.decryption),
      );
    });
  }

  test(
    'fetch rejects an encrypted page the request carries no key for',
    () async {
      final client = clientAnswering(
        (_) async => http.Response.bytes(
          encrypted(readerToken, 'USRPUBLIC0001'),
          200,
          headers: encryptionHeaders(),
        ),
      );

      await expectLater(
        client.fetch(Uri.parse(_pageUrl)),
        throwsA(
          isA<EpisodeImageException>().having(
            (error) => error.kind,
            'kind',
            EpisodeImageFailureKind.decryption,
          ),
        ),
      );
    },
  );

  test('fetch reports a page the server refused', () async {
    final client = clientAnswering((_) async => http.Response('denied', 403));

    await expectLater(
      client.fetch(Uri.parse(_pageUrl)),
      throwsA(
        isA<EpisodeImageException>().having(
          (error) => error.kind,
          'kind',
          EpisodeImageFailureKind.response,
        ),
      ),
    );
  });

  test('fetch reports a 429 as a rate limit with its wait', () async {
    final client = clientAnswering(
      (_) async => http.Response('', 429, headers: {'retry-after': '7'}),
    );

    await expectLater(
      client.fetch(Uri.parse(_pageUrl)),
      throwsA(
        isA<EpisodeImageException>()
            .having(
              (error) => error.kind,
              'kind',
              EpisodeImageFailureKind.rateLimited,
            )
            .having(
              (error) => error.retryAfter,
              'retryAfter',
              const Duration(seconds: 7),
            ),
      ),
    );
  });

  test('fetch reports an unreachable image server', () async {
    final client = clientAnswering((_) async {
      throw http.ClientException('connection refused');
    });

    await expectLater(
      client.fetch(Uri.parse(_pageUrl)),
      throwsA(
        isA<EpisodeImageException>().having(
          (error) => error.kind,
          'kind',
          EpisodeImageFailureKind.network,
        ),
      ),
    );
  });

  test('fetch keeps the page it decoded for the next read', () async {
    final pages = InMemoryOfflineLibrary();
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(readerToken, 'USRPUBLIC0001'),
        200,
        headers: encryptionHeaders(),
      ),
      pages: pages,
    );

    await client.fetch(
      Uri.parse(_pageUrl),
      headers: {'authorization': 'Bearer $readerToken'},
    );
    await settle();

    // What is kept is the page, not the stream image-server sent: the key that
    // reverses it belongs to a token that is gone in a day.
    expect(pages.pages[episodePageKey(Uri.parse(_pageUrl))], _plaintext);
  });

  test('keep finishes with the page on the device', () async {
    final pages = InMemoryOfflineLibrary();
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        encrypted(readerToken, 'USRPUBLIC0001'),
        200,
        headers: encryptionHeaders(),
      ),
      pages: pages,
    );

    await client.keep(
      Uri.parse(_pageUrl),
      headers: {'authorization': 'Bearer $readerToken'},
    );

    expect(pages.pages[episodePageKey(Uri.parse(_pageUrl))], _plaintext);
  });

  test('keep reports a device that did not keep the page', () async {
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        _plaintext,
        200,
        headers: const {'content-type': 'image/webp'},
      ),
      pages: _RefusingPageStore(),
    );

    // A store swallows what it could not write, so the page is read back
    // rather than reported as saved on the store's word.
    await expectLater(
      client.keep(Uri.parse(_pageUrl)),
      throwsA(
        isA<EpisodeImageException>().having(
          (error) => error.kind,
          'kind',
          EpisodeImageFailureKind.storage,
        ),
      ),
    );
  });

  test('keep reports a page it could not fetch or find', () async {
    final pages = InMemoryOfflineLibrary();
    final client = clientAnswering((_) async {
      throw http.ClientException('connection refused');
    }, pages: pages);

    await expectLater(
      client.keep(Uri.parse(_pageUrl)),
      throwsA(isA<EpisodeImageException>()),
    );
    expect(pages.pages, isEmpty);
  });

  test(
    'fetch answers from the device when the server cannot be reached',
    () async {
      final pages = InMemoryOfflineLibrary();
      await pages.writePage(episodePageKey(Uri.parse(_pageUrl)), _plaintext);
      final client = clientAnswering((_) async {
        throw http.ClientException('connection refused');
      }, pages: pages);

      expect((await client.fetch(Uri.parse(_pageUrl))).bytes, _plaintext);
    },
  );

  for (final (name, error) in [
    ('a refused socket', const SocketException('connection refused')),
    ('a failed TLS handshake', const HandshakeException('bad certificate')),
  ]) {
    test('fetch answers from the device after $name', () async {
      final pages = InMemoryOfflineLibrary();
      await pages.writePage(episodePageKey(Uri.parse(_pageUrl)), _plaintext);
      final client = clientAnswering((_) async => throw error, pages: pages);

      expect((await client.fetch(Uri.parse(_pageUrl))).bytes, _plaintext);
    });
  }

  test('fetch answers from the device when the request times out', () async {
    final pages = InMemoryOfflineLibrary();
    await pages.writePage(episodePageKey(Uri.parse(_pageUrl)), _plaintext);
    final client = clientAnswering(
      (_) => Completer<http.Response>().future,
      pages: pages,
      timeout: const Duration(milliseconds: 1),
    );

    expect((await client.fetch(Uri.parse(_pageUrl))).bytes, _plaintext);
  });

  test('a page saved under one media token is found under the next', () async {
    final pages = InMemoryOfflineLibrary();
    await pages.writePage(
      episodePageKey(Uri.parse('$_pageUrl?t=first-token')),
      _plaintext,
    );
    final client = clientAnswering((_) async {
      throw http.ClientException('connection refused');
    }, pages: pages);

    expect(
      (await client.fetch(Uri.parse('$_pageUrl?t=second-token'))).bytes,
      _plaintext,
    );
  });

  test(
    'a free page decoded once is drawn again once its material has rotated',
    () async {
      final pages = InMemoryOfflineLibrary();
      var reachable = true;
      final client = clientAnswering((_) async {
        if (!reachable) {
          throw http.ClientException('connection refused');
        }
        return http.Response.bytes(
          encrypted(freeToken, _freeSubject),
          200,
          headers: encryptionHeaders(),
        );
      }, pages: pages);

      await client.fetch(
        Uri.parse('$_pageUrl?$mediaTokenQueryParam=$freeToken'),
      );
      await settle();
      reachable = false;

      // The free material rotates daily and is not written down, so what decides
      // whether a saved free page can be drawn is the page's address, which
      // leaves the token out.
      expect(
        (await client.fetch(
          Uri.parse('$_pageUrl?$mediaTokenQueryParam=next-window-token'),
        )).bytes,
        _plaintext,
      );
    },
  );

  test('fetch reports an unreachable server the device cannot cover', () async {
    final client = clientAnswering((_) async {
      throw http.ClientException('connection refused');
    }, pages: InMemoryOfflineLibrary());

    await expectLater(
      client.fetch(Uri.parse(_pageUrl)),
      throwsA(
        isA<EpisodeImageException>().having(
          (error) => error.kind,
          'kind',
          EpisodeImageFailureKind.network,
        ),
      ),
    );
  });

  test('a device that fails to read leaves the network failure', () async {
    final client = clientAnswering((_) async {
      throw http.ClientException('connection refused');
    }, pages: _RefusingPageStore());

    await expectLater(
      client.fetch(Uri.parse(_pageUrl)),
      throwsImageException(EpisodeImageFailureKind.network),
    );
  });

  test('a refusal is not answered from the device', () async {
    final pages = InMemoryOfflineLibrary();
    await pages.writePage(episodePageKey(Uri.parse(_pageUrl)), _plaintext);
    final client = clientAnswering(
      (_) async => http.Response('denied', 403),
      pages: pages,
    );

    await expectLater(
      client.fetch(Uri.parse(_pageUrl)),
      throwsA(
        isA<EpisodeImageException>().having(
          (error) => error.kind,
          'kind',
          EpisodeImageFailureKind.response,
        ),
      ),
    );
  });

  group('a page asked for in AES', () {
    final atlas = shuffledPage.bytes;
    final layout = shuffledPage.puzzle!.header;

    /// [page] as a server that knows AES answers it, for [token].
    http.Response answer(
      Uint8List page,
      String token,
      String subject, {
      String? layout,
      String? puzzle,
    }) => http.Response.bytes(
      encryptAesPage(
        bytes: page,
        keyId: _keyId,
        subject: subject,
        token: token,
      ),
      200,
      headers: {
        ...encryptionHeaders(algorithm: aesImageEncryption),
        imagePuzzleHeader:
            ?(puzzle ??
            (layout == null
                ? null
                : encryptAesPuzzle(
                    layout: layout,
                    keyId: _keyId,
                    subject: subject,
                    token: token,
                  ))),
      },
    );

    for (final (reader, token, subject, url, headers) in [
      (
        'a signed-in reader',
        readerToken,
        'USRPUBLIC0001',
        Uri.parse('$_pageUrl?w=800'),
        {'authorization': 'Bearer $readerToken'},
      ),
      (
        'a signed-out reader',
        freeToken,
        _freeSubject,
        Uri.parse('$_pageUrl?w=800&$mediaTokenQueryParam=$freeToken'),
        const <String, String>{},
      ),
    ]) {
      for (final (shape, page, layout) in [
        ('whole', _plaintext, null),
        ('as a puzzle', atlas, layout),
      ]) {
        test('is decrypted $shape for $reader and kept', () async {
          standInForNativeAesCtr();
          final pages = InMemoryOfflineLibrary();
          late Uri requested;
          final client = clientAnswering((request) async {
            requested = request.url;
            return answer(page, token, subject, layout: layout);
          }, pages: pages);

          await client.keep(url, headers: headers);
          final image = await client.fetch(url, headers: headers);

          expect(requested.queryParameters, {
            ...url.queryParameters,
            'aes': '1',
          });
          expect(image.bytes, page);
          expect(image.puzzle?.header, layout);
          // The name a build before this one gave it, which still finds it.
          expect(pages.pages.keys, [episodePageKey(url)]);
        });
      }
    }

    test('is asked for in HDR as well', () async {
      late Uri requested;
      final client = clientAnswering((request) async {
        requested = request.url;
        return http.Response.bytes(_plaintext, 200);
      });

      await client.fetch(Uri.parse(_pageUrl), hdr: true);

      expect(requested.queryParameters, {'hdr': '1', 'aes': '1'});
    });

    for (final platform in [TargetPlatform.linux, TargetPlatform.macOS]) {
      test('is asked for without it on ${platform.name}', () async {
        debugDefaultTargetPlatformOverride = platform;
        addTearDown(() => debugDefaultTargetPlatformOverride = null);
        late Uri requested;
        final client = clientAnswering((request) async {
          requested = request.url;
          return http.Response.bytes(
            encrypted(readerToken, 'USRPUBLIC0001'),
            200,
            headers: encryptionHeaders(),
          );
        });

        final image = await client.fetch(
          Uri.parse(_pageUrl),
          headers: {'authorization': 'Bearer $readerToken'},
        );

        expect(requested, Uri.parse(_pageUrl));
        expect(image.bytes, _plaintext);
      });
    }

    for (final (name, stub) in [
      (
        'refuses it',
        () => standInForNativeAesCtr(
          answer: (_) => throw PlatformException(code: 'failed'),
        ),
      ),
      ('has no AES after all', () {}),
    ]) {
      test('fails alone when the platform $name', () async {
        stub();
        final pages = InMemoryOfflineLibrary();
        final client = clientAnswering(
          (request) async => request.url.path.endsWith('2')
              ? http.Response.bytes(_plaintext, 200)
              : answer(atlas, readerToken, 'USRPUBLIC0001', layout: layout),
          pages: pages,
        );
        final headers = {'authorization': 'Bearer $readerToken'};
        final next = Uri.parse('http://images.test/media/PAGE0002');

        await expectLater(
          client.fetch(Uri.parse(_pageUrl), headers: headers),
          throwsImageException(EpisodeImageFailureKind.decryption),
        );
        expect((await client.fetch(next, headers: headers)).bytes, _plaintext);
        await settle();

        expect(pages.pages.keys, [episodePageKey(next)]);
      });
    }

    for (final (name, puzzle) in [
      ('not encrypted', layout),
      (
        'encrypted as the image is',
        base64Url
            .encode(
              encryptAesPage(
                bytes: ascii.encode(layout),
                keyId: _keyId,
                subject: 'USRPUBLIC0001',
                token: readerToken,
              ),
            )
            .replaceAll('=', ''),
      ),
    ]) {
      test('is refused and not kept when its layout is $name', () async {
        standInForNativeAesCtr();
        final pages = InMemoryOfflineLibrary();
        final client = clientAnswering(
          (_) async =>
              answer(atlas, readerToken, 'USRPUBLIC0001', puzzle: puzzle),
          pages: pages,
        );

        await expectLater(
          client.fetch(
            Uri.parse(_pageUrl),
            headers: {'authorization': 'Bearer $readerToken'},
          ),
          throwsImageException(EpisodeImageFailureKind.decryption),
        );
        await settle();

        expect(pages.pages, isEmpty);
      });
    }
  });

  group('a page delivered as shuffled tiles', () {
    final atlas = shuffledPage.bytes;
    final header = shuffledPage.puzzle!.header;
    final url = Uri.parse('$_pageUrl?t=$readerToken&puzzle=1');

    Future<http.Response> unreachable(http.Request _) async =>
        throw http.ClientException('connection refused');

    EpisodeImageClient answering(
      Uint8List bytes, {
      String? puzzle,
      EpisodePageStore? pages,
    }) => clientAnswering(
      (_) async => http.Response.bytes(
        bytes,
        200,
        headers: {imagePuzzleHeader: ?puzzle},
      ),
      pages: pages,
    );

    String encryptedHeader(
      String token,
      String subject, {
      String keyId = _keyId,
    }) => encryptImagePuzzle(
      layout: header,
      keyId: keyId,
      subject: subject,
      token: token,
    );

    /// The atlas as a tenant site answers with it, encrypted for [token].
    Future<http.Response> encryptedAtlas(
      String token,
      String subject, {
      String? puzzle,
    }) async => http.Response.bytes(
      decryptImageBytes(
        ciphertext: atlas,
        keyId: _keyId,
        subject: subject,
        token: token,
      ),
      200,
      headers: {
        ...encryptionHeaders(),
        imagePuzzleHeader: puzzle ?? encryptedHeader(token, subject),
      },
    );

    for (final (name, token, subject) in [
      ('a purchased episode', readerToken, 'USRPUBLIC0001'),
      ('a free episode', freeToken, _freeSubject),
    ]) {
      test('is decrypted with what composes it on $name', () async {
        final address = Uri.parse('$_pageUrl?t=$token&puzzle=1');
        late Uri requested;
        final client = clientAnswering((request) {
          requested = request.url;
          return encryptedAtlas(token, subject);
        });

        final image = await client.fetch(address);

        expect(requested, aesPageUrl(address));
        expect(image.bytes, atlas);
        expect(image.puzzle?.header, header);
      });
    }

    for (final (name, puzzle) in [
      ('is not encrypted', header),
      (
        'is that of another rendition',
        encryptedHeader(readerToken, 'USRPUBLIC0001', keyId: 'cache-key-0002'),
      ),
      (
        'is cut off',
        encryptedHeader(readerToken, 'USRPUBLIC0001').substring(0, 40),
      ),
      ('is empty', ''),
    ]) {
      test('is refused and not kept when its encrypted layout $name', () async {
        final pages = InMemoryOfflineLibrary();
        final client = clientAnswering(
          (_) => encryptedAtlas(readerToken, 'USRPUBLIC0001', puzzle: puzzle),
          pages: pages,
        );

        await expectLater(
          client.fetch(url),
          throwsImageException(EpisodeImageFailureKind.decryption),
        );
        await expectLater(
          client.keep(url),
          throwsImageException(EpisodeImageFailureKind.decryption),
        );
        await settle();

        expect(pages.pages, isEmpty);
      });
    }

    test('opens from the device without the token it came with', () async {
      final pages = InMemoryOfflineLibrary();

      await clientAnswering(
        (_) => encryptedAtlas(readerToken, 'USRPUBLIC0001'),
        pages: pages,
      ).keep(url);
      final image = await clientAnswering(
        unreachable,
        pages: pages,
      ).fetch(Uri.parse('$_pageUrl?t=next-window-token&puzzle=1'));

      expect(image.bytes, atlas);
      expect(image.puzzle?.header, header);
    });

    test('opens from the device as the builds before kept it', () async {
      final pages = InMemoryOfflineLibrary();
      await pages.writePage(
        episodePageKey(url),
        Uint8List.fromList([
          ...'publira-puzzle\n$header\n'.codeUnits,
          ...atlas,
        ]),
      );

      final image = await clientAnswering(unreachable, pages: pages).fetch(url);

      expect(image.bytes, atlas);
      expect(image.puzzle?.header, header);
    });

    test('is told by the header, whatever the URL says', () async {
      final whole = await answering(wholePage).fetch(url);
      expect(whole.bytes, wholePage);
      expect(whole.puzzle, isNull);

      final shuffled = await answering(
        atlas,
        puzzle: header,
      ).fetch(Uri.parse(_pageUrl));
      expect(shuffled.puzzle, isNotNull);
    });

    for (final (name, bytes, puzzle) in [
      ('with no layout', atlas, ''),
      ('in a layout of another version', atlas, 'v2${header.substring(2)}'),
      (
        'in a layout of a larger atlas',
        atlas,
        header.replaceFirst('bleed=8', 'bleed=9'),
      ),
      ('with a page that is whole', wholePage, header),
      ('with no image', _plaintext, header),
    ]) {
      test('is refused and not kept $name', () async {
        final pages = InMemoryOfflineLibrary();
        final client = answering(bytes, puzzle: puzzle, pages: pages);

        await expectLater(
          client.fetch(url),
          throwsImageException(EpisodeImageFailureKind.response),
        );
        await expectLater(
          client.keep(url),
          throwsImageException(EpisodeImageFailureKind.response),
        );
        await settle();

        expect(pages.pages, isEmpty);
      });
    }

    test('opens from the device with what composes it', () async {
      final pages = InMemoryOfflineLibrary();

      await answering(atlas, puzzle: header, pages: pages).keep(url);
      // The tenant may have its pages whole again by then.
      for (final address in [url, Uri.parse(_pageUrl)]) {
        final image = await clientAnswering(
          unreachable,
          pages: pages,
        ).fetch(address);

        expect(image.bytes, atlas);
        expect(image.puzzle?.header, header);
      }
    });

    test('leaves the page saved whole before it readable', () async {
      final pages = InMemoryOfflineLibrary();

      await answering(wholePage, pages: pages).keep(Uri.parse(_pageUrl));
      final image = await clientAnswering(unreachable, pages: pages).fetch(url);

      expect(image.bytes, wholePage);
      expect(image.puzzle, isNull);
    });

    test('takes the place of the one saved whole once it arrives', () async {
      final pages = InMemoryOfflineLibrary();

      await answering(wholePage, pages: pages).keep(Uri.parse(_pageUrl));
      await answering(atlas, puzzle: header, pages: pages).keep(url);

      expect(pages.pages, hasLength(1));
      final image = await clientAnswering(unreachable, pages: pages).fetch(url);
      expect(image.puzzle?.header, header);
    });

    test('is not kept as an image an earlier build would draw', () async {
      final pages = InMemoryOfflineLibrary();
      await answering(atlas, puzzle: header, pages: pages).keep(url);

      await expectLater(
        ui.instantiateImageCodec(pages.pages.values.single),
        throwsA(anything),
      );
    });

    test('saved by a later build in another layout is not drawn', () async {
      final pages = InMemoryOfflineLibrary();
      await answering(atlas, puzzle: header, pages: pages).keep(url);
      final saved = pages.pages.values.single;
      saved[String.fromCharCodes(saved).indexOf('v1;') + 1] = '2'.codeUnitAt(0);

      await expectLater(
        clientAnswering(unreachable, pages: pages).fetch(url),
        throwsImageException(EpisodeImageFailureKind.network),
      );
    });

    test('is not opened from the device over a refusal', () async {
      final pages = InMemoryOfflineLibrary();
      await answering(atlas, puzzle: header, pages: pages).keep(url);

      for (final (status, kind) in [
        (403, EpisodeImageFailureKind.response),
        (503, EpisodeImageFailureKind.response),
        (429, EpisodeImageFailureKind.rateLimited),
      ]) {
        await expectLater(
          clientAnswering(
            (_) async => http.Response('', status),
            pages: pages,
          ).fetch(url),
          throwsImageException(kind),
        );
      }
    });
  });

  test('a page is not confused with one that differs in the query', () async {
    // Only the media token and the form of delivery are dropped from the
    // address, so two pages the API distinguishes by any other field keep their
    // own saved copies.
    expect(
      episodePageKey(Uri.parse('$_pageUrl?size=large')),
      isNot(episodePageKey(Uri.parse('$_pageUrl?size=small'))),
    );
    expect(
      episodePageKey(Uri.parse('$_pageUrl?size=large&t=first-token')),
      episodePageKey(Uri.parse('$_pageUrl?size=large&t=second-token')),
    );
  });

  test('a device that refuses the save still hands over the page', () async {
    final client = clientAnswering(
      (_) async => http.Response.bytes(
        _plaintext,
        200,
        headers: const {'content-type': 'image/webp'},
      ),
      pages: _RefusingPageStore(),
    );

    expect((await client.fetch(Uri.parse(_pageUrl))).bytes, _plaintext);
    // Nothing awaits the save, so a refusal that escaped would surface as an
    // unhandled async error and fail this test rather than the call above.
    await settle();
  });
}

/// [EpisodePageStore] that rejects every call, standing in for a full or
/// locked device.
class _RefusingPageStore implements EpisodePageStore {
  @override
  Future<Uint8List?> readPage(String key) async =>
      throw const FileSystemException('unreadable');

  @override
  Future<void> writePage(String key, Uint8List bytes) async =>
      throw const FileSystemException('device is full');
}
