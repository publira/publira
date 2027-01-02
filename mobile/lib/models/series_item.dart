import 'dart:ui';

import 'package:publira/l10n/locale_negotiation.dart';
import 'package:publira/models/episode_detail.dart';

/// One stored rendition of a series eye-catch image, as
/// `publira.types.v1.SeriesEyeCatchVariant` describes it.
///
/// The renditions of one series are independent images rather than sizes cut
/// from a master, so a series may carry some aspect ratios and not others.
class EyeCatchVariant {
  const EyeCatchVariant({
    required this.variantType,
    required this.url,
    required this.width,
    required this.height,
  });

  /// What the rendition is cut for: `portrait`, `square`, `landscape`, or
  /// `og`.
  final String variantType;

  /// Absolute image-server URL, already resolved against the configured image
  /// base.
  final Uri url;

  /// Stored pixel size, which is what a screen picks a rendition by.
  final int width;
  final int height;
}

/// One person credited on a series or an episode, as
/// `publira.types.v1.Creator` describes them.
class SeriesCreator {
  const SeriesCreator({
    required this.id,
    this.internalId = '',
    required this.name,
    this.roleName = '',
  });

  /// Public id (`public_id`), which addresses the creator.
  final String id;

  /// Internal id (`id`), which following the creator takes. Empty on a copy
  /// saved before the id was kept.
  final String internalId;
  final String name;

  /// The role this credit is held in. Empty on a credit written before the
  /// tenant curated any role, and on a creator read as the person alone.
  final String roleName;
}

/// Whether a series is still gaining episodes, as
/// `publira.types.v1.SeriesStatus` names them.
///
/// `null` on [SeriesItem.status] is a series the tenant has not classified,
/// which a screen says nothing about rather than wording as unknown.
enum SeriesStatus { ongoing, completed, hiatus }

/// Who a series is meant for, as `publira.types.v1.SeriesAgeRating` names
/// them.
///
/// `all` and `null` on [SeriesItem.ageRating] carry no badge and no
/// confirmation. [r15] and [r18] do, and a confirmation of [r18] covers
/// [r15] as well. [unknown] is a name this build does not know, which still
/// closes the body: a future rating must not open as unrestricted.
enum SeriesAgeRating { all, r15, r18, unknown }

/// Whether [rating] is one a reader has to confirm before the pages open.
bool isRestrictedAgeRating(SeriesAgeRating? rating) =>
    rating == SeriesAgeRating.r15 ||
    rating == SeriesAgeRating.r18 ||
    rating == SeriesAgeRating.unknown;

/// What this install has confirmed: the highest named restricted rating, and
/// whether an unrecognized rating has been confirmed on its own.
///
/// An unrecognized rating is not on the R15/R18 ladder. Confirming `r18`
/// does not cover it, and confirming it does not cover `r15`.
class AgeRatingConfirmation {
  const AgeRatingConfirmation({this.named, this.unknown = false});

  static const empty = AgeRatingConfirmation();

  /// `r15` or `r18`, the highest named rating confirmed. `null` when neither
  /// has been.
  final SeriesAgeRating? named;

  /// Whether the reader has confirmed a rating this build does not know.
  final bool unknown;

  bool get isEmpty => named == null && !unknown;

  /// Whether a stored confirmation is enough for [required]. Confirming
  /// `r18` covers `r15`; confirming `r15` does not open an `r18` series;
  /// an unrecognized rating is covered only by its own confirmation.
  bool covers(SeriesAgeRating? required) {
    return switch (required) {
      null || SeriesAgeRating.all => true,
      SeriesAgeRating.r15 =>
        named == SeriesAgeRating.r15 || named == SeriesAgeRating.r18,
      SeriesAgeRating.r18 => named == SeriesAgeRating.r18,
      SeriesAgeRating.unknown => unknown,
    };
  }

