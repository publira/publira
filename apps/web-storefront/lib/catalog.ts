import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  ConnectError,
  isMissingResourceRpcError,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import type { CursorWalkStop } from "@publira/api-client/pagination";
import {
  EpisodeAccess,
  EpisodeEntitlementSource,
  RankingPeriod,
  SeriesOrder,
} from "@publira/api-client/public/catalog";
import type {
  GetSeriesDetailResponse,
  ListMyRecommendedSeriesResponse,
  ListPublishedEpisodesResponse,
  ListRankedSeriesResponse,
  ListRecommendedSeriesResponse,
  ListRelatedSeriesResponse,
  PublishedGenre,
  PublishedGenreFeaturedSeries,
} from "@publira/api-client/public/catalog";
import {
  ClientSurface,
  CommentMode,
  ReadingDirection,
  SeriesAgeRating,
  SeriesStatus,
  SurfaceAvailability,
} from "@publira/api-client/public/types";
import type {
  Creator,
  Episode,
  EpisodeImage,
  EpisodeNeighbor,
  Genre,
  PublishedLabel,
  Series,
  SeriesEyeCatchVariant,
  Tag,
  Volume,
  WaitFreeRule,
} from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import { WEEKDAY_NUMBERS } from "@publira/utils";
import { cachedReadFailure } from "@publira/utils/cached-read";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import type { NamedAgeRating, RestrictedAgeRating } from "./age-rating";
import { withRestrictedAgeRating } from "./age-rating";
import { apiClient, buildSessionHeaders } from "./api-client";
import { getMessagesFor } from "./messages";
import {
  readPublishedTagTable,
  seriesListCacheTag,
} from "./published-tag-table";
import type { PublishedTagItem } from "./published-tag-table";
import { localizedReadFailure } from "./read-failure";
import { publishedLocalesFrom, servedLocaleFrom } from "./served-locale";

export interface EyeCatchImageVariant {
  variantType: string;
  label: string;
  url: string;
  contentType: string;
  width: number;
  height: number;
  fileSizeBytes: bigint;
}

/**
 * The generated `SeriesEyeCatchVariant` fields {@link toEyeCatchImageVariants}
 * reads.
 */
type RawEyeCatchImageVariant = Pick<
  SeriesEyeCatchVariant,
  | "contentType"
  | "fileSizeBytes"
  | "height"
  | "label"
  | "url"
  | "variantType"
  | "width"
>;

export const toEyeCatchImageVariants = (
  variants: RawEyeCatchImageVariant[] | undefined
): EyeCatchImageVariant[] | undefined => {
  const mapped = (variants ?? []).flatMap((variant) => {
    const mappedVariant = {
      contentType: variant.contentType ?? "",
      fileSizeBytes: variant.fileSizeBytes ?? 0n,
      height: variant.height ?? 0,
      label: variant.label ?? "",
      url: variant.url ?? "",
      variantType: variant.variantType ?? "",
      width: variant.width ?? 0,
    };

    return mappedVariant.label.length > 0 && mappedVariant.url.length > 0
      ? [mappedVariant]
      : [];
  });

  return mapped.length > 0 ? mapped : undefined;
};

/**
 * The picture a row that stands for one episode draws: the episode's own
 * eye-catch, or its series' where it has none, so no row is left with a gap
 * where its picture would be.
 */
export const toEpisodeRowEyeCatchImageVariants = (
  episode: Pick<Episode, "eyeCatchImageVariants"> | undefined,
  series: Pick<Series, "eyeCatchImageVariants"> | undefined
): EyeCatchImageVariant[] | undefined =>
  toEyeCatchImageVariants(episode?.eyeCatchImageVariants) ??
  toEyeCatchImageVariants(series?.eyeCatchImageVariants);

/**
 * One credit on a work: who, and the role they hold on it. `roleName` is empty
 * on a credit written before the tenant curated any role — the person is still
 * credited, and such a line is the name on its own.
 */
export interface CreatorCredit {
  name: string;
  publicId: string;
  roleName: string;
}

/** The generated `Creator` fields {@link toCreatorCredits} reads. */
type RawCreatorCredit = Pick<Creator, "name" | "publicId" | "role">;

/**
 * The credits of one work, in the order the API sent them: the tenant's role
 * priority first, then the position an editor gave inside a role. Nothing here
 * reorders them — a site that sorted by name would put the artist above the
 * original author on every work in the catalogue.
 *
 * A credit with no name is dropped: the name is the whole of what a credit
 * line shows, and a role standing on its own names nobody.
 */
const toCreatorCredits = (
  creators: RawCreatorCredit[] | undefined
): CreatorCredit[] =>
  (creators ?? []).flatMap((creator) => {
    const name = (creator.name ?? "").trim();

    return name.length > 0
      ? [
          {
            name,
            publicId: creator.publicId ?? "",
            roleName: creator.role?.name?.trim() ?? "",
          },
        ]
      : [];
  });

export interface SeriesListItem {
  publicId: string;
  title: string;
  synopsis: string;
  labelName: string;
  labelPublicId?: string;
  eyeCatchImageUpdatedAt?: string;
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  /** Who the work is credited to, in role priority order. */
  credits: CreatorCredit[];
  /**
   * How many published episodes of this series a reader can open without
   * paying, counted by the server at the moment of the read: the ones priced
   * at 0, and the priced ones an open free window covers. Zero is a series
   * that costs money from its first episode.
   */
  freeEpisodeCount: number;
  /**
   * Present only when the series is `r15` or `r18`. All-ages series omit it,
   * so a card that has no badge is unrestricted rather than "rating unknown".
   */
  ageRating?: RestrictedAgeRating;
}

/** The generated `Series` fields {@link toSeriesListItem} reads. */
type RawSeriesListItem = Pick<
  Series,
  | "ageRating"
  | "creators"
  | "eyeCatchImageUpdatedAt"
  | "eyeCatchImageVariants"
  | "freeEpisodeCount"
  | "label"
  | "publicId"
  | "synopsis"
  | "title"
>;

export const toSeriesListItem = (s: RawSeriesListItem): SeriesListItem =>
  withRestrictedAgeRating(
    {
      credits: toCreatorCredits(s.creators),
      eyeCatchImageUpdatedAt: s.eyeCatchImageUpdatedAt || undefined,
      eyeCatchImageVariants: toEyeCatchImageVariants(s.eyeCatchImageVariants),
      freeEpisodeCount: s.freeEpisodeCount ?? 0,
      labelName: s.label?.name?.trim() ?? "",
      labelPublicId: s.label?.publicId?.trim() ?? "",
      publicId: s.publicId,
      synopsis: s.synopsis,
      title: s.title,
    },
    s.ageRating
  );

/**
 * A campaign price open on a priced episode: what its permanent copy sells for
 * until `endsAt`, and what the checkout charges for it meanwhile. The
 * episode's `price` stays the stored one, which is what it costs again once
 * the campaign ends.
 */
export interface EpisodeCampaign {
  /** RFC3339 instant the campaign ends. */
  endsAt: string;
  /** In the unit the episode's `price` is in, and always below it. */
  price: number;
}

/**
 * The server sends a campaign as two fields, both 0 and empty when none is
 * open; either one missing is no campaign the page could quote. An
 * `EpisodeNeighbor` carries the same two fields, so it is read here as well.
 */
const toEpisodeCampaign = ({
  campaignEndsAt,
  campaignPrice,
}: Pick<Episode, "campaignEndsAt" | "campaignPrice">):
  | EpisodeCampaign
  | undefined =>
  campaignPrice > 0 && campaignEndsAt
    ? { endsAt: campaignEndsAt, price: campaignPrice }
    : undefined;

export interface EpisodeItem {
  /** The campaign price open on the episode; absent when none is. */
  campaign?: EpisodeCampaign;
  /**
   * The episode's own eye-catch. Absent when it has none, where a row draws
   * the series' in its place.
   */
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  /**
   * When the free reading period open on this priced episode ends, as an
   * RFC3339 instant. Absent when none is open, and always absent on an
   * episode whose price is 0, which is not free until anything. `price` stays
   * the stored price meanwhile: it is what the episode costs once the period
   * ends.
   */
  freeUntil?: string;
  id: string;
  publicId: string;
  title: string;
  /**
   * The locale `title` is written in. Each episode falls back on its own, so
   * it may differ from the series' and from its neighbours'.
   */
  locale: Locale;
  orderIndex: number;
  price: number;
  purchaseSurface: EpisodePurchaseSurface;
  status: string;
  publishedAt: string;
}

export interface EpisodeImageItem {
  contentType: string;
  displayOrder: number;
  fileSizeBytes: bigint;
  height: number;
  id: string;
  imageUrl: string;
  width: number;
}

