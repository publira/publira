import 'dart:async';
import 'dart:math';

import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/models/campaign_banner.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/published_creator.dart';
import 'package:publira/models/published_label.dart';
import 'package:publira/models/series_classification.dart';
import 'package:publira/models/series_item.dart';

/// In-memory [CatalogRepository] for widget tests.
class FakeCatalogRepository implements CatalogRepository {
  FakeCatalogRepository({
    this.series = const [],
    this.seriesPageSize = 20,
    this.newestSeries = const [],
    this.rankedSeries = const [],
    this.dailyRankedSeries,
    this.genreRankedSeries = const {},
    this.rankedSeriesPageSize = 20,
    this.relatedSeries = const {},
    this.recommendedSeries = const [],
    this.myRecommendedSeries,
    this.recommendedSeriesPageSize = 20,
    this.recommendedSeriesError,
    this.recommendedSeriesMoreError,
    this.details = const {},
    this.episodes = const {},
    this.recentSeries = const [],
    this.seriesProgress = const {},
    this.mySeriesRatings = const {},
    this.episodeReads = const [],
    this.followUpdates = const [],
    this.readingPositions = const {},
    this.searchResults = const [],
    this.creatorSearchResults = const [],
    this.labelSearchResults = const [],
    this.searchPageSize = 20,
    this.publishedCreators = const {},
    this.publishedLabels = const {},
    this.creatorList = const [],
    this.labelList = const [],
    this.directoryPageSize = 20,
    this.creatorListError,
    this.labelListError,
    this.directoryMoreError,
    this.detailSeries = const {},
    this.detailSeriesPageSize = 20,
    this.listError,
    this.listMoreError,
    this.searchError,
    this.searchMoreError,
    this.creatorSearchError,
    this.labelSearchError,
    this.creatorDetailError,
    this.labelDetailError,
    this.detailSeriesMoreError,
    this.detailGoneAfterFirstPage = false,
    this.newestSeriesError,
    this.rankedSeriesError,
    this.rankedSeriesMoreError,
    this.relatedSeriesError,
    this.detailError,
    this.episodeError,
    this.readingPositionError,
    this.markReadError,
    this.recentSeriesError,
    this.seriesProgressError,
    this.mySeriesRatingError,
    this.episodeReadsError,
    this.episodeReadsMoreError,
    this.followUpdatesError,
    this.followUpdatesMoreError,
    this.reactionError,
    this.reactions = const {},
    this.genres = const [],
    this.tags = const [],
    this.genresError,
    this.tagError,
    this.classifiedSeriesError,
    this.campaignBanners = const [],
    this.campaignBannersError,
  });

  /// What [listCampaignBanners] answers, in the tenant's order.
  List<CampaignBanner> campaignBanners;
  CatalogFailure? campaignBannersError;

  /// How many times [listCampaignBanners] was called.
  var campaignBannersReads = 0;

  /// Held open by a test whose banners arrive after the shelves below them:
  /// [listCampaignBanners] answers once it completes.
  Completer<void>? campaignBannersGate;

  /// What [listGenres] answers, and the genres [listGenreSeries] knows.
  List<PublishedGenre> genres;

  /// What [listGenres] answers instead of [genres] when asked in a locale
  /// named here, as the API names each genre in the locale it is asked for.
  final Map<String, List<PublishedGenre>> genresByLocale = {};

  /// The tags [getTag] and [listTagSeries] know.
  List<PublishedTag> tags;

  CatalogFailure? genresError;
  CatalogFailure? tagError;

  /// What the first page of a genre's or a tag's series fails with.
  CatalogFailure? classifiedSeriesError;

  /// Every read of a genre's or a tag's series, in order: the genre id or the
  /// tag slug, with the filter and token it was asked for.
  final List<({String id, SeriesListFilter filter, String token})>
  classifiedSeriesRequests = [];

  /// The whole catalog [listSeries] pages over.
  List<SeriesItem> series;

  /// How many of [series] one page of [listSeries] holds.
  int seriesPageSize;

  /// What [searchSeries] pages over, whatever keyword it is asked for. The
  /// screen is about which rows arrive for a keyword, not about matching.
  List<SeriesItem> searchResults;

  /// Held open by a test that types past a keyword still being answered:
  /// [searchSeries] takes its rows when it is called, and returns them once
  /// the gate it was called under completes.
  Completer<void>? searchSeriesGate;

  /// What [searchCreators] pages over, whatever keyword it is asked for.
  List<PublishedCreator> creatorSearchResults;

  /// What [searchLabels] pages over, whatever keyword it is asked for.
  List<PublishedLabel> labelSearchResults;

  /// How many results one page of every search holds.
  int searchPageSize;

  /// The authors [getCreatorDetail] answers for, keyed by public id.
  Map<String, PublishedCreator> publishedCreators;

  /// The labels [getLabelDetail] answers for, keyed by public id.
  Map<String, PublishedLabel> publishedLabels;

  /// What [listCreators] pages over.
  List<PublishedCreator> creatorList;

  /// What [listLabels] pages over.
  List<PublishedLabel> labelList;

  /// Held open by a test whose label shelf is still being read while the
  /// catalog around it changes: [listLabels] answers once it completes.
  Completer<void>? labelListGate;

  /// How many rows one page of [listCreators] and [listLabels] holds, unless
  /// the read asks for fewer.
  int directoryPageSize;

  CatalogFailure? creatorListError;
  CatalogFailure? labelListError;

  /// What a read of a page of the author or the label list under the first
  /// one fails with.
  CatalogFailure? directoryMoreError;

  /// Every read of the author list, in order, with its limit and token.
  final List<({int limit, String token})> creatorListRequests = [];

