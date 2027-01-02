import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/api/image_cipher.dart';
import 'package:publira/api/origin.dart';
import 'package:publira/api/retry_after.dart';
import 'package:publira/crypto/aes_ctr.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/hdr/hdr_network_image.dart';
import 'package:publira/pictures/encoded_image.dart';
import 'package:publira/pictures/image_puzzle.dart';

/// Why a body page could not be turned into image bytes.
enum EpisodeImageFailureKind {
  /// The request never produced a response, or timed out.
  network,

  /// image-server answered, but not with an image this build can read.
  response,

  /// image-server, or an edge in front of it, answered `429`: it has served as
  /// many pages to this client as it allows for now.
  rateLimited,

  /// The response was encrypted and this reader could not reverse it.
  decryption,

  /// The page arrived and the device did not keep it, which only a save the
  /// reader asked for waits to hear.
  storage,
}

/// A body page that did not arrive as displayable bytes.
class EpisodeImageException implements Exception {
  const EpisodeImageException(this.kind, this.message, {this.retryAfter});

  final EpisodeImageFailureKind kind;
  final String message;

  /// How long a [EpisodeImageFailureKind.rateLimited] refusal asked the app to
  /// wait before asking again, or `null` when it named no wait.
  final Duration? retryAfter;

  @override
  String toString() => 'EpisodeImageException(${kind.name}, $message)';
}

/// Names how the page is composed of the atlas in the body: see [ImagePuzzle].
/// It is encrypted where the body is: see [decryptImagePuzzle].
const imagePuzzleHeader = 'x-publira-image-puzzle';

typedef _CipherMaterial = ({
  String algorithm,
  String keyId,
  String subject,
  String token,
});

/// Fetches one body page from image-server, decrypting it when the response
/// says it is encrypted.
///
/// An encrypted page comes back as `application/octet-stream` with an
/// `X-Publira-Image-Encryption` stream that only the material the request
/// carried can reverse (see [decryptImageBytes]). Where the platform runs AES,
/// the page is asked for in [aesImageEncryption], and what the response names is
/// what it is decrypted with: a server of an earlier release answers with
/// [xorImageEncryption] whatever it is asked for. For a body this reader is
/// entitled to, that material is the credential itself; for a free body it is
/// the media token the API put on the image URL, which is what lets a
/// signed-out reader recover the page. The client reads the `Authorization`
/// bearer first and the media token in the URL only when there is no header,
/// the order image-server resolves the two in, so a signed-in reader's free
/// page still decrypts with the bearer. A response with no such header is
/// passed through untouched, so a reader a rolling deploy still routes to a
/// server instance it has not replaced yet keeps reading.
///
/// A tenant may have its pages delivered as shuffled tiles, in which case what
/// comes back is an atlas to draw the page from. [imagePuzzleHeader] alone tells
/// it from a page that is whole: image-server answers by the setting of the
/// tenant, whatever the URL says. What is kept on the device is the layout as it
/// reads decrypted, so a saved atlas needs no token to be composed.
class EpisodeImageClient {
  EpisodeImageClient({
    http.Client? httpClient,
    this.pages,
    this.credentialOrigin,
    this.hdr = false,
    this.timeout = const Duration(seconds: 20),
  }) : _http = httpClient ?? http.Client();

  /// What the app will accept for a page.
  ///
  /// image-server's converter negotiates the rendition from this header, and
  /// Flutter's codecs do not read AVIF, so the app asks for WebP and leaves
  /// AVIF out rather than taking whatever a browser would. A page asked for in
  /// HDR takes [hdrRenditionAccept] instead.
  static const imageAccept = 'image/webp,image/*;q=0.8,*/*;q=0.5';

  /// Where a page is kept once it has been turned into decodable bytes, and
  /// where one is read from when image-server cannot be reached. `null` on a
  /// run with nowhere to save, which reads online only.
  final EpisodePageStore? pages;