export interface EpisodeDetail {
  /** The campaign price open on the episode; absent when none is. */
  campaign?: EpisodeCampaign;
  /**
   * The tenant's word for its coins in the reader's locale. Empty, with both
   * coin prices 0, while the tenant offers no coins.
   */
  coinName: string;
  /**
   * What the permanent copy costs in the tenant's coins, at the campaign price
   * while a campaign is open. 0 while the tenant offers no coins and on a free
   * episode.
   */
  coinPrice: number;
  /** What the rental costs in coins; 0 on an episode that is not rented. */
  coinRentalPrice: number;
  /**
   * Who this episode is credited to, in role priority order. Every episode
   * carries its own credits, so a series whose artist changed part way through
   * credits this episode with the team that made it rather than with the one
   * the series lists today.
   */
  credits: CreatorCredit[];
  /**
   * The episode's own eye-catch. Absent when it has none, where its Open
   * Graph card uses the series'.
   */
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  /**
   * When the free reading period open on this priced episode ends, as an
   * RFC3339 instant. Absent when none is open, and always absent on an
   * episode whose price is 0, which is not free until anything. `price` stays
   * the stored price meanwhile: it is what the episode costs once the period
   * ends.
   */
  freeUntil?: string;
  id: string;
  /**
   * The locale `title` is written in: the reader's, unless the episode has no
   * translation in it.
   */
  locale: Locale;
  orderIndex: number;
  price: number;
  publicId: string;
  publishedAt: string;
  purchaseSurface: EpisodePurchaseSurface;
  /**
   * How many readers have reacted to this episode. Headcount, not presses,
   * so a five-press rating still counts as one.
   */
  ratingCount: bigint;
  /**
   * Which way the pages are turned. Already resolved: the episode's own
   * value where it states one, and its series' where it does not.
   */
  readingDirection: "ltr" | "rtl";
  readingPeriodHours: number;
  /**
   * How long a rental opens the episode, in hours. 0, with `rentalPrice`, on
   * an episode that is not rented.
   */
  rentalPeriodHours: number;
  /**
   * What renting the episode costs, in the unit `price` is in, and always
   * below it. 0 on an episode that is not rented.
   */
  rentalPrice: number;
  /**
   * Zero-based index of the page from which two pages share a screen. Every
   * page before it stands alone. Already resolved the same way.
   */
  spreadStartIndex: number;
  status: string;
  title: string;
}

/** The generated `Episode` fields {@link mapEpisodeDetail} reads. */
type RawEpisode = Pick<
  Episode,
  | "campaignEndsAt"
  | "campaignPrice"
  | "coinName"
  | "coinPrice"
  | "coinRentalPrice"
  | "creators"
  | "eyeCatchImageVariants"
  | "freeUntil"
  | "id"
  | "locale"
  | "orderIndex"
  | "price"
  | "publicId"
  | "publishedAt"
  | "purchaseAvailability"
  | "ratingCount"
  | "readingDirection"
  | "readingPeriodHours"
  | "rentalPeriodHours"
  | "rentalPrice"
  | "spreadStartIndex"
  | "status"
  | "title"
>;

/**
 * What a series nobody has set is read in. An unspecified field becomes this
 * rather than left-to-right, so a missing value cannot flip a work.
 */
const DEFAULT_READING_DIRECTION = "rtl" as const;

/**
 * The cover stands alone. Used only when the field is absent from the
 * message; `0` is a real value, pairing from the first page.
 */
const DEFAULT_SPREAD_START_INDEX = 1;

const toEpisodeReadingDirection = (
  direction: ReadingDirection | undefined
): EpisodeDetail["readingDirection"] => {
  if (direction === ReadingDirection.LEFT_TO_RIGHT) {
    return "ltr";
  }

  return DEFAULT_READING_DIRECTION;
};

/**
 * Where an episode may be bought, already resolved by the server from the
 * tenant through the series to the episode. The storefront offers its checkout
 * unless this is `"app"`, which `StartEpisodeCheckout` refuses from the web.
 */
export type EpisodePurchaseSurface = "all" | "app" | "web";

/**
 * Unspecified is read as both surfaces, which is how every episode was sold
 * before the setting existed; the server still refuses a checkout it forbids.
 */
export const toEpisodePurchaseSurface = (
  availability: SurfaceAvailability | undefined
): EpisodePurchaseSurface => {
  if (availability === SurfaceAvailability.APP) {
    return "app";
  }

  if (availability === SurfaceAvailability.WEB) {
    return "web";
  }

  return "all";
};

/**
 * The generated `Episode` fields {@link toEpisodeItem} reads, for a row of a
 * series' episode list.
 */
type RawEpisodeItem = Pick<
  Episode,
  | "campaignEndsAt"
  | "campaignPrice"
  | "eyeCatchImageVariants"
  | "freeUntil"
  | "id"
  | "locale"
  | "orderIndex"
  | "price"
  | "publicId"
  | "publishedAt"
  | "purchaseAvailability"
  | "status"
  | "title"
>;

const toEpisodeItem = (
  episode: RawEpisodeItem,
  requestedLocale: Locale
): EpisodeItem => ({
  campaign: toEpisodeCampaign(episode),
  eyeCatchImageVariants: toEyeCatchImageVariants(episode.eyeCatchImageVariants),
  freeUntil: episode.freeUntil || undefined,
  id: episode.id ?? "",
  locale: servedLocaleFrom(episode.locale, requestedLocale),
  orderIndex: episode.orderIndex ?? 0,
  price: episode.price ?? 0,
  publicId: episode.publicId ?? "",
  publishedAt: episode.publishedAt ?? "",
  purchaseSurface: toEpisodePurchaseSurface(episode.purchaseAvailability),
  status: episode.status ?? "",
  title: episode.title ?? "",
});

const mapEpisodeDetail = (
  episode: RawEpisode,
  requestedLocale: Locale
): EpisodeDetail => ({
  campaign: toEpisodeCampaign(episode),
  coinName: episode.coinName ?? "",
  coinPrice: episode.coinPrice ?? 0,
  coinRentalPrice: episode.coinRentalPrice ?? 0,
  credits: toCreatorCredits(episode.creators),
  eyeCatchImageVariants: toEyeCatchImageVariants(episode.eyeCatchImageVariants),
  freeUntil: episode.freeUntil || undefined,
  id: episode.id ?? "",
  locale: servedLocaleFrom(episode.locale, requestedLocale),
  orderIndex: episode.orderIndex ?? 0,
  price: episode.price ?? 0,
  publicId: episode.publicId ?? "",
  publishedAt: episode.publishedAt ?? "",
  purchaseSurface: toEpisodePurchaseSurface(episode.purchaseAvailability),
  ratingCount: episode.ratingCount ?? 0n,
  readingDirection: toEpisodeReadingDirection(episode.readingDirection),
  readingPeriodHours: episode.readingPeriodHours ?? 0,
  rentalPeriodHours: episode.rentalPeriodHours ?? 0,
  rentalPrice: episode.rentalPrice ?? 0,
  spreadStartIndex: episode.spreadStartIndex ?? DEFAULT_SPREAD_START_INDEX,
  status: episode.status ?? "",
  title: episode.title ?? "",
});

/**
 * Viewer access for an episode body. Matches `EpisodeAccess` on
 * GetEpisodeDetail: free body, paid-and-locked, a valid purchase/ticket, or an
 * age the tenant's rule makes the reader prove and they have not. The last
 * outranks the others, so a free body and a bought one both answer with it.
 */
export type EpisodeAccessState =
  | "age_restricted"
  | "entitled"
  | "free"
  | "locked";

/**
 * Unspecified falls back to price so a missing field cannot open a paid body.
 */
export const toEpisodeAccessState = (
  access: EpisodeAccess | number | undefined,
  price: number
): EpisodeAccessState => {
  if (access === EpisodeAccess.FREE) {
    return "free";
  }

  if (access === EpisodeAccess.ENTITLED) {
    return "entitled";
  }

  if (access === EpisodeAccess.LOCKED) {
    return "locked";
  }

  if (access === EpisodeAccess.AGE_RESTRICTED) {
    return "age_restricted";
  }

  return price > 0 ? "locked" : "free";
};

/**
 * What a row of the reader's own episode lists says of its episode's price,
 * and whether the reader has to pay it.
 */
export interface EpisodeRowPriceItem {
  /** Absent when the API states none, where the row says nothing of a price. */
  access?: EpisodeAccessState;
  /** The campaign price open on the episode; absent when none is. */
  campaign?: EpisodeCampaign;
  /** RFC3339 end of the open free reading period; absent when none is open. */
  freeUntil?: string;
  price: number;
  purchaseSurface: EpisodePurchaseSurface;
}

/** The generated `Episode` fields {@link toEpisodeRowPriceItem} reads. */
type RawEpisodeRowPrice = Pick<
  Episode,
  | "campaignEndsAt"
  | "campaignPrice"
  | "freeUntil"
  | "price"
  | "purchaseAvailability"
>;

/**
 * The server of the release before answers no access on these lists, and no
 * price on one of them, so unspecified stays absent here rather than being
 * read from the price as {@link toEpisodeAccessState} reads it.
 *
 * The lists do not state where an episode is sold yet (#9455), so one sold in
 * the app alone is quoted at its price.
 */
