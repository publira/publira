import 'package:flutter/widgets.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/models/campaign_banner.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/published_creator.dart';
import 'package:publira/models/published_label.dart';
import 'package:publira/models/series_classification.dart';
import 'package:publira/models/series_item.dart';

/// How long a search keyword may be, as every `SearchPublished*` RPC measures
/// it: Unicode code points rather than UTF-16 units.
const searchQueryMaxRunes = 100;

/// How many rows one page of the author or the label list holds unless a
/// read asks for fewer, which is also the API's own fallback for a request
/// naming no limit.
const directoryPageLimit = 20;

/// What a series is called, and the locale that title was answered in, named
/// the way [SeriesItem.locale] is.
typedef SeriesTitle = ({String title, String locale});

/// Public catalog reads. Implementations talk to the Connect API or a fake.
///
/// Every read that answers a series title or synopsis, or an episode title,
/// takes the reader's `locale` as a BCP 47 tag, and answers each work in its
/// translation in that locale, else the tenant's default locale's, else its
/// oldest one. [SeriesItem.locale] and [EpisodeItem.locale] name the one each
/// work was answered in, which every work falls back to on its own.
abstract class CatalogRepository {
  /// One page of the configured tenant's published series, by title.
  ///
  /// It is the whole catalog to browse, which is why it is ordered by title
  /// rather than by date: the newest of it stands above as its own shelf, and
  /// a list in the same order would be that shelf again.
  ///
  /// [token] is empty for the first page, and otherwise the
  /// [SeriesPage.nextToken] of the page above the one wanted, passed back
  /// unchanged. Returns an empty page when the tenant has no published series.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesPage> listSeries({required String locale, String token});

  /// One page of the published series whose title or synopsis contains
  /// [query], by title.
  ///
  /// [query] is what the reader typed, trimmed and at most
  /// [searchQueryMaxRunes] long; the API refuses an empty one. [token] is
  /// empty for the first page, and otherwise the [SeriesPage.nextToken] of the
  /// page above the one wanted. A token belongs to the query it was built for,
  /// so a changed keyword starts again at the first page.
  ///
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesPage> searchSeries({
    required String query,
    required String locale,
    String token,
  });

  /// One page of the creators whose name contains [query], by name, narrowed
  /// to those credited on a published series.
  ///
  /// [query] and [token] follow [searchSeries].
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<CreatorPage> searchCreators({required String query, String token});

  /// One page of the labels whose name contains [query], by name, narrowed to
  /// those holding a published series.
  ///
  /// [query] and [token] follow [searchSeries].
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<LabelPage> searchLabels({required String query, String token});

  /// One page of every creator credited on a published series, by name.
  ///
  /// [limit] is how many rows one page holds. [token] is empty for the first
  /// page, and otherwise the [CreatorPage.nextToken] of the page above the one
  /// wanted.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<CreatorPage> listCreators({int limit, String token});

  /// One page of every label the tenant shows in the app, the most recently
  /// registered first. [limit] and [token] follow [listCreators].
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<LabelPage> listLabels({int limit, String token});

  /// The newest published series, at most [limit] of them.
  ///
  /// A read of its own rather than a slice of [listSeries]: the new-arrivals
  /// shelf is in another order, and it loads, fails, and retries on its own.
  /// What a device keeps for reading without a network is the catalog page
  /// rather than this shelf.
  ///
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<List<SeriesItem>> listNewestSeries({
    required int limit,
    required String locale,
  });

