import 'package:publira/api/episode_page_store.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/tenant/tenant_brand.dart';

/// How long an episode the API opened for one reader stays readable without
/// the API confirming the reader still may.
///
/// The device cannot see a purchase lapse or a ticket expire, so a body saved
/// under one would otherwise read forever as long as the reader stays offline.
/// A free episode of a series behind an age rating keeps the same window,
/// since a tenant can have the API open it only to a reader whose age it
/// checked.
const offlineGracePeriod = Duration(days: 7);

/// How many bytes of saved pages one device keeps, 512 MB, before the least
/// recently confirmed episodes are dropped.
///
/// An episode is dropped whole, and the page files no episode claims any more
/// go with it.
const offlineByteLimit = 512 * 1024 * 1024;

/// One episode kept on the device, with what decides whether it may still be
/// opened.
class SavedEpisode {
  const SavedEpisode({
    required this.detail,
    required this.ownerId,
    required this.checkedAt,
    this.expiresAt,
  });

  /// What the reader saw when the API last answered for this episode. Its
  /// [EpisodeDetail.imageRequestHeaders] is empty, because the bearer token
  /// they carried is not something to write to the device and the saved pages
  /// are read off disk rather than fetched.
  final EpisodeDetail detail;

  /// Public id of the reader this body was saved for, empty for a free one
  /// that anyone may read.
  ///
  /// A paid body is readable by whoever the API granted it to, so it stays
  /// closed to a signed-out device and to a second reader on the same phone.
  /// So is a free body of a series behind an age rating: a tenant can have the
  /// API open it only to a reader whose age it checked, and the next one to
  /// hold the phone may not be that reader.
  final String ownerId;

  /// When the API last confirmed this reader may read this body.
  final DateTime checkedAt;

  /// When the grant the body was read under ends, where the API named an end:
  /// the close of the free window that held a priced episode open, or the
  /// expiry of the wait-for-free ticket that opened it. `null` for a grant
  /// that names none, such as a purchase.
  ///
  /// The body closes at this instant even inside [offlineGracePeriod], and
  /// whoever holds the device: the grace window is how long the device trusts
  /// a grant it cannot re-check, and this grant was never going to last that
  /// long.
  final DateTime? expiresAt;

  String get key => savedEpisodeKey(detail.seriesId, detail.episode.id);

  /// Names of the page files this episode owns, in reading order.
  List<String> get pageKeys => [
    for (final image in detail.images) episodePageKey(image.url),
  ];

  /// Whether every page this episode names is among [keys], the page files
  /// the device holds.
  ///
  /// The body is filed as soon as the API answers for it, while its pages
  /// arrive one per page the viewer drew, so an episode read halfway is filed
  /// with half its pages.
  bool isWholeIn(Set<String> keys) => pageKeys.every(keys.contains);
}

/// The last moment [episode] opens without the API confirming the grant again,
/// or `null` for a free body that names no end, which has no such moment.
///
/// It is the sooner of the grant's own end and the grace window.
DateTime? offlineReadableUntil(
  SavedEpisode episode, {
  Duration grace = offlineGracePeriod,
}) {
  final window = episode.ownerId.isEmpty ? null : episode.checkedAt.add(grace);
  final expiresAt = episode.expiresAt;
  if (expiresAt == null || window == null) {
    return expiresAt ?? window;
  }
  return expiresAt.isBefore(window) ? expiresAt : window;
}

/// One saved episode and the bytes its pages hold on the device.
class StoredEpisode {
  const StoredEpisode({
    required this.episode,
    required this.bytes,
    required this.savedPages,
  });

  final SavedEpisode episode;

  /// Size of the page files on the device, which is less than the whole
  /// episode when the reader only turned through part of it.
  final int bytes;

  /// How many of the episode's pages are on the device.
  final int savedPages;

  /// How many pages the episode names.
  int get pageCount => episode.pageKeys.toSet().length;

  /// Whether the episode opens without a network from its first page to its
  /// last.
  bool get isWhole => savedPages >= pageCount;
}

/// What the device spends on saved pages, and the episodes they belong to.
class OfflineStorage {
  const OfflineStorage({
    required this.bytes,
    required this.byteLimit,
    required this.episodes,
  });

  static const empty = OfflineStorage(
    bytes: 0,
    byteLimit: offlineByteLimit,
    episodes: [],
  );

  /// Every page file on the device, counted the way the byte limit counts
  /// them: pages no episode claims any more included.
  final int bytes;

  final int byteLimit;

  /// Saved episodes, most recently confirmed first.
  final List<StoredEpisode> episodes;
}

/// Where one reader stopped inside one episode.
///
/// It is the device's copy of what the API keeps, so it names the reader it
/// belongs to: a position is per member there, and a device that answered one
/// to whoever holds the phone would hand a second reader the first one's page.
class SavedReadingPosition {
  const SavedReadingPosition({required this.readerId, required this.pageIndex});

  /// Public id of the reader who stopped there.
  final String readerId;

  /// Zero-based page of the episode.
  final int pageIndex;
}

