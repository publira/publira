import 'dart:ui';

import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/l10n/locale_negotiation.dart';
import 'package:publira/models/series_item.dart';

/// Which way the pages of an episode are turned, as
/// `publira.types.v1.ReadingDirection` names them.
///
/// [rtl] is what a series nobody has set is read in. A name this build does
/// not know is read as [rtl] rather than flipping the work.
enum ReadingDirection { rtl, ltr }

/// Whether the reader may see an episode body, as `GetEpisodeDetail` reports
/// it.
enum EpisodeAccess {
  /// The episode is free, so the body is public.
  free,

  /// The episode is paid and this reader holds no purchase or ticket.
  locked,

  /// The episode is paid and this reader holds a purchase, an active ticket,
  /// or a subscription to a plan that opens it, or is credited on it. Which of
  /// those is [EpisodeEntitlementSource].
  entitled,

  /// The tenant makes a reader prove an age for this series' rating and this
  /// reader has not. It outranks the three above, so a free body and a bought
  /// one are both withheld.
  ageRestricted,

  /// The server named an access state this build does not know.
  unknown;

  /// Reads `publira.v1.EpisodeAccess`. The zero value, and a value this
  /// build does not know, which the message reads as the zero value, are
  /// both [unknown].
  static EpisodeAccess fromWire(pb.EpisodeAccess wire) {
    return switch (wire) {
      pb.EpisodeAccess.EPISODE_ACCESS_FREE => EpisodeAccess.free,
      pb.EpisodeAccess.EPISODE_ACCESS_LOCKED => EpisodeAccess.locked,
      pb.EpisodeAccess.EPISODE_ACCESS_ENTITLED => EpisodeAccess.entitled,
      pb.EpisodeAccess.EPISODE_ACCESS_AGE_RESTRICTED =>
        EpisodeAccess.ageRestricted,
      _ => EpisodeAccess.unknown,
    };
  }
}

/// Why an [EpisodeAccess.entitled] reader may open the body, as
/// `GetEpisodeDetail` reports it beside the access state.
///
/// A purchase and the reader's own credit are both [EpisodeAccess.entitled],
/// so this is what tells the author apart from a buyer.
enum EpisodeEntitlementSource {
  /// A purchase neither refunded nor past its reading period.
  purchase,

  /// An access ticket neither revoked nor expired.
  accessTicket,

  /// The reader's account is linked to a creator the episode credits. The
  /// server reports it over a purchase or a ticket the same reader also holds.
  creator,

  /// The reader subscribes to a plan that opens the episode's series. The
  /// server reports it under a purchase, a ticket, and a creator's credit the
  /// same reader also holds.
  subscription,

  /// No source: the body is not entitled, or the server named one this build
  /// does not know.
  unspecified;

  /// Reads `publira.v1.EpisodeEntitlementSource`. The zero value, and a
  /// value this build does not know, which the message reads as the zero
  /// value, are both [unspecified].
  static EpisodeEntitlementSource fromWire(pb.EpisodeEntitlementSource wire) {
    return switch (wire) {
      pb.EpisodeEntitlementSource.EPISODE_ENTITLEMENT_SOURCE_PURCHASE =>
        EpisodeEntitlementSource.purchase,
      pb.EpisodeEntitlementSource.EPISODE_ENTITLEMENT_SOURCE_ACCESS_TICKET =>
        EpisodeEntitlementSource.accessTicket,
      pb.EpisodeEntitlementSource.EPISODE_ENTITLEMENT_SOURCE_CREATOR =>
        EpisodeEntitlementSource.creator,
      pb.EpisodeEntitlementSource.EPISODE_ENTITLEMENT_SOURCE_SUBSCRIPTION =>
        EpisodeEntitlementSource.subscription,
      _ => EpisodeEntitlementSource.unspecified,
    };
  }
}

/// One body image of an episode, in reading order.
class EpisodeImageItem {
  const EpisodeImageItem({
    required this.id,
    required this.url,
    required this.displayOrder,
    this.width = 0,
    this.height = 0,
  });

  final String id;

  /// Absolute image-server URL, already resolved against the configured image
  /// base and carrying whatever media token the API attached.
  final Uri url;