export const toEpisodeRowPriceItem = (
  episode: RawEpisodeRowPrice,
  access: EpisodeAccess | undefined
): EpisodeRowPriceItem => {
  const price = episode.price ?? 0;

  return {
    price,
    access: access ? toEpisodeAccessState(access, price) : undefined,
    campaign: toEpisodeCampaign(episode),
    freeUntil: episode.freeUntil || undefined,
    purchaseSurface: toEpisodePurchaseSurface(episode.purchaseAvailability),
  };
};

export const isPublicEpisodeBody = (access: EpisodeAccessState): boolean =>
  access === "free";

/**
 * Which grant opens an entitled body, from `EpisodeEntitlementSource`. A
 * purchase, a creator's own episode, a subscription, and a staff role are all
 * `entitled`, so this is what tells the author, the subscriber, and the staff
 * apart from a reader who bought the episode.
 */
export type EpisodeEntitlementSourceState =
  | "access_ticket"
  | "creator"
  | "purchase"
  | "staff"
  | "subscription";

export const toEpisodeEntitlementSource = (
  source: EpisodeEntitlementSource | number | undefined
): EpisodeEntitlementSourceState | undefined => {
  if (source === EpisodeEntitlementSource.PURCHASE) {
    return "purchase";
  }

  if (source === EpisodeEntitlementSource.ACCESS_TICKET) {
    return "access_ticket";
  }

  if (source === EpisodeEntitlementSource.CREATOR) {
    return "creator";
  }

  if (source === EpisodeEntitlementSource.STAFF) {
    return "staff";
  }

  if (source === EpisodeEntitlementSource.SUBSCRIPTION) {
    return "subscription";
  }

  return undefined;
};

/** The generated `EpisodeImage` fields {@link mapEpisodeImages} reads. */
type RawEpisodeImage = Pick<
  EpisodeImage,
  | "contentType"
  | "displayOrder"
  | "fileSizeBytes"
  | "height"
  | "id"
  | "imageUrl"
  | "width"
>;

const mapEpisodeImages = (
  images: RawEpisodeImage[] | undefined
): EpisodeImageItem[] =>
  (images ?? [])
    .map((image) => ({
      contentType: image.contentType ?? "",
      displayOrder: image.displayOrder ?? 0,
      fileSizeBytes: image.fileSizeBytes ?? 0n,
      height: image.height ?? 0,
      id: image.id ?? "",
      imageUrl: image.imageUrl ?? "",
      width: image.width ?? 0,
    }))
    .toSorted((left, right) => left.displayOrder - right.displayOrder);

/**
 * A published episode next to the one being read, in the same series.
 *
 * `isFree` rather than `price === 0`: a priced episode inside an open free
 * window is readable right now, and `price` is what it costs again once that
 * window closes. A link that read the price alone would call such an episode
 * paid on the way in and then open it for nothing.
 */
export interface EpisodeNeighborItem {
  /** The campaign price open on the episode; absent when none is. */
  campaign?: EpisodeCampaign;
  isFree: boolean;
  orderIndex: number;
  price: number;
  publicId: string;
  purchaseSurface: EpisodePurchaseSurface;
  title: string;
}

/** The generated `EpisodeNeighbor` fields {@link mapEpisodeNeighbor} reads. */
type RawEpisodeNeighbor = Pick<
  EpisodeNeighbor,
  | "campaignEndsAt"
  | "campaignPrice"
  | "isFree"
  | "orderIndex"
  | "price"
  | "publicId"
  | "purchaseAvailability"
  | "title"
>;

/**
 * `undefined` at the ends of a series, which is what the server sends when
 * there is no episode on that side, and also what a neighbour with no
 * `public_id` has to become: nothing can link to it.
 */
const mapEpisodeNeighbor = (
  neighbor: RawEpisodeNeighbor | undefined
): EpisodeNeighborItem | undefined => {
  const publicId = neighbor?.publicId ?? "";

  if (!neighbor || !publicId) {
    return undefined;
  }

  return {
    publicId,
    campaign: toEpisodeCampaign(neighbor),
    isFree: neighbor.isFree ?? false,
    orderIndex: neighbor.orderIndex ?? 0,
    price: neighbor.price ?? 0,
    purchaseSurface: toEpisodePurchaseSurface(neighbor.purchaseAvailability),
    title: neighbor.title ?? "",
  };
};

export interface EpisodeSeriesSummary {
  /**
   * Present only when the series is `r15` or `r18`. The episode page uses it
   * to interpose the same confirmation the series page does.
   */
  ageRating?: RestrictedAgeRating;
  /**
   * The work's artwork. A neighbouring episode is read without an eye-catch of
   * its own, so this is what a link to one shows at the head of its row.
   */
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  id: string;
  /**
   * The locale `title` is written in, which the series falls back to on its
   * own and so may differ from the episode's.
   */
  locale: Locale;
  publicId: string;
  title: string;
}

/**
 * Whether a series is still gaining episodes, as a name a screen can branch
 * on. `undefined` where the tenant has not said, which is a state a reader is
 * told nothing about rather than one worded as "unknown".
 */
export type SeriesSerializationStatus = "completed" | "hiatus" | "ongoing";

const toSeriesSerializationStatus = (
  status: SeriesStatus | undefined
): SeriesSerializationStatus | undefined => {
  switch (status) {
    case SeriesStatus.ONGOING: {
      return "ongoing";
    }

    case SeriesStatus.COMPLETED: {
      return "completed";
    }

    case SeriesStatus.HIATUS: {
      return "hiatus";
    }

    default: {
      return undefined;
    }
  }
};

const WEEKDAY_NUMBER_SET: ReadonlySet<number> = new Set(WEEKDAY_NUMBERS);

/**
 * The days a schedule can name. A number outside them is dropped rather than
 * named: `formatWeekdayName` would write it out as the digit it is, and a
 * sentence reading "Updates on Monday and 9" is worse than one that leaves the
 * day out.
 */
const toScheduleWeekdays = (weekdays: number[] | undefined): number[] =>
  (weekdays ?? []).filter((weekday) => WEEKDAY_NUMBER_SET.has(weekday));

/** One genre a series carries, as the tenant ordered its genres. */
export interface SeriesGenreItem {
  /**
   * The locale `name` is written in: the reader's, else the tenant's default,
   * else the genre's oldest name.
   */
  locale: Locale;
  name: string;
  publicId: string;
}

/** The generated `Genre` fields {@link toSeriesGenreItem} reads. */
type RawSeriesGenre = Pick<Genre, "locale" | "name" | "publicId">;

/**
 * A genre with no `public_id` is dropped: the id is what a genre page is
 * addressed by, so a chip built without one would link to the genre list.
 */
const toSeriesGenreItem = (
  genre: RawSeriesGenre,
  requestedLocale: Locale
): SeriesGenreItem[] => {
  const name = genre.name?.trim() ?? "";
  const publicId = genre.publicId?.trim() ?? "";

  return name.length > 0 && publicId.length > 0
    ? [
        {
          locale: servedLocaleFrom(genre.locale, requestedLocale),
          name,
          publicId,
        },
      ]
    : [];
};

/** One tag a series carries, by name, which is the order the server sends. */
export interface SeriesTagItem {
  name: string;
  slug: string;
}

/** The generated `Tag` fields {@link toSeriesTagItem} reads. */
type RawSeriesTag = Pick<Tag, "name" | "slug">;

/** A tag is addressed by its slug, so one without a slug is dropped. */
const toSeriesTagItem = (tag: RawSeriesTag): SeriesTagItem[] => {
  const name = tag.name?.trim() ?? "";
  const slug = tag.slug?.trim() ?? "";

  return name.length > 0 && slug.length > 0 ? [{ name, slug }] : [];
};

export interface SeriesDetail {
  ratingAverage: number;
  ratingCount: bigint;
  /** How this series publishes reader comments after its override is resolved. */
  commentMode: SeriesCommentMode;
  id: string;
  publicId: string;
  title: string;
  synopsis: string;
  /**
   * The locale `title` and `synopsis` are written in: the reader's, else the
   * tenant's default, else the series' oldest translation.
   */
  locale: Locale;
  /**
   * Every locale the tenant offers that the series has a translation in, and
   * `locale` itself: the languages its URL is published in.
   */
  publishedLocales: readonly Locale[];
  labelName: string;
  labelPublicId: string;
  /** Who the series is credited to, in role priority order. */
  credits: CreatorCredit[];
  /**
   * Present only when the series is `r15` or `r18`. The page shows a badge
   * and an interstitial; all-ages series omit both.
   */
  ageRating?: RestrictedAgeRating;
  status?: SeriesSerializationStatus;
  /**
   * The weekdays a new episode is expected on, as `EXTRACT(DOW)` numbers: 0 is
   * Sunday and 6 is Saturday. Empty is a series that keeps no weekly schedule,
   * which the page says nothing about rather than calling irregular.
   */
  scheduleWeekdays: number[];
  genres: SeriesGenreItem[];
  tags: SeriesTagItem[];
  readingPeriodHours: number;
  eyeCatchImageUpdatedAt?: string;
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  /** The series' wait-for-free rule; absent when the series offers none. */
  waitFree?: SeriesWaitFreeRule;
}