  /// One page of the tenant's latest ranking snapshot for [period] and
  /// [ageRating], in the positions that snapshot recorded. Each rating is a
  /// ranking of its own, so the all-ages one holds no rated work.
  ///
  /// [limit] is how many positions one page holds. [token] is empty for the
  /// first page, and otherwise the [RankedSeriesPage.nextToken] of the page
  /// above the one wanted under the same [period] and [ageRating]. The API
  /// refuses a token whose snapshot the retention purge has dropped since, and
  /// the way on from there is the first page of the current ranking.
  ///
  /// [genreId] narrows the ranking to the genre with that public id, whose
  /// positions are counted within the genre. A genre is ranked for all ages
  /// alone, so it goes with [SeriesAgeRating.all]. Empty is the tenant-wide
  /// ranking.
  ///
  /// Empty for a tenant the ranking batch has not run for yet, or a genre it
  /// has not ranked, which is an answer rather than a failure: nothing has
  /// been computed.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<RankedSeriesPage> listRankedSeries({
    required int limit,
    required RankingPeriod period,
    required SeriesAgeRating ageRating,
    required String locale,
    String genreId,
    String token,
  });

  /// The tenant's other published series, most related to the series
  /// [seriesInternalId] names first, at most [limit] of them.
  ///
  /// The API never cuts the list off at the related ones: a series sharing
  /// nothing still takes its place in ranking order. So an empty answer is a
  /// tenant with one series, or a series that has stopped being shown since
  /// the screen read it, which the API answers `not_found` and this answers
  /// with nothing rather than a failure.
  ///
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<List<SeriesItem>> listRelatedSeries(
    String seriesInternalId, {
    required int limit,
    required String locale,
  });

  /// One page of every published series in the tenant's recommendation order:
  /// the latest ranking snapshot first, then the rest newest first, and the
  /// whole of it newest first on a tenant the ranking batch has not run for.
  ///
  /// It is the order every guest is recommended. [limit] is how many series
  /// one page holds. [token] is empty for the first page, and otherwise the
  /// [SeriesPage.nextToken] of the page above the one wanted.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesPage> listRecommendedSeries({
    required int limit,
    required String locale,
    String token,
  });

  /// One page of every published series in the order recommended to the
  /// signed-in reader, from what they did over the last 28 days. A reader the
  /// recommendation batch has computed nothing for is answered the order
  /// [listRecommendedSeries] reads.
  ///
  /// So is a reader who is signed out, or whose session the API refuses, as
  /// the storefront answers a stale session: it should not cost a reader the
  /// shelf a guest would have seen. The refusal still reaches the API
  /// client's listener, so the app signs the reader out as it does for any
  /// other request.
  ///
  /// [limit] and [token] follow [listRecommendedSeries]. A token belongs to
  /// the order it was built in — the reader's own, or the tenant's — and the
  /// API refuses one from the other, which happens when the batch writes or
  /// drops the reader's features between two pages. The way on from that
  /// refusal is the first page again.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesPage> listMyRecommendedSeries({
    required int limit,
    required String locale,
    String token,
  });

  /// Detail for [publicId]. Returns `null` when the series is missing,
  /// unpublished, or not in this tenant (same 404 policy as web-storefront).
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesDetail?> getSeries(String publicId, {required String locale});

  /// What the series [publicId] is called, or `null` when it is missing,
  /// unpublished, or not in this tenant (same 404 policy as [getSeries]).
  ///
  /// The app reads only the ids of what `ListMyFollows` answers, so a row of
  /// what a reader follows is named by a read of its own. It is a name rather
  /// than the series because the reader has not opened the series: reading one
  /// through [getSeries] writes it to the device, and a series the API has
  /// stopped publishing takes the episodes saved under it away, which is not
  /// for a list of names to do.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesTitle?> getSeriesTitle(
    String publicId, {
    required String locale,
  });

  /// What the creator [publicId] is called, or `null` when they are missing,
  /// credited on nothing published, or not in this tenant.
  ///
  /// This is the name a row shows for an author the reader follows, read the
  /// way [getSeriesTitle] reads a series name.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesCreator?> getCreator(String publicId);

  /// The creator [publicId] and one page of the published series credited to
  /// them, by title, or `null` when they are missing or not in this tenant.
  ///
  /// [token] is empty for the first page, and otherwise the
  /// [SeriesPage.nextToken] of the page above the one wanted.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<CreatorDetail?> getCreatorDetail(
    String publicId, {
    required String locale,
    String token,
  });

  /// The label [publicId] and one page of its published series, by title, or
  /// `null` when it is missing or not in this tenant.
  ///
  /// A label whose last series was taken down still answers, with no series,
  /// so a link kept from before keeps opening it.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<LabelDetail?> getLabelDetail(
    String publicId, {
    required String locale,
    String token,
  });

  /// Every genre the tenant curates, in the tenant's genre order, each named
  /// in [locale], the app's as a BCP 47 tag, else in the tenant's default
  /// language.
  ///
  /// A genre no published series carries is still listed, at zero, so a link
  /// to one keeps opening it after its last series is taken down.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<List<PublishedGenre>> listGenres({required String locale});

  /// The campaign banners showing now, in the tenant's own order. Empty when
  /// nothing is scheduled now.
  ///
  /// The read names no reader, so a visitor who never signed in is answered
  /// the same banners.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<List<CampaignBanner>> listCampaignBanners();

  /// The tag [slug] addresses, or `null` when no published series carries it.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<PublishedTag?> getTag(String slug);

  /// One page of the published series carrying the genre [genreId], narrowed
  /// and ordered by [filter], or `null` when the tenant curates no such genre.
  ///
  /// [token] is empty for the first page, and otherwise the
  /// [SeriesPage.nextToken] of the page above the one wanted under the same
  /// [filter]: a token belongs to the filter it was built for.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesPage?> listGenreSeries(
    String genreId, {
    required String locale,
    SeriesListFilter filter,
    String token,
  });

  /// One page of the published series carrying the tag [slug], or `null` when
  /// no published series carries it. [filter] and [token] follow
  /// [listGenreSeries].
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesPage?> listTagSeries(
    String slug, {
    required String locale,
    SeriesListFilter filter,
    String token,
  });

  /// Body of [episodePublicId] for the reader. Returns `null` when the episode
  /// is missing, unpublished, not in this tenant, or belongs to a series other
  /// than [seriesPublicId] (same 404 policy as web-storefront).
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<EpisodeDetail?> getEpisode(
    String seriesPublicId,
    String episodePublicId, {
    required String locale,
  });

  /// The zero-based page the signed-in reader stopped on in
  /// [episodePublicId], or `null` when they stopped nowhere.
  ///
  /// A reader who is signed out has no position: the API keeps one per member
  /// and answers a guest nothing, so the viewer opens at the first page.
  /// The API knows the episode by [episodeInternalId]; the two public ids are
  /// what the device keys its own copy by.
  ///
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<int?> getReadingPosition(
    String seriesPublicId,
    String episodePublicId, {
    required String episodeInternalId,
  });

  /// Records that the signed-in reader stopped on [pageIndex], zero-based over
  /// the episode's pages in reading order.
  ///
  /// A page the episode does not hold is refused by the API, and a guest is
  /// left alone the way [getReadingPosition] leaves them.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<void> saveReadingPosition(
    String seriesPublicId,
    String episodePublicId,
    int pageIndex, {
    required String episodeInternalId,
  });

  /// Records that the signed-in reader finished [episodePublicId]. A re-read
  /// keeps the first record, and a guest is left alone.
  ///
  /// Throws [CatalogFailure] on a transport or unexpected server error, and
  /// on an episode the reader may not read.
  Future<void> markEpisodeAsRead(
    String episodePublicId, {
    required String episodeInternalId,
  });

  /// This signed-in reader's reaction state for the episode
  /// [episodeInternalId] names. A signed-out reader has no private state, so
  /// this returns `null` without a request.
  Future<EpisodeReaction?> getEpisodeReaction(String episodeInternalId);

  /// Adds one reaction press for the signed-in reader. A reaction is never
  /// removed or lowered; the server applies the series' press mode.
  Future<EpisodeReaction> reactToEpisode(String episodeInternalId);

  /// Fires each time a reaction of the signed-in reader lands at the API.
  ///
  /// A reader can press and leave the episode before the press has landed, so
  /// a screen showing their rating can be asked again before it counts. This
  /// is what tells it to ask once more.
  Stream<void> get reactionWrites;

  /// Fires each time a write of the signed-in reader's place lands at the API:
  /// a page they stopped on, or an episode they finished.
  ///
  /// The viewer sends both without waiting for them, the last page as it goes
  /// away, so a screen showing where the reader stands can be asked again
  /// before they have landed. This is what tells it to ask once more.
  Stream<void> get readingProgressWrites;

  /// Where the signed-in reader stands in the series [seriesInternalId] names:
  /// the episode they last moved in, and the episodes they have finished.
  ///
  /// [SeriesProgress.none] for a reader who is signed out, without a request.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<SeriesProgress> getSeriesProgress(
    String seriesInternalId, {
    required String locale,
  });

  /// The signed-in reader's own rating of the series [seriesInternalId] names:
  /// the mean of the scores they gave its episodes, to one decimal.
  ///
  /// `null` for a reader who has reacted to none of them, and for one who is
  /// signed out, without a request. Throws [CatalogFailure] on a transport or
  /// unexpected server error.
  Future<double?> getMySeriesRating(String seriesInternalId);

  /// The series the signed-in reader was in the middle of, newest activity
  /// first, each with the episode to continue from.
  ///
  /// [token] is the cursor from a previous page; empty for the first page.
  /// Empty for a reader who is signed out or in the middle of nothing.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<RecentSeriesPage> listRecentSeries({
    required int limit,
    required String locale,
    String token = '',
  });

  /// The episodes the signed-in reader finished, most recently finished first,
  /// wherever they read them.
  ///
  /// [token] is the cursor from a previous page; empty for the first page.
  /// Empty for a reader who is signed out, without a request.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<EpisodeReadPage> listEpisodeReads({
    required int limit,
    required String locale,
    String token = '',
  });

  /// The episodes published in the series and by the authors the signed-in
  /// reader follows, most recently published first.
  ///
  /// [token] is the cursor from a previous page; empty for the first page.
  /// Empty for a reader who is signed out, without a request.
  /// Throws [CatalogFailure] on a transport or unexpected server error.
  Future<FollowUpdatePage> listFollowUpdates({
    required int limit,
    required String locale,
    String token = '',
  });
}

/// Looks up the [CatalogRepository] installed by [CatalogScope].
class CatalogScope extends InheritedWidget {
  const CatalogScope({
    super.key,
    required this.repository,
    required super.child,
  });

  final CatalogRepository repository;

  static CatalogRepository of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<CatalogScope>();
    assert(scope != null, 'CatalogScope not found');
    return scope!.repository;
  }

  @override
  bool updateShouldNotify(CatalogScope oldWidget) =>
      repository != oldWidget.repository;
}