  /// Every read of the label list, in order, with its limit and token.
  final List<({int limit, String token})> labelListRequests = [];

  /// The series an author's or a label's page lists, keyed by the public id
  /// of the author or label. One absent is a page with no series.
  Map<String, List<SeriesItem>> detailSeries;

  /// How many of [detailSeries] one page of an author or a label holds.
  int detailSeriesPageSize;

  /// What the new-arrivals shelf is answered with.
  List<SeriesItem> newestSeries;

  /// What [listRankedSeries] answers for the weekly chart, and for the daily
  /// one unless [dailyRankedSeries] says otherwise.
  List<RankedSeriesItem> rankedSeries;

  /// What [listRankedSeries] answers for the daily chart. [rankedSeries] when
  /// `null`.
  List<RankedSeriesItem>? dailyRankedSeries;

  /// What [listRankedSeries] answers for a genre's chart, by the genre's
  /// public id. A genre missing here is one the batch has not ranked.
  Map<String, List<RankedSeriesItem>> genreRankedSeries;

  /// The most positions one page of [listRankedSeries] holds, whatever limit
  /// it is asked for, so a test can page a chart with only a few positions.
  int rankedSeriesPageSize;

  /// What a page of [listRankedSeries] after the first fails with.
  CatalogFailure? rankedSeriesMoreError;

  /// What [listRelatedSeries] answers, keyed by the internal id of the series
  /// the row stands under. A series absent is one with nothing to go on to.
  Map<String, List<SeriesItem>> relatedSeries;

  CatalogFailure? relatedSeriesError;

  /// Every read of [listRelatedSeries], in order, with the internal id of the
  /// series it was asked for and its limit.
  final List<({String seriesId, int limit})> relatedSeriesRequests = [];

  Map<String, SeriesDetail> details;

  /// Keyed by [episodeKey] so a fake can hold the same episode id under two
  /// series and still answer each pair separately.
  Map<String, EpisodeDetail> episodes;

  /// What the continue-reading row is answered with.
  List<RecentSeriesItem> recentSeries;

  /// Where the reader stands in each series, keyed by the series' internal
  /// id. A series absent is one the reader has opened nothing of.
  Map<String, SeriesProgress> seriesProgress;

  /// The reader's own rating of each series, keyed by the series' internal id.
  /// A series absent is one the reader has reacted to nothing of.
  Map<String, double> mySeriesRatings;

  /// What the reading history is answered with, most recently finished first.
  List<EpisodeReadItem> episodeReads;

  /// What the follow updates are answered with, most recently published first.
  List<FollowUpdateItem> followUpdates;

  /// Saved positions keyed by [episodeKey], which [saveReadingPosition] writes
  /// to so a test can assert what the viewer recorded.
  Map<String, int> readingPositions;

  CatalogFailure? listError;

  /// What a read of a page under the first one fails with, so a test can fail
  /// one page of the catalog without failing the screen.
  CatalogFailure? listMoreError;
  CatalogFailure? searchError;

  /// What a read of a page under the first one fails with, so a test can fail
  /// one page of the results without failing the screen.
  CatalogFailure? searchMoreError;
  CatalogFailure? creatorSearchError;
  CatalogFailure? labelSearchError;
  CatalogFailure? creatorDetailError;
  CatalogFailure? labelDetailError;

  /// What a read of a page of an author's or a label's series under the first
  /// one fails with.
  CatalogFailure? detailSeriesMoreError;

  /// Whether an author or a label is gone by the time a page of its series
  /// under the first one is read, which answers that read with `null`.
  bool detailGoneAfterFirstPage;

  CatalogFailure? newestSeriesError;
  CatalogFailure? rankedSeriesError;
  CatalogFailure? detailError;
  CatalogFailure? episodeError;
  CatalogFailure? readingPositionError;
  CatalogFailure? markReadError;

  /// What [removeFromReadingHistory] and [clearReadingHistory] fail with.
  CatalogFailure? historyRemovalError;

  /// Held open by a test that looks at the screen while a removal is on its
  /// way: nothing is taken out of the history until it completes.
  Completer<void>? historyRemovalGate;
  CatalogFailure? recentSeriesError;
  CatalogFailure? seriesProgressError;
  CatalogFailure? mySeriesRatingError;
  CatalogFailure? episodeReadsError;

  /// What a read of a history page under the first one fails with.
  CatalogFailure? episodeReadsMoreError;

  /// The cursor of every history page asked for, in order.
  final List<String> episodeReadsTokens = [];

  CatalogFailure? followUpdatesError;

  /// What a read of a follow updates page under the first one fails with.
  CatalogFailure? followUpdatesMoreError;

  /// The cursor of every follow updates page asked for, in order.
  final List<String> followUpdatesTokens = [];

  /// Every episode [markEpisodeAsRead] was called for, in order, including the
  /// calls that failed.
  final List<String> markedRead = [];
  CatalogFailure? reactionError;

  /// What a press fails with while the reader's state still reads.
  CatalogFailure? pressError;

  /// Held open by a test that switches readers while a reaction is loading.
  Completer<EpisodeReaction?>? reactionGate;

  /// Held open by a test that reads a position while its write has not
  /// landed: [saveReadingPosition] records the page only once it completes.
  Completer<void>? readingPositionSaveGate;

  /// Holds the answer of [getReadingPosition], settled when the request was
  /// made, until it completes.
  Completer<void>? readingPositionAnswerGate;

  Map<String, EpisodeReaction> reactions;

  /// The locale of every read that takes one, in the order they were made.
  final List<String> readLocales = <String>[];