/**
 * A volume of the series on sale on the site: a run of its episodes sold
 * together at a price of its own. Like the rest of the series read it says
 * nothing about the reader; which of its episodes they hold is
 * `getMySeriesPurchaseState`'s to say.
 */
export interface VolumeItem {
  /** The volume's primary key, which the checkout addresses it by. */
  id: string;
  publicId: string;
  title: string;
  orderIndex: number;
  /** In the minor unit of the tenant currency, as an episode's price is. */
  price: number;
  /**
   * The episodes the volume holds, by `EpisodeItem.id`, in the volume's own
   * order: only those the site lists.
   */
  episodeIds: string[];
  /** Absent when the volume has no cover, and the series' stands in for it. */
  coverImageVariants?: EyeCatchImageVariant[];
  /**
   * Where the volume's printed book is sold, in the order the console put the
   * links in. Empty for a volume with none.
   */
  bookstoreLinks: VolumeBookstoreLink[];
}

/** A link to where a volume's printed book is sold at an online bookstore. */
export interface VolumeBookstoreLink {
  /** What the link's button says, which the tenant writes itself. */
  label: string;
  /** An https URL. */
  url: string;
}

/** The generated `Volume` fields {@link toVolumeItem} reads. */
type RawVolume = Pick<
  Volume,
  | "bookstoreLinks"
  | "coverImageVariants"
  | "episodeIds"
  | "id"
  | "orderIndex"
  | "price"
  | "publicId"
  | "title"
>;

const toVolumeItem = (volume: RawVolume): VolumeItem => ({
  bookstoreLinks: (volume.bookstoreLinks ?? []).map((link) => ({
    label: link.label ?? "",
    url: link.url ?? "",
  })),
  coverImageVariants: toEyeCatchImageVariants(volume.coverImageVariants),
  episodeIds: volume.episodeIds ?? [],
  id: volume.id ?? "",
  orderIndex: volume.orderIndex ?? 0,
  price: volume.price ?? 0,
  publicId: volume.publicId ?? "",
  title: volume.title ?? "",
});

/**
 * A series' wait-for-free rule: a signed-in reader may open one priced episode
 * for `accessHours`, and their next ticket is ready `rechargeHours` after they
 * use one. It says nothing about the reader, so it rides on the shared series
 * read; whether this reader has a ticket ready is `getMyWaitFreeTicketState`.
 */
export interface SeriesWaitFreeRule {
  accessHours: number;
  /**
   * The episodes a ticket cannot open, by `EpisodeItem.id`: the latest
   * `excludedLatestCount` of the series, resolved by the server so a page marks
   * them without counting.
   */
  excludedEpisodeIds: string[];
  excludedLatestCount: number;
  rechargeHours: number;
}

/** The generated `WaitFreeRule` fields {@link toSeriesWaitFreeRule} reads. */
type RawWaitFreeRule = Pick<
  WaitFreeRule,
  "accessHours" | "excludedEpisodeIds" | "excludedLatestCount" | "rechargeHours"
>;

export const toSeriesWaitFreeRule = (
  rule: RawWaitFreeRule | undefined
): SeriesWaitFreeRule | undefined =>
  rule
    ? {
        accessHours: rule.accessHours ?? 0,
        excludedEpisodeIds: [...(rule.excludedEpisodeIds ?? [])],
        excludedLatestCount: rule.excludedLatestCount ?? 0,
        rechargeHours: rule.rechargeHours ?? 0,
      }
    : undefined;

/**
 * How a series publishes reader comments after its own setting and the
 * tenant default have been resolved by GetSeriesDetail.
 */
export type SeriesCommentMode = "approval_required" | "disabled" | "immediate";

const toSeriesCommentMode = (
  mode: CommentMode | undefined
): SeriesCommentMode => {
  switch (mode) {
    case CommentMode.IMMEDIATE: {
      return "immediate";
    }

    case CommentMode.APPROVAL_REQUIRED: {
      return "approval_required";
    }

    default: {
      return "disabled";
    }
  }
};

export interface LabelListItem {
  publicId: string;
  name: string;
  /** Series published on the web right now. Zero for a label holding none. */
  seriesCount: number;
  eyeCatchImageUpdatedAt?: string;
  eyeCatchImageVariants?: EyeCatchImageVariant[];
}

/** The generated `PublishedLabel` fields {@link toLabelListItem} reads. */
type RawLabelListItem = Pick<
  PublishedLabel,
  | "eyeCatchImageUpdatedAt"
  | "eyeCatchImageVariants"
  | "name"
  | "publicId"
  | "publishedSeriesCount"
>;

export const toLabelListItem = (label: RawLabelListItem): LabelListItem => ({
  eyeCatchImageUpdatedAt: label.eyeCatchImageUpdatedAt || undefined,
  eyeCatchImageVariants: toEyeCatchImageVariants(label.eyeCatchImageVariants),
  name: label.name,
  publicId: label.publicId,
  seriesCount: label.publishedSeriesCount ?? 0,
});

export interface SeriesListPage {
  series: SeriesListItem[];
  /** Token for the previous page. Empty on the first page. */
  previousToken: string;
  /** Token for the next page. Empty on the last page. */
  nextToken: string;
}

/**
 * The sort a reader can pick, as the URL names it. Three of the five orders
 * `SeriesOrder` defines: a storefront asks for the newest, for the ones that
 * just gained an episode, and for the alphabet, and the reverse of each answers
 * no question of its own.
 */
export type SeriesListOrder = "newest" | "title" | "updated";

const seriesOrders: Record<SeriesListOrder, SeriesOrder> = {
  newest: SeriesOrder.PUBLISHED_AT_DESC,
  title: SeriesOrder.TITLE_ASC,
  updated: SeriesOrder.LATEST_EPISODE_AT_DESC,
};

const seriesStatusFilters: Record<SeriesSerializationStatus, SeriesStatus> = {
  completed: SeriesStatus.COMPLETED,
  hiatus: SeriesStatus.HIATUS,
  ongoing: SeriesStatus.ONGOING,
};

/**
 * How a published series list is narrowed and ordered.
 *
 * Every one of these is the server's. The states and counts they select on are
 * settled per read, so a list narrowed here would keep a series whose last free
 * window closed, or whose genre was taken off it, since the page was filled.
 *
 * A cursor token carries the order and the filters it was built for, so a
 * caller that changes any of them starts at page one again (`proto/README.md`).
 */
export interface SeriesListFilters {
  /** Empty applies no genre filter. */
  genrePublicId?: string;
  /** Keep only the series a reader can start without paying. */
  hasFreeEpisodes?: boolean;
  order?: SeriesListOrder;
  /** `undefined` applies no status filter, which is every state. */
  status?: SeriesSerializationStatus;
  /** Empty applies no tag filter. */
  tagSlug?: string;
  /**
   * Keep only the series expecting an episode on this weekday, as an
   * `EXTRACT(DOW)` number: 0 is Sunday and 6 is Saturday. `undefined` applies
   * no weekday filter — it cannot be 0, because 0 is Sunday.
   */
  weekday?: number;
}