  final int displayOrder;

  /// Stored pixel size. `0` means the record predates the size columns, not a
  /// zero-pixel page, so the reader falls back to the decoded image instead of
  /// reserving an empty box.
  final int width;
  final int height;
}

/// A published episode next to the one being read, in the same series, as
/// `publira.types.v1.EpisodeNeighbor` describes it.
///
/// It holds what an offer to open that episode needs and nothing about the
/// reader: what they may do with the neighbour's body is decided when they
/// open it.
class EpisodeNeighbor {
  const EpisodeNeighbor({
    required this.id,
    required this.title,
    this.locale = '',
    required this.orderIndex,
    required this.price,
    required this.isFree,
    this.purchaseSurface = EpisodePurchaseSurface.all,
    this.campaign,
  });

  /// Public id (`public_id`), which addresses the episode.
  final String id;
  final String title;

  /// The locale [title] was answered in, named the way [EpisodeItem.locale]
  /// is.
  final String locale;

  /// [locale] as a text widget takes it, the way [SeriesItem.textLocale] is.
  Locale? get textLocale => supportedLocaleForCode(locale);

  final int orderIndex;

  /// What the episode costs. It stays the stored price while a free window is
  /// open on it, because that is what it costs again once the window closes.
  final int price;

  /// Whether the body is public right now, which is [price] of 0 or an open
  /// free window. It is read rather than derived from [price], so an offer
  /// cannot call an episode paid that opens for nothing at the moment the
  /// reader takes it.
  final bool isFree;

  /// Where the episode may be bought, so an offer of one sold on the
  /// storefront alone names that rather than a price the app cannot take.
  final EpisodePurchaseSurface purchaseSurface;

  /// The campaign price open on the episode, as [EpisodeItem.campaign], so an
  /// offer quotes what the reader would pay on taking it.
  final EpisodeCampaign? campaign;
}

/// An episode body plus the series it was read under.
class EpisodeDetail {
  const EpisodeDetail({
    required this.episode,
    required this.seriesId,
    this.seriesInternalId = '',
    required this.seriesTitle,
    this.seriesLocale = '',
    this.seriesEyeCatchVariants = const [],
    required this.access,
    required this.images,
    this.previewImages = const [],
    this.previewPages = const [],
    this.entitlementSource = EpisodeEntitlementSource.unspecified,
    this.entitlementEndsAt,
    this.previousEpisode,
    this.nextEpisode,
    this.nextFreeEpisode,
    this.imageRequestHeaders = const {},
    this.imageRequestOrigin,
    this.previewImageRequestHeaders = const {},
    this.ageRating,
    this.creators = const [],
    this.readingDirection = ReadingDirection.rtl,
    this.spreadStartIndex = 1,
    this.tipAmounts = const [],
  });

  final EpisodeItem episode;
  final String seriesId;

  /// Internal id of the series, which the reads about the reader's own
  /// standing in it take. Empty on a copy read off the device.
  final String seriesInternalId;

  final String seriesTitle;

  /// The locale [seriesTitle] was answered in, which the series falls back to
  /// apart from the episode. Empty on a copy saved before the locale was kept.
  final String seriesLocale;

  /// Renditions of the series' eye-catch, which a saved episode with no
  /// artwork of its own draws in its place. Empty on a series with none and
  /// on a copy saved before the series' eye-catch was kept.
  final List<EyeCatchVariant> seriesEyeCatchVariants;

  /// [seriesLocale] as a text widget takes it, the way
  /// [SeriesItem.textLocale] is.
  Locale? get seriesTextLocale => supportedLocaleForCode(seriesLocale);

  final EpisodeAccess access;

  /// Body pages in `displayOrder`. Empty while access is [EpisodeAccess.locked].
  final List<EpisodeImageItem> images;

  /// The opening pages as the server renders them for a reader who may not
  /// open the body, in `displayOrder`: reduced and blurred before they leave
  /// it, so they hold too little to read and are drawn as they come. Set only
  /// while [access] is [EpisodeAccess.locked] or
  /// [EpisodeAccess.ageRestricted], where they stand in for [images].
  final List<EpisodeImageItem> previewImages;