  /// The confirmation after [rating] is recorded, keeping an `r18` already
  /// stored rather than lowering it to `r15`.
  AgeRatingConfirmation confirming(SeriesAgeRating rating) {
    return switch (rating) {
      SeriesAgeRating.unknown => AgeRatingConfirmation(
        named: named,
        unknown: true,
      ),
      SeriesAgeRating.r15 || SeriesAgeRating.r18 => AgeRatingConfirmation(
        named: maxRestrictedAgeRating(named, rating),
        unknown: unknown,
      ),
      SeriesAgeRating.all => this,
    };
  }

  @override
  bool operator ==(Object other) =>
      other is AgeRatingConfirmation &&
      named == other.named &&
      unknown == other.unknown;

  @override
  int get hashCode => Object.hash(named, unknown);
}

/// Whether a stored confirmation is enough for [required].
bool ageRatingMeetsConfirmation(
  SeriesAgeRating? required,
  AgeRatingConfirmation confirmed,
) => confirmed.covers(required);

/// The higher of two named restricted ratings, so confirming `r18` later
/// cannot be overwritten by confirming `r15`. Unrecognized ratings are not
/// on this ladder and are ignored.
SeriesAgeRating? maxRestrictedAgeRating(
  SeriesAgeRating? current,
  SeriesAgeRating next,
) {
  if (current == SeriesAgeRating.r18 || next == SeriesAgeRating.r18) {
    return SeriesAgeRating.r18;
  }
  if (current == SeriesAgeRating.r15 || next == SeriesAgeRating.r15) {
    return SeriesAgeRating.r15;
  }
  return null;
}

/// One genre a series carries, as `publira.types.v1.Genre` describes it, in
/// the tenant's genre order.
class SeriesGenre {
  const SeriesGenre({required this.id, required this.name, this.locale = ''});

  /// Public id (`public_id`), which addresses the genre.
  final String id;
  final String name;

  /// The locale [name] was written in, which the API answers apart from the
  /// one it was asked for when the genre has no name in that one. Empty on a
  /// copy saved before the locale was kept.
  final String locale;

  /// [locale] as a text widget takes it, the way [SeriesItem.textLocale] is.
  Locale? get textLocale => supportedLocaleForCode(locale);
}

/// One tag a series carries, as `publira.types.v1.Tag` describes it.
class SeriesTag {
  const SeriesTag({required this.slug, required this.name});

  /// What addresses the tag, since a tag has no public id of its own.
  final String slug;
  final String name;
}

/// A published series as shown on the catalog list and detail screens.
class SeriesItem {
  const SeriesItem({
    required this.id,
    this.internalId = '',
    required this.title,
    required this.description,
    this.locale = '',
    this.episodeCount = 0,
    this.labelId = '',
    this.labelName = '',
    this.creators = const [],
    this.eyeCatchVariants = const [],
    this.imageRequestHeaders = const {},
    this.status,
    this.scheduleWeekdays = const [],
    this.ageRating,
    this.genres = const [],
    this.tags = const [],
    this.ratingAverage = 0,
    this.ratingCount = 0,
  });

  /// Public id (`public_id`), used as the route parameter.
  final String id;

  /// Internal id (`id`), which the requests that act on the series take.
  /// Empty on a copy saved before the id was kept.
  final String internalId;
  final String title;
  final String description;

  /// The locale [title] and [description] were answered in, which differs
  /// from the one asked for when the series has no translation in it. Empty
  /// on a copy saved before the locale was kept.
  final String locale;

  final int episodeCount;

  /// Public id of the series' label, which addresses the label screen. Empty
  /// for an unlabelled series, and on a copy saved before the id was kept,
  /// which then names its label without leading to it.
  final String labelId;
  final String labelName;

  /// Who is credited on the series, in the order the API returned them, which
  /// is the order the tenant put them in. Empty for a series credited to
  /// nobody, which leaves the line off the screen entirely.
  final List<SeriesCreator> creators;

  /// Cover renditions in the order the API returned them. Empty for a series
  /// with no eye-catch, which is what puts the placeholder on screen.
  final List<EyeCatchVariant> eyeCatchVariants;