  /// The origin the reader's credential belongs to, and the only one an
  /// `Authorization` header is sent to. A page anywhere else, or every page
  /// when this is `null`, is asked for without it, whatever headers the caller
  /// passed: the headers travel apart from the URLs they are sent to, so
  /// this is the last place that sees both.
  final Uri? credentialOrigin;

  /// Whether pages are asked for in HDR, which the platform draws and Flutter
  /// does not. A page that has no HDR rendition is answered in SDR.
  final bool hdr;

  final Duration timeout;
  final http.Client _http;

  /// Releases the connections this client holds. Anything still in flight is
  /// terminated, which is what a reader leaving an episode wants.
  void close() => _http.close();

  /// Loads [url] with [headers], which name the tenant and, when the reader
  /// is signed in and [url] is on [credentialOrigin], the reader.
  ///
  /// A page that cannot be fetched at all is read from [pages] instead, so an
  /// episode already on the device turns without a network. A page
  /// image-server did answer for is not: the server has spoken, and a refusal
  /// is not something the device may talk its way out of.
  ///
  /// [hdr] is that of the client unless it says otherwise. The page is saved
  /// under one name in either rendition, and what is on the device is told
  /// apart by its bytes.
  Future<EncodedImage> fetch(
    Uri url, {
    Map<String, String> headers = const {},
    bool? hdr,
  }) async {
    final (image, saving) = await _load(url, headers, hdr: hdr ?? this.hdr);
    // Saving is not what the reader is waiting for, and a device that cannot
    // save still has the page in hand.
    unawaited(saving);
    return image;
  }