  /// The opening pages the episode opens to every reader as a preview, in
  /// `displayOrder`: the pages themselves rather than renditions, fetched as
  /// [images] are, which the reader turns before meeting the purchase. Set
  /// only while [access] is [EpisodeAccess.locked], and empty on an episode
  /// that opens none.
  final List<EpisodeImageItem> previewPages;

  /// Why the reader may open the body, set only while [access] is
  /// [EpisodeAccess.entitled].
  final EpisodeEntitlementSource entitlementSource;

  /// When the reader stops being entitled to the body: the end of a rental,
  /// of a purchase's reading period, of a ticket, or of the period a
  /// subscription set to cancel was paid for. Set only while [access] is
  /// [EpisodeAccess.entitled], and `null` while any grant the reader holds has
  /// no end, from a server that does not say, and on a copy read off the
  /// device, whose end is saved beside it rather than in it.
  final DateTime? entitlementEndsAt;

  /// The published episodes either side of this one in the same series, or
  /// `null` at the ends of it. A draft or scheduled episode is never one of
  /// them, so the pair moves as the series is published and reordered.
  final EpisodeNeighbor? previousEpisode;
  final EpisodeNeighbor? nextEpisode;

  /// The first later published episode of the series whose body is public at
  /// the moment of the read, which may be [nextEpisode] itself, or `null` when
  /// no later episode is free.
  final EpisodeNeighbor? nextFreeEpisode;

  /// Headers [images] and [previewPages] must be fetched with. They travel
  /// with the pages because the same read decided both which pages exist and
  /// who is asking for them.
  final Map<String, String> imageRequestHeaders;

  /// The origin [imageRequestHeaders] were issued for, and the only one the
  /// reader's credential in them may be sent to; `null` on a copy read off the
  /// device, whose headers carry none.
  final Uri? imageRequestOrigin;

  /// Headers [previewImages] are fetched with. A preview is the same for every
  /// reader and its route reads no credential, so they never carry the
  /// session.
  final Map<String, String> previewImageRequestHeaders;

  /// Who the series is meant for, taken from the series `GetEpisodeDetail`
  /// returned beside the body. The viewer gates on it the way the series
  /// screen does, so a continue-reading card or a deep link cannot open the
  /// pages without the confirmation.
  final SeriesAgeRating? ageRating;

  /// Who this episode is credited to, in the tenant's role priority order.
  /// They are the episode's own rather than the series', so an artist who took
  /// over part way through is named on the episodes they drew and no others.
  final List<SeriesCreator> creators;

  /// Which way the pages are turned. Already resolved: the episode's own
  /// value where it states one, and its series' where it does not.
  final ReadingDirection readingDirection;

  /// Zero-based index of the page from which two pages share a screen. Every
  /// page before it stands alone. Already resolved the same way. 1 is the
  /// cover standing alone, which is what a series nobody has set uses.
  final int spreadStartIndex;

  /// The amounts a reader may tip the Authors of the episode, in the minor
  /// unit of the tenant currency, in ascending order. They are the tenant's,
  /// the same on every episode, and empty while it takes no tips and on a copy
  /// read off the device.
  final List<int> tipAmounts;
}

/// A member's reaction state for an episode, as `RatingService` reports it.
class EpisodeReaction {
  const EpisodeReaction({
    required this.score,
    required this.ratingCount,
    required this.allowsMultiplePresses,
    this.readerCredited = false,
    this.readerIsStaff = false,
  });

  /// Zero before this reader reacts, otherwise their score from one to five.
  final int score;
  final int ratingCount;

  /// Whether another press raises the score instead of being a no-op.
  final bool allowsMultiplePresses;

  /// Whether the reader's account is linked to a creator the episode credits,
  /// free or not. The API refuses such a reader's rating and tip, so neither
  /// is offered to them.
  final bool readerCredited;

  /// Whether the reader's account holds a staff role in the tenant, free
  /// episode or not. The API refuses such a reader's rating too, so the
  /// control is replaced by a notice saying why.
  final bool readerIsStaff;
}