  /// Headers [eyeCatchVariants] must be fetched with. They travel with the
  /// series because the same read resolved both the URLs and the tenant they
  /// address.
  final Map<String, String> imageRequestHeaders;

  /// Whether the series is still gaining episodes. `null` when the tenant has
  /// not said.
  final SeriesStatus? status;

  /// The weekdays a new episode is expected, as `EXTRACT(DOW)` numbers: 0 is
  /// Sunday and 6 is Saturday. Empty is a series that keeps no weekly
  /// schedule, which the screen says nothing about.
  final List<int> scheduleWeekdays;

  /// Who the series is meant for. `null` and [SeriesAgeRating.all] are the
  /// same on screen: no badge and no confirmation. [SeriesAgeRating.unknown]
  /// still waits for confirmation, without a named badge.
  final SeriesAgeRating? ageRating;

  /// The tenant's genres this series carries, in the tenant's genre order.
  /// Empty for a series in none of them.
  final List<SeriesGenre> genres;

  /// The tags this series carries, by name. Empty for a series with none.
  final List<SeriesTag> tags;

  /// The public mean of reactions to this series' episodes. A zero count
  /// means the aggregate has not produced a figure, so the screen leaves it
  /// out rather than presenting zero as a rating.
  final double ratingAverage;

  /// Readers behind [ratingAverage], counted once each however many episodes
  /// of this series they reacted to.
  final int ratingCount;

  /// The same series with a different episode count or image-request headers.
  ///
  /// Both are decided after the series is read — the episode list on a detail
  /// page, the live tenant headers on a saved catalog — so they are put on
  /// here rather than by reconstructing every other field.
  SeriesItem copyWith({
    int? episodeCount,
    Map<String, String>? imageRequestHeaders,
  }) {
    return SeriesItem(
      id: id,
      internalId: internalId,
      title: title,
      description: description,
      locale: locale,
      episodeCount: episodeCount ?? this.episodeCount,
      labelId: labelId,
      labelName: labelName,
      creators: creators,
      eyeCatchVariants: eyeCatchVariants,
      imageRequestHeaders: imageRequestHeaders ?? this.imageRequestHeaders,
      status: status,
      scheduleWeekdays: scheduleWeekdays,
      ageRating: ageRating,
      genres: genres,
      tags: tags,
      ratingAverage: ratingAverage,
      ratingCount: ratingCount,
    );
  }

  /// [locale] as a text widget takes it, which picks the glyphs a Han
  /// character is drawn with and whether it is autospaced, or `null` for one
  /// no catalog carries, which leaves the app's own.
  Locale? get textLocale => supportedLocaleForCode(locale);

  /// The name of the language the series is shown in, when that is not
  /// [requested], or `null` when it is in the language asked for.
  String? fallbackLanguage(Locale requested) =>
      fallbackLanguageLabel(locale, requested);
}

/// Which surfaces a paid episode may be bought on, as
/// `publira.types.v1.SurfaceAvailability` resolves it for the episode.
enum EpisodePurchaseSurface {
  all,

  /// The storefront alone, so `StartEpisodeCheckout` refuses the app.
  web,

  app;

  /// Reads back the name [wireName] writes, which is the enum's protojson
  /// name and what the offline store keeps. A missing, unspecified, or
  /// unknown name is read as [all], since the server still refuses a checkout
  /// it forbids.
  static EpisodePurchaseSurface fromWire(Object? raw) {
    return switch (raw) {
      'SURFACE_AVAILABILITY_WEB' => EpisodePurchaseSurface.web,
      'SURFACE_AVAILABILITY_APP' => EpisodePurchaseSurface.app,
      _ => EpisodePurchaseSurface.all,
    };
  }

  String get wireName => switch (this) {
    EpisodePurchaseSurface.all => 'SURFACE_AVAILABILITY_ALL',
    EpisodePurchaseSurface.web => 'SURFACE_AVAILABILITY_WEB',
    EpisodePurchaseSurface.app => 'SURFACE_AVAILABILITY_APP',
  };
}