export const creatorsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:creators`;

/**
 * A `genrePublicId` or `tagSlug` naming nothing of this tenant is `not_found`
 * on the RPC rather than an empty page, and arrives here as the read failure
 * every other RPC error does. The two screens that fix one resolve it against
 * {@link listPublishedGenres} / {@link findPublishedTagBySlug} first, so a URL
 * naming a genre nobody curates answers `notFound()` instead of a sentence
 * about the catalog being unavailable.
 */
export const listPublishedSeries = async (
  tenantId: string,
  {
    genrePublicId = "",
    hasFreeEpisodes = false,
    limit = 50,
    locale,
    order = "newest",
    status,
    tagSlug = "",
    token = "",
    weekday,
  }: SeriesListFilters & {
    limit?: number;
    locale: Locale;
    token?: string;
  }
): Promise<CachedReadResult<SeriesListPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  let response: Awaited<
    ReturnType<typeof apiClient.catalog.listPublishedSeries>
  >;

  try {
    response = await apiClient.catalog.listPublishedSeries({
      genrePublicId,
      hasFreeEpisodes,
      limit,
      locale,
      tagSlug,
      token,
      weekday,
      order: seriesOrders[order],
      status: status ? seriesStatusFilters[status] : SeriesStatus.UNSPECIFIED,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.series.list_failed")
    );
  }

  const series = (response.series ?? []).map(toSeriesListItem);

  return {
    ok: true,
    value: {
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
      series,
    },
  };
};

/** One published episode, beside the card of the series it belongs to. */
export interface PublishedEpisodeItem {
  episode: EpisodeItem;
  series: SeriesListItem;
}

/**
 * The newest published episodes of the whole catalogue, whichever series they
 * belong to; `latestPerSeries` keeps only the latest one of each series.
 */
export const listPublishedEpisodes = async (
  tenantId: string,
  {
    latestPerSeries = false,
    limit = 20,
    locale,
  }: {
    latestPerSeries?: boolean;
    limit?: number;
    locale: Locale;
  }
): Promise<CachedReadResult<PublishedEpisodeItem[]>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  // An edit to an episode that leaves it published, such as a new title, drops
  // the series detail tag alone; the other two are the series cards'.
  cacheTag(seriesDetailCacheTag(normalizedTenantId));
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  let response: ListPublishedEpisodesResponse;

  try {
    response = await apiClient.catalog.listPublishedEpisodes({
      latestPerSeries,
      limit,
      locale,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.series.list_failed")
    );
  }

  return {
    ok: true,
    // A row links to both its episode and its series, so one without either is
    // dropped.
    value: (response.episodes ?? []).flatMap(({ episode, series }) =>
      episode && series
        ? [
            {
              episode: toEpisodeItem(episode, locale),
              series: toSeriesListItem(series),
            },
          ]
        : []
    ),
  };
};

/** One series whose cover a genre's tile draws. */
export interface GenreFeaturedSeriesItem {
  ageRating?: RestrictedAgeRating;
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  publicId: string;
}

/** One genre the tenant curates, beside how many of its series are published. */
export interface PublishedGenreItem {
  /**
   * The eye-catch the console uploaded for the genre, which a screen draws in
   * place of its covers. `undefined` when the genre has none.
   */
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  featuredSeries: GenreFeaturedSeriesItem[];
  /**
   * The locale `name` is written in: the reader's, else the tenant's default,
   * else the genre's oldest name.
   */
  locale: Locale;
  publicId: string;
  name: string;
  slug: string;
  publishedSeriesCount: number;
}

/**
 * The generated `PublishedGenreFeaturedSeries` fields
 * {@link toGenreFeaturedSeriesItem} reads.
 */
type RawGenreFeaturedSeries = Pick<
  PublishedGenreFeaturedSeries,
  "ageRating" | "eyeCatchImageVariants" | "publicId"
>;

/**
 * An entry with no `public_id` is dropped, as a genre is in
 * {@link toSeriesGenreItem}: the id is what keeps one cover apart from the next.
 */
const toGenreFeaturedSeriesItem = (
  series: RawGenreFeaturedSeries
): GenreFeaturedSeriesItem[] => {
  const publicId = series.publicId?.trim() ?? "";

  return publicId.length > 0
    ? [
        withRestrictedAgeRating(
          {
            eyeCatchImageVariants: toEyeCatchImageVariants(
              series.eyeCatchImageVariants
            ),
            publicId,
          },
          series.ageRating
        ),
      ]
    : [];
};

/** The generated `PublishedGenre` fields {@link toPublishedGenreItem} reads. */
type RawPublishedGenre = Pick<
  PublishedGenre,
  | "eyeCatchImageVariants"
  | "featuredSeries"
  | "locale"
  | "name"
  | "publicId"
  | "publishedSeriesCount"
  | "slug"
>;

const toPublishedGenreItem = (
  genre: RawPublishedGenre,
  requestedLocale: Locale
): PublishedGenreItem => ({
  eyeCatchImageVariants: toEyeCatchImageVariants(genre.eyeCatchImageVariants),
  featuredSeries: (genre.featuredSeries ?? []).flatMap(
    toGenreFeaturedSeriesItem
  ),
  locale: servedLocaleFrom(genre.locale, requestedLocale),
  name: genre.name?.trim() ?? "",
  publicId: genre.publicId ?? "",
  publishedSeriesCount: genre.publishedSeriesCount ?? 0,
  slug: genre.slug ?? "",
});

/**
 * Every genre of the tenant, in the order the console put them in.
 *
 * The whole list rather than one page: a genre row is a name, a count, and a
 * few covers, the set is curated small enough to browse, and the three places that read it —
 * the browse page, the chips on the home page, and the filter on the series
 * list — each want all of it. Paging it would give the reader a "next page" of
 * a classification the tenant arranged to be seen at once.
 *
 * A genre no published series carries is still in it, because the URL of its
 * page has to keep working after its last series is taken down. That is also
 * what makes this the lookup the genre pages resolve their id against: a genre
 * missing here is a genre the tenant does not have.
 */
export const listPublishedGenres = async (
  tenantId: string,
  locale: Locale
): Promise<CachedReadResult<PublishedGenreItem[]>> => {
  "use cache";

  // The ranking batch reorders the covers daily without a write that drops
  // the tag, and having it drop the series list tag would rebuild every list
  // for one module, so the entry revalidates on its own and expires after a
  // day left idle.
  cacheLife({ expire: 86_400, revalidate: 900 });

  const normalizedTenantId = tenantId.trim();
  // The tag the admin console drops when a genre is created, renamed,
  // reordered, or given or cleared of its eye-catch, and when a series changes
  // the genres it carries, its cover, or whether it is published.
  cacheTag(seriesListCacheTag(normalizedTenantId));

  const genres: PublishedGenreItem[] = [];
  let stop: CursorWalkStop;

  try {
    stop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.catalog.listPublishedGenres({
          limit,
          locale,
          token,
          includeAgeRatedFeaturedSeries: true,
          surface: ClientSurface.WEB,
          tenant: { tenantId: normalizedTenantId },
        });

        return {
          items: response.genres ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          genres.push(toPublishedGenreItem(item, locale));
        }
      }
    );
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.genres.list_failed")
    );
  }

  // A walk that stopped on its own budget, or on a token it had already seen,
  // read some of the classification rather than all of it. Every caller treats
  // this list as the whole of it — the genre page decides a 404 on a genre
  // being absent from it — so a partial answer is reported as a failed read
  // instead of being passed off as the tenant's genres.
  if (stop !== "completed") {
    const t = await getMessagesFor(locale);

    return cachedReadFailure(t("storefront.genres.list_failed"));
  }

  return { ok: true, value: genres };
};

/**
 * The tag a slug names, or `null` when no published series carries it.
 *
 * A tag is addressed by its slug, and the slug is the identity of a name
 * rather than a second name, so the page a reader lands on has to read the tag
 * back to say what it is called. There is no RPC that takes one slug —
 * `ListPublishedTags` is the whole vocabulary — so the slug is looked up in
 * the tenant's cached vocabulary, {@link readPublishedTagTable}. This function
 * is deliberately not a `"use cache"` scope of its own: keyed by the slug, it
 * would store an entry for every slug anyone asks for, a made-up one included.
 *
 * `null` is the answer for a tag nothing published carries as well as for one
 * that never existed, and the tag page answers both with `notFound()`: a tag
 * exists because a series carries it, so one no published series carries has
 * no page to keep working.
 *
 * A failure is returned without dropping a cache entry, because the tag page
 * calls this outside every cache scope. A `"use cache"` caller drops its own
 * entry: a partial vocabulary is stored, so nothing here does it for them.
 */
export const findPublishedTagBySlug = async (
  tenantId: string,
  slug: string,
  locale: Locale
): Promise<CachedReadResult<PublishedTagItem | null>> => {
  const [table, t] = await Promise.all([
    readPublishedTagTable(tenantId),
    getMessagesFor(locale),
  ]);

  const fallback = t("storefront.tags.detail_failed");

  if (!table.ok) {
    return {
      message: rpcErrorMessage(
        table.code === null ? undefined : new ConnectError("", table.code),
        fallback,
        { locale }
      ),
      ok: false,
    };
  }

  const tag = table.tags.get(slug.trim());

  if (tag) {
    return { ok: true, value: tag };
  }

  // A slug missing from a vocabulary read part way is a failure rather than
  // `null`, which would send the tag page to `notFound()` for a tag that is
  // only further down the list than the walk got.
  if (!table.complete) {
    return { message: fallback, ok: false };
  }

  return { ok: true, value: null };
};

/**
 * Published series in recommendation order: the ones the ranking snapshot names
 * first, then everything else newest first.
 *
 * The ranking is what the engagement batch builds out of reading, purchase and
 * rating signals. A tenant whose signals have not produced a snapshot yet gets
 * the newest published series alone.
 */
export const listRecommendedSeries = async (
  tenantId: string,
  {
    limit = 6,
    locale,
    token = "",
  }: { limit?: number; locale: Locale; token?: string }
): Promise<CachedReadResult<SeriesListPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  // These tags cover the half of the answer this app can observe: which series
  // exist and are published. The ranking snapshot itself is replaced by a batch
  // that never calls back here, so a new snapshot arrives with the cache
  // profile's own revalidation rather than with a tag.
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  let response: ListRecommendedSeriesResponse;

  try {
    response = await apiClient.catalog.listRecommendedSeries({
      limit,
      locale,
      token,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.top.recommended_failed")
    );
  }

  return {
    ok: true,
    value: {
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
      series: (response.series ?? []).map(toSeriesListItem),
    },
  };
};

/**
 * {@link listRecommendedSeries} as the server orders it for one signed-in
 * reader, or `signed_out` when there is no reader to order it for.
 */
export type MyRecommendedSeriesPage =
  | { access: "signed_in"; page: SeriesListPage }
  | { access: "signed_out" };

/**
 * Published series ordered for the signed-in reader from what they read,
 * bought, rated, favourited, and commented on in the last 28 days. A reader the
 * recommendation batch has no features for gets exactly what
 * {@link listRecommendedSeries} answers, so the two never disagree about a new
 * account.
 *
 * Private, because the order is this reader's alone: a shared entry would hand
 * one reader's history to the next. `accessToken` is an argument so the private
 * cache key includes the session. A guest skips the RPC, and a session the API
 * rejects is reported the same way, so a stale cookie leaves the caller on the
 * shared shelf rather than on a failure.
 *
 * A token carries which of the two orders it was built in, so one minted
 * before the batch wrote or dropped the reader's features is rejected and the
 * caller starts again at the first page.
 */
export const listMyRecommendedSeries = async (
  tenantId: string,
  accessToken: string,
  {
    limit = 6,
    locale,
    token = "",
  }: { limit?: number; locale: Locale; token?: string }
): Promise<CachedReadResult<MyRecommendedSeriesPage>> => {
  "use cache: private";

  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();
  // The tags `listRecommendedSeries` carries, for the same reason: they cover
  // which series exist and are published. The features are rebuilt by a batch
  // that never calls back here, so they arrive with the cache profile's own
  // revalidation.
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  if (!accessToken) {
    return { ok: true, value: { access: "signed_out" } };
  }

  let response: ListMyRecommendedSeriesResponse;

  try {
    response = await apiClient.catalog.listMyRecommendedSeries(
      {
        limit,
        locale,
        token,
        surface: ClientSurface.WEB,
        tenant: { tenantId: normalizedTenantId },
      },
      buildSessionHeaders(accessToken)
    );
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return { ok: true, value: { access: "signed_out" } };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.top.recommended_failed")
    );
  }

  return {
    ok: true,
    value: {
      access: "signed_in",
      page: {
        nextToken: response.nextToken ?? "",
        previousToken: response.previousToken ?? "",
        series: (response.series ?? []).map(toSeriesListItem),
      },
    },
  };
};

export const seriesCacheTag = (
  tenantId: string,
  seriesPublicId: string
): string => `tenant:${tenantId.trim()}:series:${seriesPublicId.trim()}`;

/**
 * The tenant's other published series, the most related to `seriesId` first.
 *
 * Relatedness is the server's: shared creators weigh most, then the label, then
 * each genre and each tag. The list does not stop at the related ones — a
 * series sharing nothing still takes its place among the rest, in the ranking
 * order the storefront uses — so the strip under a brand new title shows what
 * the tenant's readers are reading rather than nothing at all.
 *
 * A subject series that is missing, unpublished, or another tenant's answers
 * with an empty page. That is the "nothing" value rather than a failure: it is
 * what the section has to show when the series it hangs under goes away between
 * two reads, and it is cacheable.
 *
 * A token carries the series it was scored against, so it cannot be continued
 * under a different one.
 */
export const listRelatedSeries = async (
  tenantId: string,
  {
    limit = 4,
    locale,
    seriesId,
    seriesPublicId,
    token = "",
  }: {
    limit?: number;
    locale: Locale;
    seriesId: string;
    /** Keys the tag the API drops this entry by. */
    seriesPublicId: string;
    token?: string;
  }
): Promise<CachedReadResult<SeriesListPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  const normalizedSeriesPublicId = seriesPublicId.trim();
  // Which series are published decides the tail of the answer, and the subject
  // series' own label, genres and tags decide the order of the head, so an edit
  // to either is what this entry has to follow. The ranking that breaks the
  // ties is replaced by a batch that never calls back here, so a new snapshot
  // arrives with the cache profile's own revalidation rather than with a tag.
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));
  cacheTag(seriesCacheTag(normalizedTenantId, normalizedSeriesPublicId));

  let response: ListRelatedSeriesResponse;

  try {
    response = await apiClient.catalog.listRelatedSeries({
      limit,
      locale,
      token,
      seriesId: seriesId.trim(),
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return {
        ok: true,
        value: { nextToken: "", previousToken: "", series: [] },
      };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.related.list_failed")
    );
  }

  return {
    ok: true,
    value: {
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
      series: (response.series ?? []).map(toSeriesListItem),
    },
  };
};

/** The window a ranking snapshot covers, as the site names it in a URL. */
export type RankingPeriodName = "daily" | "weekly";

/** One series at the position the snapshot gave it. */
export interface RankedSeriesItem {
  rank: number;
  /**
   * The position the series held in the period before this one. Absent when
   * there is no earlier snapshot, and when that snapshot did not rank this
   * series — a new entry has no movement to draw, which is not the same as
   * having moved from position 0.
   */
  previousRank?: number;
  series: SeriesListItem;
}

export interface RankedSeriesPage {
  rankedSeries: RankedSeriesItem[];
  /** Token for the previous page. Empty on the first page. */
  previousToken: string;
  /** Token for the next page. Empty on the last page. */
  nextToken: string;
  /**
   * When the batch computed the snapshot this page comes from (RFC 3339).
   * Empty when the tenant has no snapshot yet, which is what tells an empty
   * chart apart from the last page of one.
   */
  computedAt: string;
  /** The ranked window as calendar dates in the tenant's time zone. */
  periodStart: string;
  periodEnd: string;
}

const rankingPeriods: Record<RankingPeriodName, RankingPeriod> = {
  daily: RankingPeriod.DAILY,
  weekly: RankingPeriod.WEEKLY,
};

/**
 * Which rating's leaderboard to read. Each rating is ranked on its own, and
 * `all` is the one every reader may see.
 */
export type RankingAgeRatingName = "all" | NamedAgeRating;

const rankingAgeRatings: Record<RankingAgeRatingName, SeriesAgeRating> = {
  all: SeriesAgeRating.ALL,
  r15: SeriesAgeRating.R15,
  r18: SeriesAgeRating.R18,
};

interface RankedSeriesQuery {
  ageRating: RankingAgeRatingName;
  limit?: number;
  locale: Locale;
  period: RankingPeriodName;
  token?: string;
}

interface SharedRankedSeriesQuery extends RankedSeriesQuery {
  /**
   * The genre whose own leaderboard to read, empty for the tenant-wide one. A
   * genre is ranked among all-ages series alone, so it goes with `all`.
   */
  genrePublicId?: string;
}

const toRankedSeriesPage = (
  response: ListRankedSeriesResponse
): RankedSeriesPage => ({
  computedAt: response.computedAt ?? "",
  nextToken: response.nextToken ?? "",
  periodEnd: response.periodEnd ?? "",
  periodStart: response.periodStart ?? "",
  previousToken: response.previousToken ?? "",
  rankedSeries: (response.rankedSeries ?? []).flatMap((ranked) =>
    ranked.series
      ? [
          {
            previousRank: ranked.previousRank,
            rank: ranked.rank,
            series: toSeriesListItem(ranked.series),
          },
        ]
      : []
  ),
});

/**
 * One page of the latest ranking snapshot for a period and rating, in the
 * positions that snapshot recorded.
 *
 * Unlike {@link listRecommendedSeries} this is the leaderboard itself: only
 * what the batch ranked, at the positions it assigned, so a series unpublished
 * since the snapshot was written leaves a gap rather than pulling the rest of
 * the chart up. A tenant the batch has not ranked yet answers with an empty
 * page and an empty `computedAt` instead of an error.
 *
 * This is the shared read, so it serves only a rating the tenant's age rule
 * does not cover; a covered one goes through {@link listReaderRankedSeries}.
 *
 * A token carries the period, rating, and genre it was built for, so changing
 * any of them restarts at page 1.
 */
export const listRankedSeries = async (
  tenantId: string,
  {
    ageRating,
    genrePublicId = "",
    limit = 20,
    locale,
    period,
    token = "",
  }: SharedRankedSeriesQuery
): Promise<CachedReadResult<RankedSeriesPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  // The two tags `listRecommendedSeries` carries, for the same reason: they
  // cover which series exist and are published, while the snapshot itself is
  // replaced by a batch that never calls back here and therefore arrives with
  // the cache profile's own revalidation.
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  let response: ListRankedSeriesResponse;

  try {
    response = await apiClient.catalog.listRankedSeries({
      ageRating: rankingAgeRatings[ageRating],
      period: rankingPeriods[period],
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
      genrePublicId,
      limit,
      locale,
      token,
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.ranking.list_failed")
    );
  }

  return { ok: true, value: toRankedSeriesPage(response) };
};

/**
 * A rating the tenant's age rule covers, as the server answers it to this
 * reader: the page, or `age_restricted` when the rule withholds that rating
 * from them.
 */
export type ReaderRankedSeriesPage =
  | { access: "open"; page: RankedSeriesPage }
  | { access: "age_restricted" };

/**
 * {@link listRankedSeries} for a rating the tenant's age rule covers, which
 * the server answers only with the reader's session and privately to them.
 * A guest skips the RPC, since the server would refuse them the same way.
 *
 * `accessToken` is an argument so the private cache key includes the session.
 */
export const listReaderRankedSeries = async (
  tenantId: string,
  accessToken: string,
  { ageRating, limit = 20, locale, period, token = "" }: RankedSeriesQuery
): Promise<CachedReadResult<ReaderRankedSeriesPage>> => {
  "use cache: private";

  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  if (!accessToken) {
    return { ok: true, value: { access: "age_restricted" } };
  }

  let response: ListRankedSeriesResponse;

  try {
    response = await apiClient.catalog.listRankedSeries(
      {
        ageRating: rankingAgeRatings[ageRating],
        period: rankingPeriods[period],
        surface: ClientSurface.WEB,
        tenant: { tenantId: normalizedTenantId },
        limit,
        locale,
        token,
      },
      buildSessionHeaders(accessToken)
    );
  } catch (error) {
    if (isRpcError(error, Code.PermissionDenied)) {
      return { ok: true, value: { access: "age_restricted" } };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.ranking.list_failed")
    );
  }

  return {
    ok: true,
    value: { access: "open", page: toRankedSeriesPage(response) },
  };
};

export interface LabelListPage {
  labels: LabelListItem[];
  /** Token for the previous page. Empty on the first page. */
  previousToken: string;
  /** Token for the next page. Empty on the last page. */
  nextToken: string;
}

/** Matches SearchPublishedSeries: empty after trim is rejected, max 100 runes. */
export const SEARCH_QUERY_MAX_LENGTH = 100;

/**
 * `query` is the keyword the token was built for — sending a token from
 * another query is rejected by the server, and so is one sent with another
 * sort or filter.
 *
 * An `order` left out is the search's own order rather than the newest first
 * {@link listPublishedSeries} falls back to. A `genrePublicId` naming no genre
 * of this tenant is `not_found` on the RPC and arrives as the read failure
 * every other RPC error does.
 */
export const searchPublishedSeries = async (
  tenantId: string,
  {
    genrePublicId = "",
    hasFreeEpisodes = false,
    limit = 20,
    locale,
    order,
    query,
    status,
    token = "",
  }: Pick<
    SeriesListFilters,
    "genrePublicId" | "hasFreeEpisodes" | "order" | "status"
  > & { limit?: number; locale: Locale; query: string; token?: string }
): Promise<CachedReadResult<SeriesListPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  cacheTag(seriesListCacheTag(normalizedTenantId));
  cacheTag(creatorsCacheTag(normalizedTenantId));

  let response: Awaited<
    ReturnType<typeof apiClient.catalog.searchPublishedSeries>
  >;

  try {
    response = await apiClient.catalog.searchPublishedSeries({
      genrePublicId,
      hasFreeEpisodes,
      limit,
      locale,
      query,
      token,
      order: order ? seriesOrders[order] : SeriesOrder.UNSPECIFIED,
      status: status ? seriesStatusFilters[status] : SeriesStatus.UNSPECIFIED,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.search.series_failed")
    );
  }

  const series = (response.series ?? []).map(toSeriesListItem);

  return {
    ok: true,
    value: {
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
      series,
    },
  };
};

export const labelsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:labels`;