  /// Held open by a test that makes reads in two locales answer out of order:
  /// [listSeries], [getSeries], and [getEpisode] asked in a locale named here
  /// answer once its completer completes, with what the fake holds by then.
  final Map<String, Completer<void>> localeGates = {};

  /// Tokens [listSeries] was called with, in order. The first page is the
  /// empty one.
  final List<String> seriesTokens = <String>[];

  /// Keywords [searchSeries] was called with, in order, each with the token
  /// it was asked for. The first page of a keyword is the empty token.
  final List<({String query, String token})> searchRequests =
      <({String query, String token})>[];

  /// Keywords [searchCreators] was called with, in order, with their tokens.
  final List<({String query, String token})> creatorSearchRequests =
      <({String query, String token})>[];

  /// Keywords [searchLabels] was called with, in order, with their tokens.
  final List<({String query, String token})> labelSearchRequests =
      <({String query, String token})>[];

  /// Public ids [getCreatorDetail] and [getLabelDetail] were called with, in
  /// order, with their tokens.
  final List<({String id, String token})> detailRequests =
      <({String id, String token})>[];

  /// Internal ids [getSeriesProgress] was called with, in order.
  final List<String> seriesProgressRequests = <String>[];

  /// Internal ids [getMySeriesRating] was called with, in order.
  final List<String> mySeriesRatingRequests = <String>[];

  /// Limits [listRecentSeries] was called with, in order.
  final List<int> recentSeriesLimits = <int>[];

  /// Tokens [listRecentSeries] was called with, in order.
  final List<String> recentSeriesTokens = <String>[];

  /// Limits [listNewestSeries] was called with, in order.
  final List<int> newestSeriesLimits = <int>[];

  /// Periods [listRankedSeries] was called with, in order.
  final List<RankingPeriod> rankedSeriesPeriods = <RankingPeriod>[];

  /// Age ratings [listRankedSeries] was called with, in order.
  final List<SeriesAgeRating> rankedSeriesAgeRatings = <SeriesAgeRating>[];

  /// How many times [listGenres] was called.
  var genresReads = 0;

  /// The locale of every [listGenres] read, in the order they were made.
  final List<String> genresLocales = <String>[];

  /// Genres [listRankedSeries] was called with, in order, empty for the
  /// tenant-wide chart.
  final List<String> rankedSeriesGenres = <String>[];

  /// The tenant's recommendation order [listRecommendedSeries] pages over.
  List<SeriesItem> recommendedSeries;

  /// The signed-in reader's own order [listMyRecommendedSeries] pages over.
  /// `null` acts out a reader the batch has computed nothing for, who is
  /// answered [recommendedSeries], as the API answers them.
  List<SeriesItem>? myRecommendedSeries;

  /// The most series one page of either recommendation order holds, whatever
  /// limit the read asks for.
  int recommendedSeriesPageSize;

  /// What the first page of either recommendation order fails with.
  CatalogFailure? recommendedSeriesError;

  /// What a page of either recommendation order after the first fails with.
  CatalogFailure? recommendedSeriesMoreError;

  /// Every page of a recommendation order asked for, in order: whether it was
  /// the reader's own, with its limit and token.
  final List<({bool mine, int limit, String token})> recommendedSeriesRequests =
      [];

  /// Every page [listRankedSeries] was asked for, in order.
  final List<({RankingPeriod period, int limit, String token})>
  rankedSeriesRequests = [];