/// A campaign price open on an episode, as `Episode.campaign_price` and
/// `Episode.campaign_ends_at` carry one: what its permanent copy sells for
/// until [endsAt], always below the episode's own price.
class EpisodeCampaign {
  const EpisodeCampaign({required this.price, required this.endsAt});

  /// In the unit the episode's price is in.
  final int price;
  final DateTime endsAt;

  /// Whether the campaign still prices the episode at [now]. The answer that
  /// carried it may be older than the campaign, as with a free window.
  bool isOpenAt(DateTime now) => endsAt.isAfter(now);
}

/// One published episode on a series detail page.
class EpisodeItem {
  const EpisodeItem({
    required this.id,
    this.internalId = '',
    required this.title,
    this.locale = '',
    required this.orderIndex,
    required this.price,
    this.storeProductId = '',
    this.rentalPrice = 0,
    this.rentalPeriodHours = 0,
    this.purchaseSurface = EpisodePurchaseSurface.all,
    this.ratingCount = 0,
    this.freeUntil,
    this.campaign,
    this.coinPrice = 0,
    this.coinRentalPrice = 0,
    this.coinName = '',
    this.eyeCatchVariants = const [],
  });

  /// Public id (`public_id`), used as the route parameter.
  final String id;

  /// Internal id (`id`), which the requests that act on the episode take.
  /// Empty on a copy saved before the id was kept.
  final String internalId;
  final String title;

  /// The locale [title] was answered in, which an episode falls back to on
  /// its own, so it may differ from its series'. Empty on a copy saved before
  /// the locale was kept.
  final String locale;

  /// [locale] as a text widget takes it, the way [SeriesItem.textLocale] is.
  Locale? get textLocale => supportedLocaleForCode(locale);

  final int orderIndex;

  /// What the permanent copy costs. It stays the stored price while a
  /// [campaign] undercuts it, because that is what it costs again afterwards.
  final int price;

  /// The product for the current permanent-copy price, including a campaign
  /// when one is open. Empty when the catalog gives the app no store offer.
  final String storeProductId;

  /// What renting the episode costs, in the unit [price] is in, and how long
  /// the rental opens it. Both are 0 on an episode that is not rented, and on
  /// a copy saved on the device, which offers nothing to buy.
  final int rentalPrice;
  final int rentalPeriodHours;

  /// Whether the episode is sold as a rental beside its permanent copy.
  bool get isRented => rentalPrice > 0 && rentalPeriodHours > 0;

  /// Where the episode may be bought. The app offers no purchase of one sold
  /// on the storefront alone and says it is sold there instead.
  final EpisodePurchaseSurface purchaseSurface;

  /// Readers who reacted to this episode. This is a headcount, not a count of
  /// presses, and lets a signed-out reader see the reaction total.
  final int ratingCount;

  /// The end of the free window open on this episode when the API answered,
  /// or `null` when none was. [price] stays the stored price meanwhile, since
  /// that is what the episode costs again once the window closes, so a row
  /// says how long the episode stays free rather than what it costs.
  ///
  /// It is the instant the answer named, and the answer may be older than the
  /// window: a screen asks [isFreeAt] rather than reading it alone.
  final DateTime? freeUntil;

  /// Whether a free window still holds the episode open at [now].
  bool isFreeAt(DateTime now) => freeUntil?.isAfter(now) ?? false;

  /// The [freeUntil] the API reports for a window a series'
  /// free-after-publication rule opened. Such a window has no end of its own:
  /// it lasts for as long as the rule covers the episode.
  static final ruleFreeUntil = DateTime.utc(9999, 12, 31);

  /// Whether the free window open on the episode is one the
  /// free-after-publication rule opened, whose [freeUntil] is no end a reader
  /// can wait for or a screen can schedule anything at.
  bool get freeWindowIsOpenEnded =>
      freeUntil?.isAtSameMomentAs(ruleFreeUntil) ?? false;