/**
 * The tenant's labels, newest first. Every label is listed, one with no
 * published series included, so the label list keeps reaching a label whose
 * last series came down; `hasPublishedSeries` narrows it to the labels a reader
 * can open a series of, for a module that features labels rather than lists
 * them. A token belongs to the value it was built under.
 */
export const listPublishedLabels = async (
  tenantId: string,
  {
    hasPublishedSeries = false,
    limit = 50,
    locale,
    token = "",
  }: {
    hasPublishedSeries?: boolean;
    limit?: number;
    locale: Locale;
    token?: string;
  }
): Promise<CachedReadResult<LabelListPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  cacheTag(labelsCacheTag(normalizedTenantId));
  // Which labels the list holds, and the series count on each, depend on
  // where their series are published.
  cacheTag(seriesListCacheTag(normalizedTenantId));

  let response: Awaited<
    ReturnType<typeof apiClient.catalog.listPublishedLabels>
  >;

  try {
    response = await apiClient.catalog.listPublishedLabels({
      hasPublishedSeries,
      limit,
      token,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.labels.list_failed")
    );
  }

  return {
    ok: true,
    value: {
      labels: (response.labels ?? []).map(toLabelListItem),
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
    },
  };
};

/**
 * Labels whose name matches, narrowed to the ones that still hold a published
 * series — which is what separates this from {@link getPublishedLabelDetail},
 * an address that keeps answering after the last series behind it comes down.
 * A publish therefore changes the answer, so the series list tag invalidates it
 * alongside the label tag.
 *
 * Cursor pagination as {@link searchPublishedSeries}, including the rule that a
 * token belongs to the query it was built for.
 */
