import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/foundation.dart';
import 'package:publira/api/episode_image_client.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/offline/offline_catalog_repository.dart';
import 'package:publira/offline/offline_library.dart';

/// Why an episode could not be saved for offline reading.
enum EpisodeDownloadFailureKind {
  /// The API or the image routes could not be reached or failed, so trying
  /// again may work.
  network,

  /// The API answered, but not with a body this reader may keep: the episode
  /// is locked, withheld for an age, or gone.
  notReadable,

  /// The pages arrived and the device did not keep them: it is full, or this
  /// platform has nowhere to write.
  storage,
}

class EpisodeDownloadFailure implements Exception {
  const EpisodeDownloadFailure(this.kind, {this.message = ''});

  final EpisodeDownloadFailureKind kind;

  /// Diagnostic only, never shown to the reader.
  final String message;

  @override
  String toString() => 'EpisodeDownloadFailure($kind, $message)';
}

/// Saves a whole episode on the device when the reader asks for it, rather
/// than page by page as they happen to read it.
///
/// It reads the episode through [CatalogRepository.getEpisode], which is what
/// files the body under the reader it was granted to, then fetches every page
/// through an [EpisodeImageClient] that keeps them. A save outlives the screen
/// that started it, so the progress lives here and not in that screen.
class EpisodeDownloader extends ChangeNotifier {
  EpisodeDownloader({
    required this._catalog,
    required this._library,
    required this._readerId,
    this._hdrDisplay,
    this._openImages,
  });

  final CatalogRepository _catalog;
  final OfflineLibrary _library;

  /// The reader a save is for, which is the one the catalog files the body
  /// under.
  final ReaderIdReader _readerId;

  /// Whether the pages are saved in HDR, as the reader would be shown them.
  final HdrDisplay? _hdrDisplay;

  /// Opens the client one save fetches its pages with, held to the origin the
  /// episode's image headers were issued for, which a test replaces to answer
  /// the requests itself. The client has to keep what it fetches in the same
  /// library, which the default one does.
  final EpisodeImageClient Function(Uri? credentialOrigin)? _openImages;

  /// The longest `Retry-After` a save waits out on a refused page.
  ///
  /// A save is something the reader watches, so a refusal asking for longer
  /// fails it instead of leaving a progress bar that does not move; the reader
  /// can start it again, and the pages already on the device are not fetched
  /// twice.
  static const maxPageWait = Duration(minutes: 1);

  /// Share of pages fetched so far, keyed by [savedEpisodeKey].
  final _progress = <String, double>{};
  final _running = <String, Future<void>>{};

  /// Whether any episode is being saved right now.
  bool get isSaving => _progress.isNotEmpty;

  /// How far the save of this episode has come, from 0 to 1, or `null` when
  /// none is running.
  double? progressOf(String seriesPublicId, String episodePublicId) =>
      _progress[savedEpisodeKey(seriesPublicId, episodePublicId)];

  /// Saves the episode with all its pages.
  ///
  /// A second call for an episode already being saved joins the first rather
  /// than fetching every page twice. Its titles are kept in [locale], the
  /// reader's, as a read of the episode would show them.
  ///
  /// Throws [EpisodeDownloadFailure].
  Future<void> save(
    String seriesPublicId,
    String episodePublicId, {
    required String locale,
  }) {
    final key = savedEpisodeKey(seriesPublicId, episodePublicId);
    return _running[key] ??= _save(
      key,
      seriesPublicId,
      episodePublicId,
      locale,
    );
  }

  Future<void> _save(
    String key,
    String seriesPublicId,
    String episodePublicId,
    String locale,
  ) async {
    _progress[key] = 0;
    notifyListeners();
    EpisodeImageClient? images;
    // Read in the same turn as the catalog reads it, so the body is looked for
    // under the reader it was filed for.
    final reader = _readerId();
    try {
      final EpisodeDetail? detail;
      try {
        detail = await _catalog.getEpisode(
          seriesPublicId,
          episodePublicId,
          locale: locale,
        );
      } on CatalogFailure catch (failure) {
        throw EpisodeDownloadFailure(
          EpisodeDownloadFailureKind.network,
          message: '$failure',
        );
      }
      if (detail == null ||
          (detail.access != EpisodeAccess.free &&
              detail.access != EpisodeAccess.entitled)) {
        throw EpisodeDownloadFailure(
          EpisodeDownloadFailureKind.notReadable,
          message: 'access: ${detail?.access}',
        );
      }
      // The catalog decides what the device keeps, and it files no body it
      // could not hold against this reader, such as one a guest read of a
      // series behind an age rating. Fetching the pages of such a body would
      // only leave them unclaimed.
      await _ensureKept(seriesPublicId, episodePublicId, reader);
      final origin = detail.imageRequestOrigin;
      final client =
          _openImages?.call(origin) ??
          EpisodeImageClient(
            pages: _library,
            credentialOrigin: origin,
            hdr: _hdrDisplay?.value ?? false,
          );
      images = client;
      final pages = detail.images;
      for (var index = 0; index < pages.length; index++) {
        // A reader who signed out or deleted their account meanwhile left
        // nothing for the rest of the pages to be kept for.
        if (_readerId() != reader) {
          throw const EpisodeDownloadFailure(
            EpisodeDownloadFailureKind.notReadable,
            message: 'the reader the episode was saved for has left',
          );
        }
        final url = pages[index].url;
        // An episode the reader turned through part of holds those pages
        // already, and finishing it fetches only the rest.
        if (await _library.readPage(episodePageKey(url)) == null) {
          await _keep(client, url, detail.imageRequestHeaders);
        }
        _progress[key] = (index + 1) / pages.length;
        notifyListeners();
      }
      // The body may have gone while the pages arrived, and one the device no
      // longer holds for this reader is not one to report as saved.
      await _ensureKept(seriesPublicId, episodePublicId, reader);
    } finally {
      images?.close();
      _progress.remove(key);
      unawaited(_running.remove(key));
      notifyListeners();
    }
  }

  /// Throws [EpisodeDownloadFailure] unless the device holds the episode's
  /// body for [reader] to open.
  Future<void> _ensureKept(
    String seriesPublicId,
    String episodePublicId,
    String reader,
  ) async {
    final saved = await _library.readEpisode(seriesPublicId, episodePublicId);
    if (saved == null ||
        !isReadableOffline(saved, readerId: reader, now: clock.now())) {
      throw const EpisodeDownloadFailure(
        EpisodeDownloadFailureKind.notReadable,
        message: 'the library did not keep the episode for this reader',
      );
    }
  }

  /// Keeps the page at [url], asking for it again once a rate limit's wait
  /// has passed.
  ///
  /// The pages of an episode go out one after another, so a long episode can
  /// outrun the allowance image-server gives a client partway through, and
  /// the rest of it is served once the wait it names is over.
  Future<void> _keep(
    EpisodeImageClient images,
    Uri url,
    Map<String, String> headers,
  ) async {
    while (true) {
      try {
        await images.keep(url, headers: headers);
        return;
      } on EpisodeImageException catch (error) {
        final wait = error.retryAfter;
        if (error.kind == EpisodeImageFailureKind.rateLimited &&
            wait != null &&
            wait <= maxPageWait) {
          await Future<void>.delayed(wait);
          continue;
        }
        throw EpisodeDownloadFailure(
          error.kind == EpisodeImageFailureKind.storage
              ? EpisodeDownloadFailureKind.storage
              : EpisodeDownloadFailureKind.network,
          message: '$error',
        );
      }
    }
  }
}