  /// The campaign price open on the episode when the API answered, or `null`
  /// when none was. It is `null` on a copy saved on the device, which offers
  /// nothing to buy.
  final EpisodeCampaign? campaign;

  /// [campaign] while it still prices the episode at [now].
  EpisodeCampaign? campaignAt(DateTime now) {
    final campaign = this.campaign;
    return campaign != null && campaign.isOpenAt(now) ? campaign : null;
  }

  /// What the permanent copy and the rental cost in the tenant's coins, and
  /// the tenant's word for them in the reader's locale. Both prices are 0,
  /// and [coinName] empty, while the tenant offers no coins, on an episode
  /// not sold, and on a copy saved on the device, which offers nothing to buy.
  final int coinPrice;
  final int coinRentalPrice;
  final String coinName;

  /// Whether the episode is priced in the tenant's coins at all.
  bool get isSoldForCoins =>
      (coinPrice > 0 || coinRentalPrice > 0) && coinName.isNotEmpty;

  /// Renditions of the episode's own eye-catch, which the episodes
  /// `GetSeriesDetail` lists, the episode `GetEpisodeDetail` answers, and the
  /// reader's own lists of episodes carry. Empty on an episode with none and
  /// on every other read, where the series' cover stands in for it.
  final List<EyeCatchVariant> eyeCatchVariants;
}

/// A series' wait-for-free rule as a reader is told it: a signed-in reader may
/// open one priced episode of the series for [accessHours], and their next
/// ticket is ready [rechargeHours] after they used one.
///
/// It says nothing about the reader. Whether their ticket is ready is asked of
/// `WaitFreeService.GetMyTicketState`.
class WaitFreeRule {
  const WaitFreeRule({
    required this.rechargeHours,
    required this.accessHours,
    this.excludedEpisodeIds = const {},
  });

  final int rechargeHours;
  final int accessHours;

  /// Internal ids of the latest episodes the rule keeps a ticket off, which
  /// `UseTicket` refuses. The API resolves them, so the app never counts.
  final Set<String> excludedEpisodeIds;

  /// Whether a ticket may open [episodeInternalId] at all, whoever asks.
  bool covers(String episodeInternalId) =>
      !excludedEpisodeIds.contains(episodeInternalId);
}

/// A run of a series' episodes sold together at a price of its own, as
/// `publira.types.v1.Volume` describes it. Buying it opens every episode it
/// holds, for good.
class VolumeItem {
  const VolumeItem({
    required this.id,
    required this.publicId,
    required this.title,
    required this.orderIndex,
    required this.price,
    required this.episodeIds,
    this.coverVariants = const [],
    this.bookstoreLinks = const [],
  });

  /// Internal id (`id`), which `StartVolumeCheckout` takes.
  final String id;

  /// Public id (`public_id`), which a checkout return names the volume by.
  final String publicId;
  final String title;
  final int orderIndex;

  /// What the volume costs, in the minor unit of the tenant currency. Never 0.
  final int price;

  /// Internal ids of the episodes the volume holds, in the volume's own order:
  /// only those the app lists, since the API leaves out the rest.
  final List<String> episodeIds;

  /// Renditions of the volume's cover. Empty on a volume with none, where the
  /// series' eye-catch stands in for it.
  final List<EyeCatchVariant> coverVariants;

  /// Where the volume's printed book is sold, in the order the console saved
  /// them. Empty on a volume with none.
  final List<BookstoreLink> bookstoreLinks;
}

/// A bookstore selling a volume's printed book, as
/// `publira.types.v1.BookstoreLink` describes it.
class BookstoreLink {
  const BookstoreLink({required this.label, required this.url});

  /// What the link's button says, which the tenant writes, such as the
  /// bookstore's name.
  final String label;

  /// The bookstore's page, which the system browser is handed.
  final Uri url;
}

/// Series plus its published episodes.
class SeriesDetail {
  const SeriesDetail({
    required this.series,
    required this.episodes,
    this.waitFree,
    this.volumes = const [],
  });