/// What one reader did in one episode that the API has not accepted yet.
///
/// It is kept apart from [SavedReadingPosition] because it outlives the saved
/// body: a reader who deletes a download, or whose download is evicted, still
/// finished the episode and still stopped on that page.
class UnsentProgress {
  const UnsentProgress({
    required this.readerId,
    required this.episodeId,
    required this.episodeInternalId,
    this.seriesId = '',
    this.pageIndex,
    this.finished = false,
  });

  /// Public id of the reader whose session alone may send it.
  final String readerId;

  final String episodeId;

  /// Internal id of [episodeId], which the API is sent.
  final String episodeInternalId;

  /// The series [episodeId] is under, which sending a page needs. Empty for
  /// an entry that only carries a finish.
  final String seriesId;

  /// The page the reader last rested on, or `null` when the API holds it.
  final int? pageIndex;

  /// Whether the reader finished the episode without the API recording it.
  final bool finished;

  String get key => unsentProgressKey(readerId, episodeId);

  /// Whether there is nothing left to send.
  bool get isEmpty => pageIndex == null && !finished;

  /// This entry with [later] queued on top of it: the later page replaces the
  /// earlier one, and a finish stays once made.
  UnsentProgress mergedWith(UnsentProgress later) => UnsentProgress(
    readerId: readerId,
    episodeId: episodeId,
    episodeInternalId: episodeInternalId,
    seriesId: later.pageIndex == null ? seriesId : later.seriesId,
    pageIndex: later.pageIndex ?? pageIndex,
    finished: finished || later.finished,
  );

  /// What is left of this entry once the API has accepted [sent].
  ///
  /// The page is dropped only while it is still the one [sent] carried, so a
  /// page queued while [sent] was on its way is sent next. [newest] says no
  /// queued page can be newer than the one sent, as for a page the viewer sent
  /// straight to the API, and drops whichever page is queued.
  UnsentProgress settledBy(UnsentProgress sent, {bool newest = false}) {
    final pageSent =
        sent.pageIndex != null && (newest || sent.pageIndex == pageIndex);
    return UnsentProgress(
      readerId: readerId,
      episodeId: episodeId,
      episodeInternalId: episodeInternalId,
      seriesId: seriesId,
      pageIndex: pageSent ? null : pageIndex,
      finished: finished && !sent.finished,
    );
  }
}

/// Key of [readerId]'s unsent progress in [episodePublicId].
String unsentProgressKey(String readerId, String episodePublicId) =>
    '$readerId/$episodePublicId';

/// Index key of the episode [episodePublicId] under [seriesPublicId].
String savedEpisodeKey(String seriesPublicId, String episodePublicId) =>
    '$seriesPublicId/$episodePublicId';

/// Whether [episode] may still be opened by [readerId] at [now] without the
/// API being reachable.
///
/// A free body has no owner and no window: it stays until the byte limit
/// reaches it. A body saved for a reader — one that needed an entitlement, or
/// a free one of a series behind an age rating — is closed to anyone but that
/// reader, and closes to them too once [offlineGracePeriod] has passed since
/// the API last confirmed it.
/// Either closes at [SavedEpisode.expiresAt] when the grant named an end.
///
/// A body whose access is neither free nor entitled opens for nobody. This
/// build saves none, so one on the device was written by a build that knows an
/// access this one does not, and may close it by a rule this one lacks.
///
/// The window is measured against the device's own clock, which the reader
/// controls. A confirmation dated after [now] is refused rather than trusted,
/// so a clock pushed forward and back cannot mint one; a clock simply held
/// back still reads, and closing that needs a time source the device cannot
/// rewrite. Like the image stream this is a boundary, not DRM: it stops a
/// grant from outliving itself on a device nobody is tampering with.
bool isReadableOffline(
  SavedEpisode episode, {
  required String readerId,
  required DateTime now,
  Duration grace = offlineGracePeriod,
}) {
  final access = episode.detail.access;
  if (access != EpisodeAccess.free && access != EpisodeAccess.entitled) {
    return false;
  }
  final expiresAt = episode.expiresAt;
  if (expiresAt != null && !now.isBefore(expiresAt)) {
    return false;
  }
  if (episode.ownerId.isEmpty) {
    return true;
  }
  if (episode.ownerId != readerId) {
    return false;
  }
  final since = now.difference(episode.checkedAt);
  return !since.isNegative && since <= grace;
}

/// What one device holds for reading without a network.
///
/// Everything the reader opens is kept, so the same screens open again without
/// a network: the catalog list, the series screens behind it, and every
/// episode body that loaded, each saved as it loads. An episode is on the
/// device because it was read, or because the reader saved it from its row on
/// the series screen, which fetches every page at once.
///
/// The API decides. Every read goes to it first, and only its answer refreshes
/// what the device holds; the saved copy is reached only when the API cannot
/// be. A body that comes back locked, or that the API no longer has, is taken
/// off the device along with its pages.
///
/// Every read answers `null` rather than throwing when the device holds
/// nothing, or holds something this build cannot read, so a damaged library
/// degrades to an online-only app instead of failing the screen. Every write
/// is best effort for the same reason.
abstract class OfflineLibrary implements EpisodePageStore {
  /// Fires after the set of saved episodes changes: one saved, removed,
  /// evicted, completed by its last page, or everything cleared.
  ///
  /// A screen marking episodes as saved listens here, because the change it
  /// has to show may come from another screen, such as a deletion on the
  /// downloads screen while the series screen waits under it.
  Stream<void> get changes;