  /// Pages over [series], [seriesPageSize] at a time.
  ///
  /// The token stands in for the API's opaque cursor and is the index of the
  /// page's first row, written out. A test passes back whatever it was given,
  /// the way the screen does.
  @override
  Future<SeriesPage> listSeries({
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    await localeGates[locale]?.future;
    seriesTokens.add(token);
    final error = token.isEmpty ? listError : listMoreError ?? listError;
    if (error != null) {
      throw error;
    }
    final start = token.isEmpty ? 0 : int.parse(token);
    final end = min(start + seriesPageSize, series.length);
    return SeriesPage(
      series: List<SeriesItem>.from(series.sublist(start, end)),
      nextToken: end < series.length ? '$end' : '',
    );
  }

  /// Pages over [searchResults] the way [listSeries] pages over the catalog.
  @override
  Future<SeriesPage> searchSeries({
    required String query,
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    searchRequests.add((query: query, token: token));
    final error = token.isEmpty ? searchError : searchMoreError ?? searchError;
    if (error != null) {
      throw error;
    }
    final start = token.isEmpty ? 0 : int.parse(token);
    final end = min(start + searchPageSize, searchResults.length);
    final page = SeriesPage(
      series: List<SeriesItem>.from(searchResults.sublist(start, end)),
      nextToken: end < searchResults.length ? '$end' : '',
    );
    await searchSeriesGate?.future;
    return page;
  }

  @override
  Future<CreatorPage> searchCreators({
    required String query,
    String token = '',
  }) async {
    creatorSearchRequests.add((query: query, token: token));
    final error = creatorSearchError;
    if (error != null) {
      throw error;
    }
    final (page, nextToken) = _page(
      creatorSearchResults,
      token,
      searchPageSize,
    );
    return CreatorPage(creators: page, nextToken: nextToken);
  }

  @override
  Future<LabelPage> searchLabels({
    required String query,
    String token = '',
  }) async {
    labelSearchRequests.add((query: query, token: token));
    final error = labelSearchError;
    if (error != null) {
      throw error;
    }
    final (page, nextToken) = _page(labelSearchResults, token, searchPageSize);
    return LabelPage(labels: page, nextToken: nextToken);
  }

  @override
  Future<CreatorPage> listCreators({
    int limit = directoryPageLimit,
    String token = '',
  }) async {
    creatorListRequests.add((limit: limit, token: token));
    final error = token.isEmpty
        ? creatorListError
        : directoryMoreError ?? creatorListError;
    if (error != null) {
      throw error;
    }
    final (page, nextToken) = _page(
      creatorList,
      token,
      min(limit, directoryPageSize),
    );
    return CreatorPage(creators: page, nextToken: nextToken);
  }

  @override
  Future<LabelPage> listLabels({
    int limit = directoryPageLimit,
    String token = '',
  }) async {
    labelListRequests.add((limit: limit, token: token));
    await labelListGate?.future;
    final error = token.isEmpty
        ? labelListError
        : directoryMoreError ?? labelListError;
    if (error != null) {
      throw error;
    }
    final (page, nextToken) = _page(
      labelList,
      token,
      min(limit, directoryPageSize),
    );
    return LabelPage(labels: page, nextToken: nextToken);
  }

  @override
  Future<CreatorDetail?> getCreatorDetail(
    String publicId, {
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    detailRequests.add((id: publicId, token: token));
    final creator = publishedCreators[publicId];
    final series = await _detailSeries(publicId, token, creatorDetailError);
    return creator == null || _isDetailGone(token)
        ? null
        : CreatorDetail(creator: creator, series: series);
  }

  @override
  Future<LabelDetail?> getLabelDetail(
    String publicId, {
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    detailRequests.add((id: publicId, token: token));
    final label = publishedLabels[publicId];
    final series = await _detailSeries(publicId, token, labelDetailError);
    return label == null || _isDetailGone(token)
        ? null
        : LabelDetail(label: label, series: series);
  }

  bool _isDetailGone(String token) =>
      detailGoneAfterFirstPage && token.isNotEmpty;

  @override
  Future<List<PublishedGenre>> listGenres({required String locale}) async {
    genresReads++;
    genresLocales.add(locale);
    if (genresError case final error?) {
      throw error;
    }
    return genresByLocale[locale] ?? genres;
  }

  @override
  Future<List<CampaignBanner>> listCampaignBanners() async {
    campaignBannersReads++;
    await campaignBannersGate?.future;
    if (campaignBannersError case final error?) {
      throw error;
    }
    return campaignBanners;
  }

  @override
  Future<PublishedTag?> getTag(String slug) async {
    if (tagError case final error?) {
      throw error;
    }
    return tags.where((tag) => tag.slug == slug).firstOrNull;
  }

  @override
  Future<SeriesPage?> listGenreSeries(
    String genreId, {
    required String locale,
    SeriesListFilter filter = const SeriesListFilter(),
    String token = '',
  }) => _classifiedSeries(
    locale,
    genreId,
    genres.any((genre) => genre.id == genreId),
    filter,
    token,
  );

  @override
  Future<SeriesPage?> listTagSeries(
    String slug, {
    required String locale,
    SeriesListFilter filter = const SeriesListFilter(),
    String token = '',
  }) => _classifiedSeries(
    locale,
    slug,
    tags.any((tag) => tag.slug == slug),
    filter,
    token,
  );

  /// Pages over [detailSeries] under [id], keeping the series in the status
  /// the filter names. The sort and the free-to-start filter are the API's to
  /// apply, so they are only recorded.
  Future<SeriesPage?> _classifiedSeries(
    String locale,
    String id,
    bool exists,
    SeriesListFilter filter,
    String token,
  ) async {
    readLocales.add(locale);
    classifiedSeriesRequests.add((id: id, filter: filter, token: token));
    final failure = token.isEmpty
        ? classifiedSeriesError
        : detailSeriesMoreError ?? classifiedSeriesError;
    if (failure != null) {
      throw failure;
    }
    if (!exists) {
      return null;
    }
    final series = [
      for (final item in detailSeries[id] ?? const <SeriesItem>[])
        if (filter.status == null || item.status == filter.status) item,
    ];
    final (page, nextToken) = _page(series, token, detailSeriesPageSize);
    return SeriesPage(series: page, nextToken: nextToken);
  }

  Future<SeriesPage> _detailSeries(
    String publicId,
    String token,
    CatalogFailure? error,
  ) async {
    final failure = token.isEmpty ? error : detailSeriesMoreError ?? error;
    if (failure != null) {
      throw failure;
    }
    final (page, nextToken) = _page(
      detailSeries[publicId] ?? const <SeriesItem>[],
      token,
      detailSeriesPageSize,
    );
    return SeriesPage(series: page, nextToken: nextToken);
  }

  /// One page of [items], the token being the index of its first row written
  /// out, the way [listSeries] pages.
  (List<T>, String) _page<T>(List<T> items, String token, int size) {
    final start = token.isEmpty ? 0 : int.parse(token);
    final end = min(start + size, items.length);
    return (
      List<T>.from(items.sublist(start, end)),
      end < items.length ? '$end' : '',
    );
  }

  @override
  Future<List<SeriesItem>> listNewestSeries({
    required int limit,
    required String locale,
  }) async {
    readLocales.add(locale);
    newestSeriesLimits.add(limit);
    final error = newestSeriesError;
    if (error != null) {
      throw error;
    }
    // The API answers a page of at most [limit], so a fixture longer than the
    // shelf asked for must not reach it here either.
    return List<SeriesItem>.from(newestSeries.take(limit));
  }

  @override
  Future<List<SeriesItem>> listRelatedSeries(
    String seriesInternalId, {
    required int limit,
    required String locale,
  }) async {
    readLocales.add(locale);
    relatedSeriesRequests.add((seriesId: seriesInternalId, limit: limit));
    final error = relatedSeriesError;
    if (error != null) {
      throw error;
    }
    return List<SeriesItem>.from(
      (relatedSeries[seriesInternalId] ?? const []).take(limit),
    );
  }

  @override
  Future<RankedSeriesPage> listRankedSeries({
    required int limit,
    required RankingPeriod period,
    required SeriesAgeRating ageRating,
    required String locale,
    String genreId = '',
    String token = '',
  }) async {
    readLocales.add(locale);
    rankedSeriesPeriods.add(period);
    rankedSeriesAgeRatings.add(ageRating);
    rankedSeriesGenres.add(genreId);
    rankedSeriesRequests.add((period: period, limit: limit, token: token));
    final error = token.isEmpty
        ? rankedSeriesError
        : rankedSeriesMoreError ?? rankedSeriesError;
    if (error != null) {
      throw error;
    }
    final (page, nextToken) = _page(
      genreId.isNotEmpty
          ? genreRankedSeries[genreId] ?? const <RankedSeriesItem>[]
          : period == RankingPeriod.daily
          ? dailyRankedSeries ?? rankedSeries
          : rankedSeries,
      token,
      min(limit, rankedSeriesPageSize),
    );
    return RankedSeriesPage(rankedSeries: page, nextToken: nextToken);
  }

  @override
  Future<SeriesPage> listRecommendedSeries({
    required int limit,
    required String locale,
    String token = '',
  }) async =>
      _recommended(recommendedSeries, limit, locale, token, mine: false);

  @override
  Future<SeriesPage> listMyRecommendedSeries({
    required int limit,
    required String locale,
    String token = '',
  }) async => _recommended(
    myRecommendedSeries ?? recommendedSeries,
    limit,
    locale,
    token,
    mine: true,
  );

  SeriesPage _recommended(
    List<SeriesItem> order,
    int limit,
    String locale,
    String token, {
    required bool mine,
  }) {
    readLocales.add(locale);
    recommendedSeriesRequests.add((mine: mine, limit: limit, token: token));
    final error = token.isEmpty
        ? recommendedSeriesError
        : recommendedSeriesMoreError ?? recommendedSeriesError;
    if (error != null) {
      throw error;
    }
    final (page, nextToken) = _page(
      order,
      token,
      min(limit, recommendedSeriesPageSize),
    );
    return SeriesPage(series: page, nextToken: nextToken);
  }

  @override
  Future<SeriesDetail?> getSeries(
    String publicId, {
    required String locale,
  }) async {
    readLocales.add(locale);
    await localeGates[locale]?.future;
    final error = detailError;
    if (error != null) {
      throw error;
    }
    return details[publicId];
  }

  @override
  Future<EpisodeDetail?> getEpisode(
    String seriesPublicId,
    String episodePublicId, {
    required String locale,
  }) async {
    readLocales.add(locale);
    await localeGates[locale]?.future;
    final error = episodeError;
    if (error != null) {
      throw error;
    }
    return episodes[episodeKey(seriesPublicId, episodePublicId)];
  }

  @override
  Future<int?> getReadingPosition(
    String seriesPublicId,
    String episodePublicId, {
    required String episodeInternalId,
  }) async {
    final error = readingPositionError;
    if (error != null) {
      throw error;
    }
    final position =
        readingPositions[episodeKey(seriesPublicId, episodePublicId)];
    await readingPositionAnswerGate?.future;
    return position;
  }

  @override
  Future<void> saveReadingPosition(
    String seriesPublicId,
    String episodePublicId,
    int pageIndex, {
    required String episodeInternalId,
  }) async {
    final error = readingPositionError;
    if (error != null) {
      throw error;
    }
    await readingPositionSaveGate?.future;
    readingPositions = {
      ...readingPositions,
      episodeKey(seriesPublicId, episodePublicId): pageIndex,
    };
    _readingProgressWrites.add(null);
  }

  @override
  Future<void> markEpisodeAsRead(
    String episodePublicId, {
    required String episodeInternalId,
  }) async {
    markedRead.add(episodePublicId);
    final error = markReadError;
    if (error != null) {
      throw error;
    }
    _readingProgressWrites.add(null);
  }

  @override
  Future<void> removeFromReadingHistory(
    String seriesPublicId,
    String episodePublicId, {
    required String episodeInternalId,
  }) => _eraseReads((episodeId) => episodeId == episodePublicId);

  @override
  Future<void> clearReadingHistory() => _eraseReads((_) => true);

  Future<void> _eraseReads(bool Function(String episodeId) erased) async {
    await historyRemovalGate?.future;
    final error = historyRemovalError;
    if (error != null) {
      throw error;
    }
    episodeReads = [
      for (final read in episodeReads)
        if (!erased(read.episode.id)) read,
    ];
    recentSeries = [
      for (final item in recentSeries)
        if (!erased(item.episode.id)) item,
    ];
    seriesProgress = {
      for (final MapEntry(:key, value: progress) in seriesProgress.entries)
        key: SeriesProgress(
          episode: erased(progress.episode?.id ?? '') ? null : progress.episode,
          isFinished:
              progress.isFinished && !erased(progress.episode?.id ?? ''),
          finishedEpisodeIds: {
            for (final id in progress.finishedEpisodeIds)
              if (!erased(id)) id,
          },
        ),
    };
    readingPositions = {
      for (final MapEntry(:key, :value) in readingPositions.entries)
        if (!erased(key.split('/').last)) key: value,
    };
    _readingProgressWrites.add(null);
  }

  @override
  Future<EpisodeReaction?> getEpisodeReaction(String episodeInternalId) async {
    final gate = reactionGate;
    if (gate != null) {
      return gate.future;
    }
    final error = reactionError;
    if (error != null) {
      throw error;
    }
    return reactions[episodeInternalId];
  }

  @override
  Future<EpisodeReaction> reactToEpisode(String episodeInternalId) async {
    final error = pressError ?? reactionError;
    if (error != null) {
      throw error;
    }
    final current =
        reactions[episodeInternalId] ??
        const EpisodeReaction(
          score: 0,
          ratingCount: 0,
          allowsMultiplePresses: false,
        );
    final score = current.allowsMultiplePresses
        ? (current.score < 5 ? current.score + 1 : 5)
        : 5;
    final next = EpisodeReaction(
      score: score,
      ratingCount: current.ratingCount + (current.score == 0 ? 1 : 0),
      allowsMultiplePresses: current.allowsMultiplePresses,
    );
    reactions = {...reactions, episodeInternalId: next};
    _reactionWrites.add(null);
    return next;
  }

  final _reactionWrites = StreamController<void>.broadcast();

  @override
  Stream<void> get reactionWrites => _reactionWrites.stream;

  final _readingProgressWrites = StreamController<void>.broadcast();

  @override
  Stream<void> get readingProgressWrites => _readingProgressWrites.stream;

  @override
  Future<SeriesProgress> getSeriesProgress(
    String seriesInternalId, {
    required String locale,
  }) async {
    readLocales.add(locale);
    seriesProgressRequests.add(seriesInternalId);
    final error = seriesProgressError;
    if (error != null) {
      throw error;
    }
    return seriesProgress[seriesInternalId] ?? SeriesProgress.none;
  }

  @override
  Future<double?> getMySeriesRating(String seriesInternalId) async {
    mySeriesRatingRequests.add(seriesInternalId);
    final error = mySeriesRatingError;
    if (error != null) {
      throw error;
    }
    return mySeriesRatings[seriesInternalId];
  }

  @override
  Future<RecentSeriesPage> listRecentSeries({
    required int limit,
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    recentSeriesLimits.add(limit);
    recentSeriesTokens.add(token);
    final error = recentSeriesError;
    if (error != null) {
      throw error;
    }
    // The API answers a page of at most [limit], so a fixture longer than the
    // screen asked for must not reach it here either. The token stands in for
    // the cursor as the index of the page's first row.
    final start = token.isEmpty ? 0 : int.parse(token);
    final end = start + limit;
    return RecentSeriesPage(
      series: List<RecentSeriesItem>.from(recentSeries.skip(start).take(limit)),
      nextToken: end < recentSeries.length ? '$end' : '',
    );
  }

  @override
  Future<EpisodeReadPage> listEpisodeReads({
    required int limit,
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    episodeReadsTokens.add(token);
    final error = token.isEmpty ? episodeReadsError : episodeReadsMoreError;
    if (error != null) {
      throw error;
    }
    final start = token.isEmpty ? 0 : int.parse(token);
    final end = start + limit;
    return EpisodeReadPage(
      reads: List<EpisodeReadItem>.from(episodeReads.skip(start).take(limit)),
      nextToken: end < episodeReads.length ? '$end' : '',
    );
  }

  @override
  Future<FollowUpdatePage> listFollowUpdates({
    required int limit,
    required String locale,
    String token = '',
  }) async {
    readLocales.add(locale);
    followUpdatesTokens.add(token);
    final error = token.isEmpty ? followUpdatesError : followUpdatesMoreError;
    if (error != null) {
      throw error;
    }
    final start = token.isEmpty ? 0 : int.parse(token);
    final end = start + limit;
    return FollowUpdatePage(
      updates: List<FollowUpdateItem>.from(
        followUpdates.skip(start).take(limit),
      ),
      nextToken: end < followUpdates.length ? '$end' : '',
    );
  }
}

String episodeKey(String seriesPublicId, String episodePublicId) =>
    '$seriesPublicId/$episodePublicId';

/// Headers the repository resolves for a public image request.
const fixtureImageHeaders = {'x-forwarded-host': 'localhost'};

/// Cover renditions of [fixtureSeries]' first series, in the widths the server
/// stores. The second series carries none, which is what shows the
/// placeholder.
final fixtureEyeCatchVariants = <EyeCatchVariant>[
  for (final width in [400, 800, 1200])
    EyeCatchVariant(
      variantType: 'portrait',
      url: Uri.parse(
        'http://images.test/images/series/SeedSIMGAAA1/portrait/$width',
      ),
      width: width,
      height: width * 4 ~/ 3,
    ),
  for (final width in [800, 1600])
    EyeCatchVariant(
      variantType: 'landscape',
      url: Uri.parse(
        'http://images.test/images/series/SeedSIMGAAA1/landscape/$width',
      ),
      width: width,
      height: width * 9 ~/ 16,
    ),
];

/// The people credited on [fixtureSeries]' first series, in role priority
/// order. The two neighbouring artists are what a screen groups under one
/// role. The second series is credited to nobody, which is what leaves its
/// credit line off the screen.
const fixtureCreators = <SeriesCreator>[
  SeriesCreator(
    id: 'SeedCRTRAAA1',
    internalId: 'internal-SeedCRTRAAA1',
    name: 'Seed Author 001',
    roleName: 'Story',
  ),
  SeriesCreator(
    id: 'SeedCRTRAAA2',
    internalId: 'internal-SeedCRTRAAA2',
    name: 'Seed Author 002',
    roleName: 'Art',
  ),
  SeriesCreator(
    id: 'SeedCRTRAAA3',
    internalId: 'internal-SeedCRTRAAA3',
    name: 'Seed Author 003',
    roleName: 'Art',
  ),
];

/// The first author credited on [fixtureSeries]' first series, as the
/// author's own page describes them.
const fixturePublishedCreator = PublishedCreator(
  id: 'SeedCRTRAAA1',
  internalId: 'internal-SeedCRTRAAA1',
  name: 'Seed Author 001',
  profileText: 'Profile text for Seed Author 001',
  seriesCount: 1,
);

/// The label of [fixtureSeries]' first series, as the label's own page
/// describes it.
const fixturePublishedLabel = PublishedLabel(
  id: 'SeedLABLAAA1',
  name: 'Seed Label 01',
  seriesCount: 1,
);

/// The first genre of the development seed, which [fixtureSeries]' first
/// series carries so a catalog tile has a genre to show.
const fixtureGenres = <SeriesGenre>[
  SeriesGenre(id: 'SeedGENRAAA1', name: 'Fantasy'),
];

final fixtureSeries = <SeriesItem>[
  SeriesItem(
    id: 'SeedSERSAAA1',
    internalId: 'internal-SeedSERSAAA1',
    title: 'Seed Series 001',
    description: 'A published series of Seed Tenant.',
    episodeCount: 10,
    labelId: 'SeedLABLAAA1',
    labelName: 'Seed Label 01',
    creators: fixtureCreators,
    eyeCatchVariants: fixtureEyeCatchVariants,
    imageRequestHeaders: fixtureImageHeaders,
    status: SeriesStatus.ongoing,
    scheduleWeekdays: const [1, 4],
    genres: fixtureGenres,
  ),
  const SeriesItem(
    id: 'series-kitchen',
    internalId: 'internal-series-kitchen',
    title: 'The Little Kitchen',
    description: 'Everyday cooking, one plate at a time.',
    episodeCount: 8,
  ),
];

/// A catalog of [count] series, for a tenant holding more than one page of
/// them. The titles are numbered so the row a test scrolls to can be named,
/// and carry nothing else: what paging is about is which rows arrive.
List<SeriesItem> fixtureCatalog(int count) => [
  for (var n = 1; n <= count; n++)
    SeriesItem(
      id: 'catalog-series-$n',
      title: 'Catalog Series ${n.toString().padLeft(3, '0')}',
      description: 'Series $n of the paged catalog.',
    ),
];

/// A restricted series used to exercise the confirmation before the body
/// opens. It is not part of [fixtureSeries], so catalog tests that tap the
/// first tile do not hit the gate.
const fixtureRatedSeries = SeriesItem(
  id: 'series-rated',
  title: 'After Dark',
  description: 'A series rated R15.',
  episodeCount: 3,
  status: SeriesStatus.ongoing,
  ageRating: SeriesAgeRating.r15,
  genres: [SeriesGenre(id: 'SeedGENRAAA2', name: 'Romance')],
);

/// An R18 series, used to check that an R15 confirmation does not open it.
const fixtureR18Series = SeriesItem(
  id: 'series-r18',
  title: 'Midnight',
  description: 'A series rated R18.',
  episodeCount: 2,
  ageRating: SeriesAgeRating.r18,
);

/// A series whose rating this build does not know, used to check the gate
/// fails closed instead of presenting the R15 copy.
const fixtureUnknownRatedSeries = SeriesItem(
  id: 'series-unknown-rating',
  title: 'Uncharted',
  description: 'A series with an unrecognized rating.',
  episodeCount: 1,
  ageRating: SeriesAgeRating.unknown,
);

/// The internal id a fixture record answers with beside its public id
/// [publicId], kept apart from it so a request sent with the wrong one fails.
String fixtureInternalId(String publicId) => 'internal-$publicId';

/// [paidSurface] is where the paid episode, the last one, may be bought, and
/// [rented] rents it for 48 hours at ¥200 beside its ¥500 permanent copy.
/// [campaign], when given, is open on the paid episode.
SeriesDetail fixtureDetail(
  SeriesItem item, {
  EpisodePurchaseSurface paidSurface = EpisodePurchaseSurface.all,
  bool rented = false,
  EpisodeCampaign? campaign,
  String storeProductId = '',
  String coinName = '',
}) {
  return SeriesDetail(
    series: item.internalId.isEmpty
        ? SeriesItem(
            id: item.id,
            internalId: fixtureInternalId(item.id),
            title: item.title,
            description: item.description,
            episodeCount: item.episodeCount,
            labelId: item.labelId,
            labelName: item.labelName,
            creators: item.creators,
            eyeCatchVariants: item.eyeCatchVariants,
            imageRequestHeaders: item.imageRequestHeaders,
            status: item.status,
            scheduleWeekdays: item.scheduleWeekdays,
            ageRating: item.ageRating,
            genres: item.genres,
            tags: item.tags,
            ratingAverage: item.ratingAverage,
            ratingCount: item.ratingCount,
          )
        : item,
    episodes: [
      for (var i = 1; i <= item.episodeCount; i++)
        EpisodeItem(
          id: '${item.id}-ep-$i',
          internalId: fixtureInternalId('${item.id}-ep-$i'),
          title: '${item.title} #$i',
          orderIndex: i,
          price: i == item.episodeCount ? 500 : 0,
          storeProductId: i == item.episodeCount ? storeProductId : '',
          rentalPrice: rented && i == item.episodeCount ? 200 : 0,
          rentalPeriodHours: rented && i == item.episodeCount ? 48 : 0,
          purchaseSurface: i == item.episodeCount
              ? paidSurface
              : EpisodePurchaseSurface.all,
          campaign: i == item.episodeCount ? campaign : null,
          // One coin is worth ¥10 wherever the tenant names its coins.
          coinPrice: coinName.isNotEmpty && i == item.episodeCount ? 50 : 0,
          coinRentalPrice:
              coinName.isNotEmpty && rented && i == item.episodeCount ? 20 : 0,
          coinName: i == item.episodeCount ? coinName : '',
        ),
    ],
  );
}

Map<String, SeriesDetail> fixtureDetails({
  EpisodePurchaseSurface paidSurface = EpisodePurchaseSurface.all,
  bool rented = false,
  EpisodeCampaign? campaign,
  String storeProductId = '',
  String coinName = '',
}) {
  return {
    for (final item in fixtureSeries)
      item.id: fixtureDetail(
        item,
        paidSurface: paidSurface,
        rented: rented,
        campaign: campaign,
        storeProductId: storeProductId,
        coinName: coinName,
      ),
  };
}

/// A continue-reading row over the fixture series, each offering the first
/// episode of its own series.
List<RecentSeriesItem> fixtureRecentSeries() {
  return [
    for (final item in fixtureSeries)
      RecentSeriesItem(
        series: item,
        episode: fixtureDetail(item).episodes.first,
      ),
  ];
}

/// A week's chart over the fixture series. The positions run 1 and 3 because
/// they are a snapshot's own: a series ranked second and unpublished since
/// leaves the gap behind.
List<RankedSeriesItem> fixtureRankedSeries() {
  return [
    RankedSeriesItem(rank: 1, series: fixtureSeries.first),
    RankedSeriesItem(rank: 3, series: fixtureSeries.last),
  ];
}

/// A readable body for every published episode of every fixture series, each
/// carrying the episodes either side of it the way `GetEpisodeDetail` does.
///
/// Each names the next free episode after it, and one [access] withholds also
/// carries the preview of its first two pages, the way the API answers then.
/// A locked one opens its first [previewPageCount] pages as a preview. Each
/// offers the tenant's [tipAmounts] and credits [creators]. An entitled one
/// ends at [entitlementEndsAt].
Map<String, EpisodeDetail> fixtureEpisodes({
  EpisodeAccess access = EpisodeAccess.free,
  int pageCount = 3,
  int previewPageCount = 0,
  SeriesAgeRating? ageRating,
  EpisodePurchaseSurface paidSurface = EpisodePurchaseSurface.all,
  EpisodeEntitlementSource entitlementSource =
      EpisodeEntitlementSource.unspecified,
  DateTime? entitlementEndsAt,
  bool rented = false,
  EpisodeCampaign? campaign,
  String storeProductId = '',
  String coinName = '',
  List<int> tipAmounts = const [],
  List<SeriesCreator> creators = const [],
}) {
  final withheld =
      access == EpisodeAccess.locked || access == EpisodeAccess.ageRestricted;
  final bodies = <String, EpisodeDetail>{};
  for (final item in fixtureSeries) {
    final episodes = fixtureDetail(
      item,
      paidSurface: paidSurface,
      rented: rented,
      campaign: campaign,
      storeProductId: storeProductId,
      coinName: coinName,
    ).episodes;
    for (var index = 0; index < episodes.length; index++) {
      final episode = episodes[index];
      final nextFree = episodes
          .skip(index + 1)
          .where((later) => later.price == 0)
          .firstOrNull;
      bodies[episodeKey(item.id, episode.id)] = EpisodeDetail(
        episode: episode,
        seriesId: item.id,
        seriesInternalId: fixtureInternalId(item.id),
        seriesTitle: item.title,
        seriesEyeCatchVariants: item.eyeCatchVariants,
        access: access,
        entitlementSource: entitlementSource,
        entitlementEndsAt: entitlementEndsAt,
        previousEpisode: index == 0
            ? null
            : fixtureNeighbor(episodes[index - 1]),
        nextEpisode: index == episodes.length - 1
            ? null
            : fixtureNeighbor(episodes[index + 1]),
        nextFreeEpisode: nextFree == null ? null : fixtureNeighbor(nextFree),
        previewImages: [
          if (withheld)
            for (var page = 1; page <= pageCount && page <= 2; page++)
              EpisodeImageItem(
                id: '${episode.id}-preview-$page',
                url: Uri.parse(
                  'http://127.0.0.1:8200/images/episodes/${episode.id}-page-$page/preview',
                ),
                displayOrder: page,
                width: 45,
                height: 64,
              ),
        ],
        images: [
          for (var page = 1; page <= pageCount; page++)
            EpisodeImageItem(
              id: '${episode.id}-page-$page',
              url: Uri.parse(
                'http://127.0.0.1:8200/images/episodes/${episode.id}-page-$page',
              ),
              displayOrder: page,
              width: 800,
              height: 1200,
            ),
        ],
        previewPages: [
          if (access == EpisodeAccess.locked)
            for (
              var page = 1;
              page <= previewPageCount && page <= pageCount;
              page++
            )
              EpisodeImageItem(
                id: '${episode.id}-page-$page',
                url: Uri.parse(
                  'http://127.0.0.1:8200/images/episodes/${episode.id}-page-$page',
                ),
                displayOrder: page,
                width: 800,
                height: 1200,
              ),
        ],
        ageRating: ageRating,
        tipAmounts: tipAmounts,
        creators: creators,
      );
    }
  }
  return bodies;
}

/// The offer an episode beside [episode] makes to open it. A fixture episode
/// is free exactly while it costs nothing, because no free window is open on
/// any of them.
EpisodeNeighbor fixtureNeighbor(EpisodeItem episode) => EpisodeNeighbor(
  id: episode.id,
  title: episode.title,
  orderIndex: episode.orderIndex,
  price: episode.price,
  isFree: episode.price == 0,
  purchaseSurface: episode.purchaseSurface,
  campaign: episode.campaign,
);