export const searchPublishedLabels = async (
  tenantId: string,
  {
    limit = 20,
    locale,
    query,
    token = "",
  }: { limit?: number; locale: Locale; query: string; token?: string }
): Promise<CachedReadResult<LabelListPage>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  cacheTag(labelsCacheTag(normalizedTenantId));
  cacheTag(seriesListCacheTag(normalizedTenantId));

  let response: Awaited<
    ReturnType<typeof apiClient.catalog.searchPublishedLabels>
  >;

  try {
    response = await apiClient.catalog.searchPublishedLabels({
      limit,
      query,
      token,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.search.labels_failed")
    );
  }

  return {
    ok: true,
    value: {
      labels: (response.labels ?? []).map(toLabelListItem),
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
    },
  };
};

/**
 * The series a `GetSeriesDetail` answer describes, or `undefined` when it names
 * none. `requestedLocale` is what a series that names no served locale is read
 * as written in.
 */
const toSeriesDetail = (
  response: Pick<
    GetSeriesDetailResponse,
    "commentMode" | "publishedLocales" | "series" | "waitFree"
  >,
  requestedLocale: Locale
): SeriesDetail | undefined => {
  const { series } = response;

  if (!series) {
    return undefined;
  }

  const locale = servedLocaleFrom(series.locale, requestedLocale);

  return withRestrictedAgeRating(
    {
      locale,
      commentMode: toSeriesCommentMode(response.commentMode),
      credits: toCreatorCredits(series.creators),
      eyeCatchImageUpdatedAt: series.eyeCatchImageUpdatedAt || undefined,
      eyeCatchImageVariants: toEyeCatchImageVariants(
        series.eyeCatchImageVariants
      ),
      genres: (series.genres ?? []).flatMap((genre) =>
        toSeriesGenreItem(genre, requestedLocale)
      ),
      id: series.id ?? "",
      labelName: series.label?.name?.trim() ?? "",
      labelPublicId: series.label?.publicId?.trim() ?? "",
      publicId: series.publicId ?? "",
      publishedLocales: publishedLocalesFrom(response.publishedLocales, locale),
      ratingAverage: series.ratingAverage,
      ratingCount: series.ratingCount,
      readingPeriodHours: series.readingPeriodHours ?? 0,
      scheduleWeekdays: toScheduleWeekdays(series.scheduleWeekdays),
      status: toSeriesSerializationStatus(series.status),
      synopsis: series.synopsis ?? "",
      tags: (series.tags ?? []).flatMap(toSeriesTagItem),
      title: series.title ?? "",
      waitFree: toSeriesWaitFreeRule(response.waitFree),
    },
    series.ageRating
  );
};