  /// The saved catalog snapshot, or `null` when the device has none.
  ///
  /// It is the first page as the API last answered it, token and all, so a
  /// launch without a network opens on the same rows and still knows there is
  /// a page under them to ask for.
  Future<SeriesPage?> readSeriesList();

  Future<void> writeSeriesList(SeriesPage page);

  /// The brand of the tenant at [tenantHost] as the API last answered it, or
  /// `null` when the device holds none for that tenant.
  ///
  /// A development build pointed at another tenant can be installed over this
  /// one, and must not open in the previous tenant's brand.
  Future<TenantBrand?> readTenantBrand(String tenantHost);

  Future<void> writeTenantBrand(String tenantHost, TenantBrand brand);

  Future<SeriesDetail?> readSeriesDetail(String seriesPublicId);

  Future<void> writeSeriesDetail(SeriesDetail detail);

  /// Drops the series screen and every episode saved under it, pages
  /// included.
  ///
  /// A series the API no longer publishes takes its episodes with it. Leaving
  /// them would keep an unpublished body opening offline, and hold its pages
  /// against the byte limit with no screen left to reach them from.
  Future<void> removeSeries(String seriesPublicId);

  Future<SavedEpisode?> readEpisode(
    String seriesPublicId,
    String episodePublicId,
  );

  Future<void> writeEpisode(SavedEpisode episode);

  Future<void> removeEpisode(String seriesPublicId, String episodePublicId);

  /// The page [readerId] stopped on in [episodePublicId], or `null` when the
  /// device holds none of theirs.
  ///
  /// It is what the viewer resumes at while the API cannot be reached, and it
  /// outlives nothing: a position is dropped with the episode it points into.
  Future<int?> readReadingPosition(
    String seriesPublicId,
    String episodePublicId, {
    required String readerId,
  });

  Future<void> writeReadingPosition(
    String seriesPublicId,
    String episodePublicId, {
    required String readerId,
    required int pageIndex,
  });

  /// What [readerId] did that the API has not accepted yet, oldest first.
  Future<List<UnsentProgress>> readUnsentProgress({required String readerId});

  /// Keeps [progress] until the API accepts it, on top of whatever is already
  /// queued for the same reader and episode.
  Future<void> queueUnsentProgress(UnsentProgress progress);

  /// Drops what the API has accepted of [sent], as
  /// [UnsentProgress.settledBy] decides.
  Future<void> settleUnsentProgress(UnsentProgress sent, {bool newest = false});

  /// Drops everything [readerId] left unsent, which their signing out does:
  /// no later session on this device may send it for them.
  Future<void> forgetUnsentProgress({required String readerId});

  /// Drops where [readerId] stopped in [episodePublicId] and what they left
  /// unsent about it, which taking it out of their reading history does. The
  /// saved body stays.
  Future<void> forgetEpisodeProgress(
    String seriesPublicId,
    String episodePublicId, {
    required String readerId,
  });

  /// Does what [forgetEpisodeProgress] does, for every episode at once.
  Future<void> forgetAllProgress({required String readerId});

  /// Drops everything the device holds for [readerId] alone: the episodes
  /// saved for them, with the pages no other episode claims, every position
  /// they stopped at, and what they left unsent.
  ///
  /// The deletion of their account does this. A signing out does not: what
  /// is saved for a reader is closed to everyone else already, and is what
  /// they read offline once they sign back in. A deleted account can never
  /// sign back in, so what was saved for it would only hold its pages against
  /// the byte limit, with no screen but the downloads list's "delete all" to
  /// reach them from.
  ///
  /// The free bodies and the catalog stay, because they were never this
  /// reader's: whoever holds the device next reads them alike.
  ///
  /// What is still on its way for [readerId] once this has run — a save of
  /// a whole episode, a read answered after the account went, a position —
  /// is refused rather than filed again, for as long as this library is open.
  Future<void> forgetReader({required String readerId});

  /// Episodes of [seriesPublicId] this device could open right now for
  /// [readerId] with every page on it, which is what the series screen marks
  /// as saved.
  ///
  /// An episode filed with only some of its pages is left out, so its row
  /// offers the save that fetches the rest.
  Future<Set<String>> readableEpisodeIds(
    String seriesPublicId, {
    required String readerId,
    DateTime? now,
  });

  /// What the saved pages spend on the device, for the downloads screen.
  ///
  /// It answers [OfflineStorage.empty] rather than `null` on a device that
  /// cannot read its library, which holds nothing as far as the reader can
  /// tell.
  Future<OfflineStorage> readStorage();

  /// Drops every saved episode and screen, pages included.
  ///
  /// Unsent progress stays: deleting downloads does not undo what the reader
  /// read.
  Future<void> clear();
}