  final SeriesItem series;
  final List<EpisodeItem> episodes;

  /// The series' wait-for-free rule, or `null` when it offers none.
  final WaitFreeRule? waitFree;

  /// The volumes on sale in the app, in the tenant's order. Empty on a copy
  /// saved on the device, which offers nothing to buy.
  final List<VolumeItem> volumes;
}

/// Where the reader stands in one series, as `GetMySeriesProgressResponse`
/// answers it.
class SeriesProgress {
  const SeriesProgress({
    this.episode,
    this.isFinished = false,
    this.finishedEpisodeIds = const {},
  });

  /// A reader who is signed out, or who has opened nothing of the series.
  static const none = SeriesProgress();

  /// The episode the reader last moved in. `null` when they have opened no
  /// episode of the series they can still read.
  final EpisodeItem? episode;

  /// Whether the reader already finished [episode].
  final bool isFinished;

  /// The public ids of the episodes the reader has finished. Not derived from
  /// [episode]: finishing an episode and stopping on a page of it are two
  /// different records, so a reader can have finished episodes and no
  /// [episode] at all.
  final Set<String> finishedEpisodeIds;

  /// The episode the series screen's reading action opens among [episodes],
  /// the series' published list in ascending order, or `null` for a series
  /// with none.
  ///
  /// A reader who stopped inside an episode is sent back into it, and one who
  /// finished it to the next episode published after it. One who has opened
  /// nothing, and one who finished the last episode there is, are invited into
  /// the first.
  ContinueOffer? offerIn(List<EpisodeItem> episodes) {
    final first = episodes.firstOrNull;
    if (first == null) {
      return null;
    }
    final episode = this.episode;
    if (episode == null) {
      return ContinueOffer(episode: first, isContinuation: false);
    }
    if (!isFinished) {
      return ContinueOffer(episode: episode, isContinuation: true);
    }
    final next = episodes
        .where((later) => later.orderIndex > episode.orderIndex)
        .firstOrNull;
    return next == null
        ? ContinueOffer(episode: first, isContinuation: false)
        : ContinueOffer(episode: next, isContinuation: true);
  }
}

/// The episode the series screen's reading action opens.
class ContinueOffer {
  const ContinueOffer({required this.episode, required this.isContinuation});

  final EpisodeItem episode;

  /// Whether the offer picks up where the reader stopped. It decides which of
  /// the two labels the action carries, so the words follow the episode rather
  /// than the reader: a reader who has read the series to its end is offered
  /// the beginning again, and offered it as a beginning.
  final bool isContinuation;
}

/// One offer in the reader's continue-reading row, as `RecentSeries`
/// describes it.
class RecentSeriesItem {
  const RecentSeriesItem({
    required this.series,
    required this.episode,
    this.access = EpisodeAccess.unknown,
    this.position,
  });

  final SeriesItem series;

  /// The episode to open: the one the reader last moved in while it is still
  /// unfinished, and otherwise the next published one they have not finished.
  /// It is offered whatever they may do with its body, so a paid episode they
  /// have not bought is the episode they are sent to buy.
  final EpisodeItem episode;

  /// What the reader may do with the body of [episode]. It is
  /// [EpisodeAccess.unknown] where the API does not say.
  final EpisodeAccess access;

  /// Where the reader stopped in [episode]. `null` when they have never opened
  /// it, and when they can no longer open its body.
  final SavedPosition? position;
}

/// Where a reader stopped inside one episode, as `ReadingPosition` describes
/// it.
class SavedPosition {
  const SavedPosition({required this.pageIndex, required this.pageCount});

  /// The page, counted from 0.
  final int pageIndex;

  /// How many pages the episode held when the position was saved.
  final int pageCount;
}

/// One page of the reader's continue-reading list, as
/// `ListMyRecentSeriesResponse` answers it.
class RecentSeriesPage {
  const RecentSeriesPage({required this.series, this.nextToken = ''});

  /// A reader who is signed out or in the middle of nothing.
  static const empty = RecentSeriesPage(series: []);