export const seriesDetailCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:series:detail`;

/**
 * `ok: true` with a `null` value when the series does not exist, is
 * unpublished, or belongs to another tenant — the server returns `not_found`
 * for all three, and the public site must not tell them apart either.
 *
 * `ok: false` when the fetch itself failed.
 */
export const getSeriesDetail = async (
  tenantId: string,
  seriesPublicId: string,
  locale: Locale
): Promise<
  CachedReadResult<{
    episodes: EpisodeItem[];
    series: SeriesDetail;
    volumes: VolumeItem[];
  } | null>
> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  const normalizedSeriesPublicId = seriesPublicId.trim();
  cacheTag(seriesDetailCacheTag(normalizedTenantId));
  cacheTag(seriesCacheTag(normalizedTenantId, normalizedSeriesPublicId));

  let response;

  try {
    response = await apiClient.catalog.getSeriesDetail({
      locale,
      publicId: normalizedSeriesPublicId,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: null };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.series.detail_failed")
    );
  }

  const series = toSeriesDetail(response, locale);

  if (!series) {
    return { ok: true, value: null };
  }

  return {
    ok: true,
    value: {
      series,
      episodes: (response.episodes ?? [])
        .map((episode) => toEpisodeItem(episode, locale))
        .toSorted((a, b) => a.orderIndex - b.orderIndex),
      volumes: (response.volumes ?? [])
        .map(toVolumeItem)
        .toSorted((a, b) => a.orderIndex - b.orderIndex),
    },
  };
};

/**
 * `ok: true` with a `null` value when the episode is missing, unpublished, or
 * not part of `seriesPublicId`. Same `"use cache"` contract as
 * `getSeriesDetail`: a failure is a value, never a throw.
 */
export const getEpisodeDetail = async (
  tenantId: string,
  seriesPublicId: string,
  episodePublicId: string,
  locale: Locale
): Promise<
  CachedReadResult<{
    access: EpisodeAccessState;
    episode: EpisodeDetail;
    images: EpisodeImageItem[];
    nextEpisode: EpisodeNeighborItem | undefined;
    /**
     * The first later episode free to read right now, which a locked body
     * offers instead. It is the same for every reader, so it is read here
     * rather than beside the session.
     */
    nextFreeEpisode: EpisodeNeighborItem | undefined;
    /**
     * The server's blurred renditions of the opening pages, set beside
     * `locked` and `age_restricted` alone. They are the same for every reader
     * and carry no key material, so this shared entry can hold them.
     */
    previewImages: EpisodeImageItem[];
    /**
     * The opening pages the episode opens to every reader as a preview, set
     * beside `locked` alone. Their URLs carry a free body's media token, which
     * is the same for every reader of a series the age rule does not cover;
     * on one it does cover the shared read answers `age_restricted`, so none
     * reaches this entry.
     */
    previewPages: EpisodeImageItem[];
    previousEpisode: EpisodeNeighborItem | undefined;
    /**
     * Every locale the tenant offers that the episode has a translation in,
     * and the episode's own `locale`: the languages its URL is published in.
     */
    publishedLocales: readonly Locale[];
    series: EpisodeSeriesSummary;
    /**
     * The amounts a reader may tip the episode's Authors, in the minor unit of
     * the tenant's currency, in ascending order, and empty while the tenant
     * takes no tips. They are the tenant's, the same for every reader.
     */
    tipAmounts: readonly number[];
  } | null>
> => {
  "use cache";

  // A free episode's image URLs carry the key material its pages are
  // encrypted under, which rotates daily and is guaranteed to be good for at
  // least a day. This entry is shared by every reader, and the default
  // profile would let it be served indefinitely once nothing revalidates it,
  // so it is bounded well under that floor: no reader is handed material
  // that has already rotated away.
  cacheLife({ expire: 3600, revalidate: 900 });

  const normalizedTenantId = tenantId.trim();
  const normalizedSeriesPublicId = seriesPublicId.trim();
  const normalizedEpisodePublicId = episodePublicId.trim();
  cacheTag(seriesDetailCacheTag(normalizedTenantId));
  cacheTag(seriesCacheTag(normalizedTenantId, normalizedSeriesPublicId));

  let response;

  try {
    response = await apiClient.catalog.getEpisodeDetail({
      locale,
      publicId: normalizedEpisodePublicId,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: null };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.episode.detail_failed")
    );
  }

  const series = response.series
    ? withRestrictedAgeRating(
        {
          eyeCatchImageVariants: toEyeCatchImageVariants(
            response.series.eyeCatchImageVariants
          ),
          id: response.series.id,
          locale: servedLocaleFrom(response.series.locale, locale),
          publicId: response.series.publicId,
          title: response.series.title,
        },
        response.series.ageRating
      )
    : undefined;

  if (
    !response.episode ||
    !series ||
    series.publicId !== normalizedSeriesPublicId
  ) {
    return { ok: true, value: null };
  }

  const episode = mapEpisodeDetail(response.episode, locale);

  return {
    ok: true,
    value: {
      episode,
      series,
      access: toEpisodeAccessState(response.access, episode.price),
      images: mapEpisodeImages(response.images),
      nextEpisode: mapEpisodeNeighbor(response.nextEpisode),
      nextFreeEpisode: mapEpisodeNeighbor(response.nextFreeEpisode),
      previewImages: mapEpisodeImages(response.previewImages),
      previewPages: mapEpisodeImages(response.previewPages),
      previousEpisode: mapEpisodeNeighbor(response.previousEpisode),
      publishedLocales: publishedLocalesFrom(
        response.publishedLocales,
        episode.locale
      ),
      tipAmounts: response.tipAmounts ?? [],
    },
  };
};

/**
 * The private reads of what the signed-in reader may open: an episode's body
 * and the wait-for-free ticket they hold on its series. Using a ticket changes
 * both, for that reader alone, so the Action drops this one tag rather than
 * the series tags every shared catalog read carries.
 */
export const readerAccessCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:reader-access`;

/**
 * Session-aware body for a paid episode. Shared `getEpisodeDetail` is
 * anonymous, so a ticket or purchase never appears there — this private read
 * sends the bearer and returns entitled images or a locked gate.
 *
 * `accessToken` is an argument so the private cache key includes the session
 * and the caller does not resolve cookies twice. Guests skip the RPC: no
 * token means locked, same as the server would answer without a bearer.
 */
export const getEpisodeViewer = async (
  tenantId: string,
  seriesPublicId: string,
  episodePublicId: string,
  accessToken: string,
  locale: Locale,
  checkoutSessionId = ""
): Promise<
  CachedReadResult<{
    access: EpisodeAccessState;
    /**
     * RFC3339 instant the reader stops being entitled, empty where a grant
     * they hold has no end, and beside anything but `entitled`.
     */
    entitlementEndsAt: string;
    /** Set only beside `entitled`. */
    entitlementSource?: EpisodeEntitlementSourceState;
    images: EpisodeImageItem[];
    /**
     * The opening pages the episode opens as a preview, set beside `locked`
     * alone, with this reader's media token where the age rule covers the
     * series.
     */
    previewPages: EpisodeImageItem[];
  } | null>
> => {
  "use cache: private";

  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();
  const normalizedSeriesPublicId = seriesPublicId.trim();
  const normalizedEpisodePublicId = episodePublicId.trim();
  cacheTag(seriesDetailCacheTag(normalizedTenantId));
  cacheTag(seriesCacheTag(normalizedTenantId, normalizedSeriesPublicId));
  cacheTag(readerAccessCacheTag(normalizedTenantId));

  // The return URL carries an opaque value naming the provider's checkout.
  // Including it in this private cache key makes the first post-payment reader
  // check fresh rather than reusing the locked body cached before Checkout.
  void checkoutSessionId.trim();

  if (!accessToken) {
    return {
      ok: true,
      value: {
        access: "locked",
        entitlementEndsAt: "",
        images: [],
        previewPages: [],
      },
    };
  }

  let response;

  try {
    response = await apiClient.catalog.getEpisodeDetail(
      {
        locale,
        publicId: normalizedEpisodePublicId,
        surface: ClientSurface.WEB,
        tenant: { tenantId: normalizedTenantId },
      },
      buildSessionHeaders(accessToken)
    );
  } catch (error) {
    // The public read already established this episode exists. A
    // permission_denied here is a body-access denial, not an existence
    // question, so it must not become notFound() on a page that already
    // showed the title.
    if (isRpcError(error, Code.PermissionDenied)) {
      return {
        ok: true,
        value: {
          access: "locked",
          entitlementEndsAt: "",
          images: [],
          previewPages: [],
        },
      };
    }

    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: null };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.episode.detail_failed")
    );
  }

  const seriesPublicIdFromResponse = response.series?.publicId ?? "";

  if (
    !response.episode ||
    seriesPublicIdFromResponse !== normalizedSeriesPublicId
  ) {
    return { ok: true, value: null };
  }

  return {
    ok: true,
    value: {
      access: toEpisodeAccessState(response.access, response.episode.price),
      entitlementEndsAt: response.entitlementEndsAt ?? "",
      entitlementSource: toEpisodeEntitlementSource(response.entitlementSource),
      images: mapEpisodeImages(response.images),
      previewPages: mapEpisodeImages(response.previewPages),
    },
  };
};

/**
 * The body's image URLs again, by image id, read past every cache: each read
 * of the episode signs its URLs with a new media token, and that token is what
 * the reader's open viewer has run out of.
 *
 * Answers nothing once the body is no longer the reader's to read, so a page
 * whose URL expired after the reader's entitlement ended stays refused; and
 * nothing either where the read is refused or unavailable, which leaves the
 * page to its reload control.
 */
export const renewEpisodeImageUrls = async ({
  accessToken,
  episodePublicId,
  locale,
  seriesPublicId,
  tenantId,
}: {
  accessToken: string;
  episodePublicId: string;
  locale: Locale;
  seriesPublicId: string;
  tenantId: string;
}): Promise<Record<string, string>> => {
  if (!accessToken) {
    return {};
  }

  let response;

  try {
    response = await apiClient.catalog.getEpisodeDetail(
      {
        locale,
        publicId: episodePublicId.trim(),
        surface: ClientSurface.WEB,
        tenant: { tenantId: tenantId.trim() },
      },
      buildSessionHeaders(accessToken)
    );
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {};
  }

  if (
    !response.episode ||
    response.series?.publicId !== seriesPublicId.trim()
  ) {
    return {};
  }

  const access = toEpisodeAccessState(response.access, response.episode.price);

  if (access !== "entitled" && !isPublicEpisodeBody(access)) {
    return {};
  }

  return Object.fromEntries(
    mapEpisodeImages(response.images).map((image) => [image.id, image.imageUrl])
  );
};