  /// Loads [url] the way [fetch] does, and finishes once the page is on the
  /// device rather than once it is in hand.
  ///
  /// This is what saving an episode ahead of time waits on: the reader is
  /// told the episode is saved, so the pages have to be there when they are.
  /// A store is best effort and swallows what it could not write, so the page
  /// is read back rather than taken on the store's word; a device that has
  /// nowhere to keep it reports the failure the reader is waiting on.
  ///
  /// A page the device does not decode in HDR is kept in SDR: the reader may open
  /// it without the network, when it is too late to ask for another rendition.
  Future<void> keep(Uri url, {Map<String, String> headers = const {}}) async {
    final store = pages;
    final (_, saving) = await _load(
      url,
      headers,
      hdr: hdr,
      onlyDecodable: true,
    );
    await saving;
    if (await _read(store, episodePageKey(url)) == null) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.storage,
        'the device did not keep the page at $url',
      );
    }
  }

  /// The page, and the save of it to [pages] when it came off the network. With
  /// [onlyDecodable], a page the device does not decode in HDR is loaded in SDR
  /// instead.
  Future<(EncodedImage, Future<void>)> _load(
    Uri url,
    Map<String, String> requested, {
    required bool hdr,
    bool onlyDecodable = false,
  }) async {
    final headers = _forOrigin(url, requested);
    final rendition = hdr ? hdrRenditionUrl(url) : url;
    late final http.Response response;
    try {
      response = await _http
          .get(
            hasNativeAesCtr ? aesPageUrl(rendition) : rendition,
            headers: {
              ...headers,
              'accept': hdr ? hdrRenditionAccept : imageAccept,
            },
          )
          .timeout(timeout);
    } on TimeoutException {
      return (await _saved(url, 'image request timed out'), _nothing);
    } on IOException catch (error) {
      // Every `dart:io` failure of the request itself lands here, not only a
      // refused socket: `IOClient` re-throws a TLS `HandshakeException` as it
      // is, and a page the request never reached is a page to read off the
      // device.
      return (await _saved(url, '$error'), _nothing);
    } on http.ClientException catch (error) {
      return (await _saved(url, error.message), _nothing);
    }

    if (response.statusCode == HttpStatus.tooManyRequests) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.rateLimited,
        'image request was rate limited',
        retryAfter: retryAfterOf(response.headers),
      );
    }
    if (response.statusCode != HttpStatus.ok) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.response,
        'image request failed with ${response.statusCode}',
      );
    }
    final material = _cipherMaterial(url, headers, response);
    final puzzle = await _puzzleOf(response, material);
    final image = EncodedImage(
      material == null
          ? response.bodyBytes
          : await _decrypt(response.bodyBytes, material),
      puzzle: puzzle,
    );
    if (isHdrRendition(image.bytes)) {
      if (onlyDecodable && hdr && !await HdrPicture.decodes(image)) {
        return _load(url, requested, hdr: false);
      }
    } else if (puzzle != null) {
      await _requireAtlasOf(puzzle, image.bytes);
    }
    final store = pages;
    return (
      image,
      store == null ? _nothing : _save(store, episodePageKey(url), image),
    );
  }

  Future<Uint8List> _decrypt(Uint8List bytes, _CipherMaterial material) =>
      material.algorithm == aesImageEncryption
      ? _onPlatform(
          decryptAesImageBytes(
            ciphertext: bytes,
            keyId: material.keyId,
            subject: material.subject,
            token: material.token,
          ),
        )
      : decryptImageBytesInBackground(
          ciphertext: bytes,
          keyId: material.keyId,
          subject: material.subject,
          token: material.token,
        );

  /// What the platform decrypted, or the failure of this one page when it did
  /// not.
  Future<T> _onPlatform<T>(Future<T> decrypted) async {
    try {
      return await decrypted;
    } on PlatformException catch (error) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.decryption,
        'the platform did not decrypt the page: $error',
      );
    } on MissingPluginException catch (error) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.decryption,
        'the platform does not decrypt pages: $error',
      );
    }
  }

  /// The puzzle [response] states, or `null` when its page is whole. It is
  /// decrypted with [material] when there is any.
  Future<ImagePuzzle?> _puzzleOf(
    http.Response response,
    _CipherMaterial? material,
  ) async {
    final header = response.headers[imagePuzzleHeader];
    if (header == null) {
      return null;
    }
    try {
      return ImagePuzzle.parse(
        material == null ? header : await _decryptPuzzle(header, material),
      );
    } on FormatException catch (error) {
      throw EpisodeImageException(
        material == null
            ? EpisodeImageFailureKind.response
            : EpisodeImageFailureKind.decryption,
        'the page cannot be composed: $error',
      );
    }
  }

  Future<String> _decryptPuzzle(
    String header,
    _CipherMaterial material,
  ) async => material.algorithm == aesImageEncryption
      ? await _onPlatform(
          decryptAesImagePuzzle(
            header: header,
            keyId: material.keyId,
            subject: material.subject,
            token: material.token,
          ),
        )
      : decryptImagePuzzle(
          header: header,
          keyId: material.keyId,
          subject: material.subject,
          token: material.token,
        );

  /// Refuses [bytes] that are not an atlas of the size [puzzle] states, before
  /// they are kept on the device as a page that never opens.
  ///
  /// On the web, which keeps none and reads no size ahead of decoding, the
  /// viewer finds out as it decodes them.
  Future<void> _requireAtlasOf(ImagePuzzle puzzle, Uint8List bytes) async {
    if (kIsWeb) {
      return;
    }
    final int width;
    final int height;
    final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
    try {
      final descriptor = await ui.ImageDescriptor.encoded(buffer);
      width = descriptor.width;
      height = descriptor.height;
      descriptor.dispose();
    } catch (error) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.response,
        'the atlas is no image: $error',
      );
    } finally {
      buffer.dispose();
    }
    if (width != puzzle.atlasWidth || height != puzzle.atlasHeight) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.response,
        'an atlas of ${width}x$height is not the one of its puzzle: '
        '${puzzle.header}',
      );
    }
  }

  static final Future<void> _nothing = Future<void>.value();

  /// [headers] without `Authorization` unless [url] is on [credentialOrigin].
  Map<String, String> _forOrigin(Uri url, Map<String, String> headers) {
    final origin = credentialOrigin;
    if (origin != null && sameOrigin(url, origin)) {
      return headers;
    }
    return {
      for (final entry in headers.entries)
        if (entry.key.toLowerCase() != 'authorization') entry.key: entry.value,
    };
  }

  /// Hands [image] to [store] without letting a refusal reach the zone.
  ///
  /// [fetch] does not await this, so an escaping error would surface as a
  /// crash for a save the reader is not waiting on — and the store is an
  /// interface any implementation may satisfy, so the guarantee belongs here
  /// rather than in each of them.
  Future<void> _save(
    EpisodePageStore store,
    String key,
    EncodedImage image,
  ) async {
    try {
      await store.writePage(key, image.toStored());
    } catch (_) {
      return;
    }
  }

  /// The saved page for [url], or the network failure [message] describes when
  /// this device holds none.
  Future<EncodedImage> _saved(Uri url, String message) async {
    final saved = await _read(pages, episodePageKey(url));
    if (saved != null) {
      return saved;
    }
    throw EpisodeImageException(EpisodeImageFailureKind.network, message);
  }

  /// The page [store] holds under [key], or `null` when it holds none, holds an
  /// empty one or an atlas this build cannot compose, or fails to read it.
  ///
  /// Callers handle [EpisodeImageException] alone, so what a store throws stops
  /// here for the reason [_save] gives.
  Future<EncodedImage?> _read(EpisodePageStore? store, String key) async {
    try {
      final page = await store?.readPage(key);
      return page == null || page.isEmpty
          ? null
          : EncodedImage.fromStored(page);
    } catch (_) {
      return null;
    }
  }

  /// What [response] is decrypted with, or `null` when it is not encrypted.
  _CipherMaterial? _cipherMaterial(
    Uri url,
    Map<String, String> headers,
    http.Response response,
  ) {
    // http lowercases response header names, matching the constants.
    final algorithm = response.headers[imageEncryptionHeader];
    if (algorithm == null) {
      return null;
    }
    if (algorithm != xorImageEncryption && algorithm != aesImageEncryption) {
      throw EpisodeImageException(
        EpisodeImageFailureKind.decryption,
        'unsupported image encryption algorithm: $algorithm',
      );
    }

    final contentType = response.headers[imageContentTypeHeader] ?? '';
    final keyId = response.headers[imageKeyIdHeader] ?? '';
    final token = _credential(url, headers);
    final subject = token == null ? null : subjectFromJwt(token);
    if (!contentType.startsWith('image/') ||
        keyId.isEmpty ||
        token == null ||
        subject == null) {
      throw const EpisodeImageException(
        EpisodeImageFailureKind.decryption,
        'encrypted image response is missing decryption metadata',
      );
    }

    return (algorithm: algorithm, keyId: keyId, subject: subject, token: token);
  }

  /// The JWT image-server derived the content key from.
  ///
  /// It resolves the request's own credential and prefers the `Authorization`
  /// header over the media token in the query, so the app has to read the two
  /// in the same order to arrive at the same key. A free body is what makes
  /// the second one reachable without a session: its URL carries a media token
  /// issued for the episode rather than for a reader, and a signed-out request
  /// sends no header for that token to lose to.
  String? _credential(Uri url, Map<String, String> headers) {
    for (final entry in headers.entries) {
      if (entry.key.toLowerCase() != 'authorization') {
        continue;
      }
      final value = entry.value.trim();
      if (value.toLowerCase().startsWith('bearer ')) {
        final token = value.substring('bearer '.length).trim();
        if (token.isNotEmpty) {
          return token;
        }
      }
    }
    final mediaToken = url.queryParameters[mediaTokenQueryParam]?.trim() ?? '';
    return mediaToken.isEmpty ? null : mediaToken;
  }
}