  final List<RecentSeriesItem> series;

  /// What the API calls the page after this one. Empty at the end of it.
  final String nextToken;
}

/// One episode the reader finished, as `MyEpisodeRead` describes it.
class EpisodeReadItem {
  const EpisodeReadItem({
    required this.series,
    required this.episode,
    this.readAt,
  });

  final SeriesItem series;
  final EpisodeItem episode;

  /// When the reader first finished it, which a re-read does not move. `null`
  /// when the API sent a timestamp this build could not read.
  final DateTime? readAt;
}

/// One page of the reader's reading history, most recently finished first, as
/// `ListMyEpisodeReadsResponse` answers it.
class EpisodeReadPage {
  const EpisodeReadPage({required this.reads, this.nextToken = ''});

  /// A reader who is signed out or has finished nothing.
  static const empty = EpisodeReadPage(reads: []);

  final List<EpisodeReadItem> reads;

  /// What the API calls the page after this one. Empty at the end of it.
  final String nextToken;
}

/// One episode that arrived in what the reader follows, as `FollowUpdate`
/// describes it.
class FollowUpdateItem {
  const FollowUpdateItem({
    required this.series,
    required this.episode,
    this.access = EpisodeAccess.unknown,
    this.finished = false,
    this.publishedAt,
  });

  final SeriesItem series;
  final EpisodeItem episode;

  /// What the reader may do with the body of [episode]. It is
  /// [EpisodeAccess.unknown] where the API does not say.
  final EpisodeAccess access;

  /// Whether the reader has finished [episode].
  final bool finished;

  /// When the episode was published. `null` when the API sent a timestamp this
  /// build could not read.
  final DateTime? publishedAt;
}

/// One page of what arrived in the reader's follows, most recently published
/// first, as `ListMyFollowUpdatesResponse` answers it.
class FollowUpdatePage {
  const FollowUpdatePage({required this.updates, this.nextToken = ''});

  /// A reader who is signed out or has nothing new in what they follow.
  static const empty = FollowUpdatePage(updates: []);

  final List<FollowUpdateItem> updates;

  /// What the API calls the page after this one. Empty at the end of it.
  final String nextToken;
}

/// The window one ranking snapshot covers, as `publira.v1.RankingPeriod` names
/// them. The batch writes a snapshot per window on every run, so a tenant it
/// has ranked has both.
enum RankingPeriod { daily, weekly }

/// One series at the position a ranking snapshot gave it, as
/// `publira.v1.RankedSeries` describes it.
class RankedSeriesItem {
  const RankedSeriesItem({required this.rank, required this.series});

  /// The position in the snapshot, counting from 1. The positions are the
  /// snapshot's own, so a series unpublished since it was written leaves a gap
  /// and a page can run 1, 2, 4.
  final int rank;

  final SeriesItem series;
}

/// One page of a ranking snapshot, as `ListRankedSeriesResponse` answers it.
///
/// [nextToken] belongs to the period and the rating it was issued for, and
/// pins the snapshot the first page came from, so every page of one walk
/// through a chart holds positions of the same ranking.
class RankedSeriesPage {
  const RankedSeriesPage({required this.rankedSeries, this.nextToken = ''});

  final List<RankedSeriesItem> rankedSeries;

  /// What the API calls the page after this one. Empty at the end of it.
  final String nextToken;
}

/// One page of the catalog list, as `ListPublishedSeriesResponse` answers it.
///
/// [nextToken] is opaque: the list hands it back unchanged to ask for the page
/// under this one, and an empty one is the end of the catalog. The response's
/// `previous_token` is left behind, because the list only ever walks forward —
/// what it read stays on screen above what it reads next.
class SeriesPage {
  const SeriesPage({required this.series, this.nextToken = ''});

  /// A catalog with nothing published in it.
  static const empty = SeriesPage(series: []);

  final List<SeriesItem> series;

  /// What the API calls the page after this one. Empty at the end of it.
  final String nextToken;
}
