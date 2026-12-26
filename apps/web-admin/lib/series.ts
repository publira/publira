import type {
  GetSeriesResponse,
  SeriesCreatorCredit as SeriesCreatorCreditMessage,
} from "@publira/api-client/admin/series";
import {
  CommentMode,
  SeriesAgeRating,
  SeriesStatus,
} from "@publira/api-client/admin/types";
import type { Series } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isMissingResourceRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorCode,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { RpcErrorReason } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { verifyAdminPageSession } from "./admin-page-session";
import {
  apiClient,
  withServiceHeaders,
  withSessionHeaders,
} from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { toSeriesTranslations } from "./catalog-translation";
import type { SeriesTranslationItem } from "./catalog-translation";
import type { CropRect } from "./crop-rect";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import type { EyeCatchImageChange } from "./eye-catch-image";
import {
  mentionsAspectImageRejection,
  mentionsImageRejection,
  mentionsStorageNotConfigured,
} from "./image-rejection";
import { getMessagesFor } from "./messages";
import type { AdminMessageKey } from "./messages";
import type { PurchaseAvailabilityOverride } from "./purchase-availability";
import {
  READING_DIRECTION_ENUM,
  toReadingDirectionValue,
} from "./reading-direction-enum";
import {
  DEFAULT_READING_DIRECTION,
  DEFAULT_SPREAD_START_INDEX,
} from "./reading-layout";
import type { ReadingLayout } from "./reading-layout";
import {
  DEFAULT_SERIES_AGE_RATING,
  DEFAULT_SERIES_STATUS,
  SERIES_AGE_RATING_VALUES,
  SERIES_STATUS_VALUES,
} from "./series-classification";
import type {
  SeriesAgeRatingValue,
  SeriesStatusValue,
} from "./series-classification";
import { SERIES_COMMENT_MODES } from "./series-comment-mode";
import type { SeriesCommentMode } from "./series-comment-mode";
import { getAccessToken } from "./session";
import { DEFAULT_SURFACE_AVAILABILITY } from "./surface-availability";
import type { SurfaceAvailabilityValue } from "./surface-availability";
import {
  SURFACE_AVAILABILITY_ENUM,
  toSurfaceAvailabilityOverrideEnum,
  toSurfaceAvailabilityValue,
} from "./surface-availability-enum";

/**
 * The tag `getSeries()` caches one series under. Every Action that changes a
 * stored series clears it, which is what carries the change back to the screen
 * that submitted — the forms do not refresh the router themselves.
 */
export const seriesCacheTag = (tenantId: string, publicId: string): string =>
  tenantCacheTag(tenantId, "console-series", publicId);

/**
 * The tag every series read is filed under — the lists and one series. The tag
 * above reaches one series, so on its own it carries a save back to the form
 * that submitted it and leaves `/series` showing the row as it stood until the
 * entry expired. One series carries this one too because its title is the one
 * in the tenant's default language, which a single save of the languages
 * changes for every series at once.
 */
export const seriesListCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-series");

/**
 * The tag `publira server` drops in every app when the tenant's series change
 * without this app — an API key creating or saving a series, a scheduled series
 * going live. The storefront's series lists carry it for the same reason, so
 * the console's lists carry it too rather than showing a series as it stood
 * before.
 */
export const seriesPublicationListCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "series", "list");

/**
 * The tag `publira server` drops in every app when one series changes without
 * this app, as the list's tag above does for every series. The series form
 * saves its genres, tags, and credits as whole lists, so a form opened on the
 * series as it stood before an API key saved it would put the old ones back.
 */
export const seriesPublicationCacheTag = (
  tenantId: string,
  publicId: string
): string => tenantCacheTag(tenantId, "series", publicId);

/**
 * One credit line of a series: who, and in what role. The pair is the identity
 * of a credit, which is why one person can appear twice under two roles and
 * never twice under the same one.
 */
export interface SeriesCreatorCredit {
  creatorId: string;
  roleId: string;
  /**
   * The share of each episode's sales this credit is baked onto new episodes
   * with, in basis points. 0 on a read that returns no credit records — the
   * list — which nothing posts a credit list back from.
   */
  shareBps: number;
}

export interface SeriesItem {
  id: string;
  publicId: string;
  title: string;
  synopsis: string;
  readingPeriodHours: number;
  /** The rental period a new episode's field starts at; 0 when none is set. */
  rentalPeriodHours: number;
  /** Whole percent off a checkout of the rest of the series; 0 takes nothing off. */
  bundleDiscountPercent: number;
  publishedAt: string;
  labelId: string;
  labelName: string;
  /**
   * In role priority order, then the order the editor gave within a role —
   * the order the API reads them back in and the order a credit list is shown
   * in everywhere.
   */
  creatorCredits: SeriesCreatorCredit[];
  isPublished: boolean;
  status: SeriesStatusValue;
  /**
   * The weekdays a new episode is expected, as `EXTRACT(DOW)` numbers: 0 is
   * Sunday and 6 is Saturday. Empty is the series keeping no weekly schedule,
   * which is a statement rather than a gap.
   */
  scheduleWeekdays: number[];
  ageRating: SeriesAgeRatingValue;
  /** In the tenant's genre order, which is the order the picker offers. */
  genreIds: string[];
  tagNames: string[];
  eyeCatchImageVariants: {
    variantType: string;
    label: string;
    url: string;
    contentType: string;
    width: number;
    height: number;
    fileSizeBytes: bigint;
  }[];
  eyeCatchImageUpdatedAt: string;
  /** Which surfaces the series may be shown on, and every episode with it. */
  availability: SurfaceAvailabilityValue;
}

export type ListSeriesResult = CursorPageTokens &
  (
    | {
        ok: true;
        series: SeriesItem[];
      }
    | {
        ok: false;
        message: string;
        series: SeriesItem[];
      }
  );

export type ListSeriesOptions = CursorPageOptions & {
  ageRating?: SeriesAgeRatingValue;
  /** The primary key of the label to narrow the list to. */
  labelId?: string;
  /** Part of a title, or a whole series ID. */
  query?: string;
  status?: SeriesStatusValue;
};

export type CreateSeriesResult =
  | { ok: true; series: SeriesItem }
  | { ok: false; message: string };

export type UpdateSeriesResult =
  | { ok: true; series: SeriesItem }
  | {
      ok: false;
      message: string;
      /**
       * Another save moved the series on after the screen read the revision
       * the save stated, and nothing was written.
       */
      changed?: true;
    };

/**
 * `notFound: true` is the "there is nothing to show here" failure the edit
 * screen turns into `notFound()`. It carries no message: the screen is replaced
 * by `not-found.tsx`, and wording that distinguished a missing series from
 * another tenant's series would leak whether it exists.
 *
 * The flag exists because `getSeries()` runs inside a `"use cache"`
 * scope, where a thrown `notFound()` is not observable by the caller.
 * The interrupt has to be raised by the caller, outside the cache scope.
 */
export type GetSeriesResult =
  | {
      ok: true;
      series: SeriesItem;
      /**
       * The series' own comment mode, empty while it follows its tenant's. It
       * rides beside the series rather than in it because the API answers it
       * that way: `Series` is the message the storefront reads too, and there
       * the answer a page needs is the tenant and the series resolved
       * together.
       */
      commentMode: SeriesCommentMode;
      /**
       * The layout the series' episodes follow. It rides beside the series for
       * the reason the comment mode does: the API answers it beside `Series`.
       */
      readingLayout: ReadingLayout;
      /**
       * Where the series' episodes may be bought, empty while it follows its
       * tenant's default. It rides beside the series for the reason the
       * comment mode does.
       */
      purchaseAvailability: PurchaseAvailabilityOverride;
      /**
       * Every translation of the series, oldest first. `series.title` and
       * `series.synopsis` are those of the one in the tenant's default
       * language, else the oldest.
       */
      translations: SeriesTranslationItem[];
      /**
       * What a save states as the revision it was made from, so the API refuses
       * it once another save has moved the series on. `0n` from a server that
       * keeps none, which a save states as no revision at all.
       */
      revision: bigint;
    }
  | { notFound: true; ok: false }
  | {
      message: string;
      notFound?: false;
      ok: false;
    };

export type DeleteSeriesTranslationResult =
  | { ok: true }
  | { ok: false; message: string };

/**
 * The console screen that holds what keeps a series from being deleted, for a
 * refusal it can point to.
 */
export type SeriesDeletionReference =
  | "episodes"
  | "promotion_codes"
  | "subscription_plans"
  | "volumes";

export type DeleteSeriesResult =
  | { ok: true }
  | { ok: false; message: string; reference?: SeriesDeletionReference };

const invalidArgumentMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.creditLimit)) {
    return t("admin.series.form.creators_limit");
  }

  return mentionsImageRejection(cause)
    ? t("admin.series.image_invalid")
    : t("admin.series.input_invalid");
};

const mapErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale,
  /** What any other failed precondition means for this write. */
  preconditionMessage?: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: {
      // The credits would leave a credit paid other than before, which only a
      // tenant admin may: the shares changed after the form read them.
      forbidden: rpcErrorHasFieldViolation(cause, "creator_credits")
        ? t("admin.series.form.creators_share_refused")
        : undefined,
      "invalid-argument": rpcErrorHasFieldViolation(cause, "locale")
        ? t("admin.series.translations.locale_not_offered")
        : await invalidArgumentMessage(cause, locale),
      "not-found": t("admin.series.not_found"),
      precondition: mentionsStorageNotConfigured(cause)
        ? t("admin.errors.storage_not_configured")
        : preconditionMessage,
    },
  });
};

/** The generated `Series` fields {@link mapSeries} reads. */
type RawSeries = Pick<
  Series,
  | "ageRating"
  | "availability"
  | "bundleDiscountPercent"
  | "creators"
  | "eyeCatchImageUpdatedAt"
  | "eyeCatchImageVariants"
  | "genres"
  | "id"
  | "isPublished"
  | "label"
  | "publicId"
  | "publishedAt"
  | "readingPeriodHours"
  | "rentalPeriodHours"
  | "scheduleWeekdays"
  | "status"
  | "synopsis"
  | "tags"
  | "title"
>;

/**
 * The proto enum each stored value stands for. One table per field, read in
 * both directions, so the two halves of the conversion cannot drift apart.
 */
const SERIES_STATUS_ENUM: Record<SeriesStatusValue, SeriesStatus> = {
  completed: SeriesStatus.COMPLETED,
  hiatus: SeriesStatus.HIATUS,
  ongoing: SeriesStatus.ONGOING,
};

const SERIES_AGE_RATING_ENUM: Record<SeriesAgeRatingValue, SeriesAgeRating> = {
  all: SeriesAgeRating.ALL,
  r15: SeriesAgeRating.R15,
  r18: SeriesAgeRating.R18,
};

/**
 * Unspecified is the one place the enum's zero value names something: a series
 * that states no mode of its own and so follows its tenant's, stored as no
 * value at all.
 */
const SERIES_COMMENT_MODE_ENUM: Record<SeriesCommentMode, CommentMode> = {
  "": CommentMode.UNSPECIFIED,
  approval_required: CommentMode.APPROVAL_REQUIRED,
  disabled: CommentMode.DISABLED,
  immediate: CommentMode.IMMEDIATE,
};

/**
 * Unspecified is the column default rather than a missing value — the API
 * documents a save that names no status as storing the default — so it reads
 * back as that default instead of as nothing.
 */
const toSeriesStatusValue = (
  status: SeriesStatus | undefined
): SeriesStatusValue =>
  SERIES_STATUS_VALUES.find((value) => SERIES_STATUS_ENUM[value] === status) ??
  DEFAULT_SERIES_STATUS;

const toSeriesAgeRatingValue = (
  ageRating: SeriesAgeRating | undefined
): SeriesAgeRatingValue =>
  SERIES_AGE_RATING_VALUES.find(
    (value) => SERIES_AGE_RATING_ENUM[value] === ageRating
  ) ?? DEFAULT_SERIES_AGE_RATING;

/**
 * Unspecified names the series following its tenant, so it reads back as the
 * empty value rather than as nothing — and so does a response that carried no
 * field at all, which is the same statement.
 *
 * A value naming none of the four is reported instead, the way an unresolvable
 * `tenant_config.comment_mode` is: the form would otherwise open on "follow the
 * tenant" and the next save would write that over the mode the series holds.
 */
const toSeriesCommentMode = (
  commentMode: CommentMode | undefined
): SeriesCommentMode | undefined => {
  if (commentMode === undefined) {
    return "";
  }

  return SERIES_COMMENT_MODES.find(
    (value) => SERIES_COMMENT_MODE_ENUM[value] === commentMode
  );
};

/**
 * A series always states a layout, so unspecified — which only a response that
 * carried no field at all can hold — reads back as the column default.
 *
 * A direction naming neither value is reported instead, for the reason an
 * unknown comment mode is: the form would open on the default and the next
 * save would write it over the direction the series holds.
 */
const toSeriesReadingLayout = (
  response: Partial<
    Pick<GetSeriesResponse, "readingDirection" | "spreadStartIndex">
  >
): ReadingLayout | undefined => {
  const readingDirection = toReadingDirectionValue(response.readingDirection);

  if (readingDirection === undefined) {
    return;
  }

  return {
    readingDirection: readingDirection || DEFAULT_READING_DIRECTION,
    spreadStartIndex: response.spreadStartIndex ?? DEFAULT_SPREAD_START_INDEX,
  };
};

const WEEKDAY_COUNT = 7;

type SeriesCreatorCreditRecord = Pick<
  SeriesCreatorCreditMessage,
  "creatorId" | "roleId" | "shareBps"
>;

const creditKey = (creatorId: string, roleId: string): string =>
  `${creatorId}\u0000${roleId}`;

/**
 * `creditRecords` is where the shares come from: `Creator` carries none,
 * because the storefront reads it too, so the reads that edit a series return
 * the records beside it.
 */
const mapSeries = (
  series: RawSeries,
  creditRecords: readonly SeriesCreatorCreditRecord[] = []
): SeriesItem => {
  const shares = new Map(
    creditRecords.map((record) => [
      creditKey(record.creatorId.trim(), record.roleId.trim()),
      record.shareBps,
    ])
  );

  return {
    ageRating: toSeriesAgeRatingValue(series.ageRating),
    // Unspecified is the column default, which the console's reads never
    // answer; a value naming none of the three is reported by `getSeries`.
    availability:
      toSurfaceAvailabilityValue(series.availability) ||
      DEFAULT_SURFACE_AVAILABILITY,
    bundleDiscountPercent: series.bundleDiscountPercent ?? 0,
    creatorCredits: (series.creators ?? []).flatMap((creator) => {
      const creatorId = creator.id.trim();
      // A credit written before roles existed states none. It is kept, so the
      // person stays credited and the form is where a role is chosen for them.
      const roleId = creator.role?.id?.trim() ?? "";

      return creatorId.length > 0
        ? [
            {
              creatorId,
              roleId,
              shareBps: shares.get(creditKey(creatorId, roleId)) ?? 0,
            },
          ]
        : [];
    }),
    eyeCatchImageUpdatedAt: series.eyeCatchImageUpdatedAt ?? "",
    eyeCatchImageVariants: (series.eyeCatchImageVariants ?? []).flatMap(
      (variant) => {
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
      }
    ),
    genreIds: (series.genres ?? []).flatMap((genre) => {
      const id = genre.id?.trim() ?? "";

      return id.length > 0 ? [id] : [];
    }),
    id: series.id,
    isPublished: series.isPublished ?? false,
    labelId: series.label?.id?.trim() ?? "",
    labelName: series.label?.name?.trim() ?? "",
    publicId: series.publicId,
    publishedAt: series.publishedAt ?? "",
    readingPeriodHours: series.readingPeriodHours ?? 0,
    rentalPeriodHours: series.rentalPeriodHours ?? 0,
    scheduleWeekdays: (series.scheduleWeekdays ?? []).filter(
      (weekday) =>
        Number.isInteger(weekday) && weekday >= 0 && weekday < WEEKDAY_COUNT
    ),
    status: toSeriesStatusValue(series.status),
    synopsis: series.synopsis,
    tagNames: (series.tags ?? []).flatMap((tag) => {
      const name = tag.name?.trim() ?? "";

      return name.length > 0 ? [name] : [];
    }),
    title: series.title,
  };
};

const listSeriesForTenant = async (
  tenantId: string,
  locale: Locale,
  options: ListSeriesOptions
): Promise<CachedRead<ListSeriesResult>> => {
  "use cache";
  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(seriesPublicationListCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  try {
    const request: Parameters<typeof apiClient.series.listSeries>[0] = {
      ...cursorPageRequest(options),
      tenant: { tenantId },
    };

    if (options.ageRating) {
      request.ageRating = SERIES_AGE_RATING_ENUM[options.ageRating];
    }

    if (options.status) {
      request.status = SERIES_STATUS_ENUM[options.status];
    }

    if (options.labelId) {
      request.labelId = options.labelId;
    }

    if (options.query) {
      request.query = options.query;
    }

    const response = await apiClient.series.listSeries(
      request,
      withServiceHeaders()
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      series: (response.series ?? []).map((item) => mapSeries(item)),
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: await mapErrorToMessage(
        error,
        t("admin.series.list_failed"),
        locale
      ),
      ok: false,
      series: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the tenant's series, newest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` descending).
 * Sorting them here would only sort the rows that happen to share a page, which
 * reads as a broken order as soon as the list spans more than one page.
 */
export const listSeries = async (
  options: ListSeriesOptions = {}
): Promise<ListSeriesResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await listSeriesForTenant(tenantId, locale, options));
};

const listAllSeriesForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<ListSeriesResult>> => {
  "use cache";
  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(seriesPublicationListCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  try {
    const series: SeriesItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.series.listSeries(
          {
            limit,
            token,
            tenant: { tenantId },
          },
          withServiceHeaders()
        );

        return {
          items: response.series ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          series.push(mapSeries(item));
        }
      }
    );

    // Match listAllCreators / episode reorder: never hand the form a partial
    // option list that operators treat as complete.
    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        ...emptyCursorPageTokens,
        message: t("admin.series.list_failed"),
        ok: false,
        series: [],
      };
    }

    return {
      ...emptyCursorPageTokens,
      ok: true,
      series: series.toSorted((a, b) =>
        a.title.localeCompare(b.title, toIntlLocale(locale))
      ),
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: await mapErrorToMessage(
        error,
        t("admin.series.list_failed"),
        locale
      ),
      ok: false,
      series: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every series in the tenant for combobox pickers (access-ticket form).
 *
 * Walks `ListSeries` cursor pages so the client-side Combobox can search
 * beyond a single RPC page. The `/series` list keeps {@link listSeries}
 * (one page) so list paging stays independent of picker loading.
 *
 * Sorted by title for readable search results. An incomplete walk (budget
 * exhausted or a repeated token) fails with an empty list rather than a
 * partial option set that would hide series beyond the rows already read.
 */
export const listAllSeries = async (): Promise<ListSeriesResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await listAllSeriesForTenant(tenantId, locale));
};

const readSeriesForTenant = async (
  input: {
    tenantId: string;
    publicId: string;
  },
  locale: Locale
): Promise<CachedRead<GetSeriesResult>> => {
  "use cache";
  cacheTag(seriesCacheTag(input.tenantId, input.publicId));
  cacheTag(seriesListCacheTag(input.tenantId));
  cacheTag(seriesPublicationCacheTag(input.tenantId, input.publicId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.series.getSeries(
      {
        publicId: input.publicId,
        tenant: { tenantId: input.tenantId },
      },
      withServiceHeaders()
    );

    if (!response.series?.publicId?.trim()) {
      dropFailedCacheEntry();

      return {
        message: t("admin.series.list_failed"),
        ok: false,
      };
    }

    const commentMode = toSeriesCommentMode(response.commentMode);
    const readingLayout = toSeriesReadingLayout(response);

    const purchaseAvailability = toSurfaceAvailabilityValue(
      response.purchaseAvailability
    );

    // An unknown availability would open the form on both surfaces, or on
    // following the tenant, and the next save would write that over the value
    // the series holds.
    if (
      commentMode === undefined ||
      readingLayout === undefined ||
      purchaseAvailability === undefined ||
      toSurfaceAvailabilityValue(response.series.availability) === undefined
    ) {
      dropFailedCacheEntry();

      return {
        message: t("admin.series.list_failed"),
        ok: false,
      };
    }

    return {
      commentMode,
      purchaseAvailability,
      readingLayout,
      ok: true,
      revision: response.revision,
      series: mapSeries(response.series, response.creatorCredits),
      translations: toSeriesTranslations(response.translations),
    };
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { notFound: true, ok: false };
    }

    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.series.list_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * {@link getSeries} for the tenant and locale it is given.
 *
 * Exported for a Server Action, which cannot read the `[tenant_id]` segment
 * and is given the tenant by the client: it calls `verifyAdminSession` with
 * that tenant first, because the service credential this reads with answers
 * for any tenant.
 */
export const getSeriesForTenant = async (
  input: {
    tenantId: string;
    publicId: string;
  },
  locale: Locale
): Promise<GetSeriesResult> =>
  settleCachedRead(await readSeriesForTenant(input, locale));

export const getSeries = async (input: {
  publicId: string;
}): Promise<GetSeriesResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return getSeriesForTenant({ ...input, tenantId }, locale);
};

/**
 * The listing fields of a series. A new series states every one; an update
 * writes the ones it carries and keeps the rest as stored.
 */
type SeriesListingInput = {
  synopsis: string;
  readingPeriodHours: number;
  /** 0 sets none. */
  rentalPeriodHours: number;
  /** Whole percent from 0 to 99; 0 takes nothing off. */
  bundleDiscountPercent: number;
  status: SeriesStatusValue;
  scheduleWeekdays: number[];
  ageRating: SeriesAgeRatingValue;
  /** The empty value follows the tenant's mode. */
  commentMode: SeriesCommentMode;
} & ReadingLayout;

/**
 * Genres and tags, which every save carries: `UpdateSeries` replaces each list
 * whole, so a save without them would clear them.
 */
interface SeriesTaxonomyInput {
  genreIds: string[];
  tagNames: string[];
}

export const createSeries = async (
  input: {
    tenantId: string;
    title: string;
    labelId: string;
    creatorCredits: SeriesCreatorCredit[];
    isPublished: boolean;
    publishedAt?: string;
    eyeCatchImageContentType?: string;
    eyeCatchImageData?: Uint8Array;
    availability: SurfaceAvailabilityValue;
    /** The empty value follows the tenant's default. */
    purchaseAvailability: PurchaseAvailabilityOverride;
    /** The language `title` and `synopsis` are in. Absent writes the tenant's default. */
    translationLocale?: Locale;
  } & SeriesListingInput &
    SeriesTaxonomyInput,
  locale: Locale
): Promise<CreateSeriesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.series.createSeries(
      {
        ageRating: SERIES_AGE_RATING_ENUM[input.ageRating],
        availability: SURFACE_AVAILABILITY_ENUM[input.availability],
        bundleDiscountPercent: input.bundleDiscountPercent,
        commentMode: SERIES_COMMENT_MODE_ENUM[input.commentMode],
        creatorCredits: input.creatorCredits,
        eyeCatchImageContentType: input.eyeCatchImageContentType,
        eyeCatchImageData: input.eyeCatchImageData,
        genreIds: input.genreIds,
        isPublished: input.isPublished,
        labelId: input.labelId,
        locale: input.translationLocale,
        publishedAt: input.publishedAt,
        purchaseAvailability: toSurfaceAvailabilityOverrideEnum(
          input.purchaseAvailability
        ),
        readingDirection: READING_DIRECTION_ENUM[input.readingDirection],
        readingPeriodHours: input.readingPeriodHours,
        rentalPeriodHours: input.rentalPeriodHours,
        scheduleWeekdays: input.scheduleWeekdays,
        spreadStartIndex: input.spreadStartIndex,
        status: SERIES_STATUS_ENUM[input.status],
        synopsis: input.synopsis,
        tagNames: input.tagNames,
        tenant: { tenantId: input.tenantId },
        title: input.title,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.series?.publicId?.trim()) {
      return {
        message: t("admin.series.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      series: {
        ...mapSeries(response.series, response.creatorCredits),
        isPublished: input.isPublished,
      },
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.series.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const updateSeries = async (
  input: {
    tenantId: string;
    id: string;
    title: string;
    labelId: string;
    creatorCredits: SeriesCreatorCredit[];
    isPublished: boolean;
    publishedAt?: string;
    clearEyeCatchImage?: boolean;
    eyeCatchImageContentType?: string;
    eyeCatchImageData?: Uint8Array;
    /**
     * Absent keeps the value stored, which is what the cover image tab
     * relies on: it saves the series without offering this choice.
     */
    availability?: SurfaceAvailabilityValue;
    /**
     * The empty value returns the series to following the tenant's default;
     * absent keeps the value stored, for the reason `availability` gives.
     */
    purchaseAvailability?: PurchaseAvailabilityOverride;
    /**
     * The language the title and synopsis are written in, which gains a
     * translation if the series has none in it. Absent writes the tenant's
     * default language.
     */
    translationLocale?: Locale;
    /**
     * The revision the screen read the series at, which the API refuses the
     * save under once another save has moved the series past it. Absent or
     * `0n` states none, and the save is written over whatever is stored.
     */
    expectedRevision?: bigint;
  } & Partial<SeriesListingInput> &
    SeriesTaxonomyInput,
  locale: Locale
): Promise<UpdateSeriesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.series.updateSeries(
      {
        ageRating:
          input.ageRating === undefined
            ? undefined
            : SERIES_AGE_RATING_ENUM[input.ageRating],
        availability:
          input.availability === undefined
            ? undefined
            : SURFACE_AVAILABILITY_ENUM[input.availability],
        bundleDiscountPercent: input.bundleDiscountPercent,
        clearEyeCatchImage: input.clearEyeCatchImage,
        commentMode:
          input.commentMode === undefined
            ? undefined
            : SERIES_COMMENT_MODE_ENUM[input.commentMode],
        creatorCredits: input.creatorCredits,
        eyeCatchImageContentType: input.eyeCatchImageContentType,
        eyeCatchImageData: input.eyeCatchImageData,
        expectedRevision: input.expectedRevision,
        genreIds: input.genreIds,
        isPublished: input.isPublished,
        labelId: input.labelId,
        locale: input.translationLocale,
        publishedAt: input.publishedAt,
        purchaseAvailability:
          input.purchaseAvailability === undefined
            ? undefined
            : toSurfaceAvailabilityOverrideEnum(input.purchaseAvailability),
        readingDirection:
          input.readingDirection === undefined
            ? undefined
            : READING_DIRECTION_ENUM[input.readingDirection],
        readingPeriodHours: input.readingPeriodHours,
        rentalPeriodHours: input.rentalPeriodHours,
        seriesId: input.id,
        spreadStartIndex: input.spreadStartIndex,
        status:
          input.status === undefined
            ? undefined
            : SERIES_STATUS_ENUM[input.status],
        synopsis: input.synopsis,
        tagNames: input.tagNames,
        tenant: { tenantId: input.tenantId },
        title: input.title,
        weeklySchedule:
          input.scheduleWeekdays === undefined
            ? undefined
            : { weekdays: input.scheduleWeekdays },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.series?.publicId?.trim()) {
      return {
        message: t("admin.series.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      series: {
        ...mapSeries(response.series, response.creatorCredits),
        isPublished: input.isPublished,
      },
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.seriesChanged)) {
      return { changed: true, message: t("admin.series.changed"), ok: false };
    }

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.series.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * The eye-catch save of a server of the release before, which has no eye-catch
 * RPCs of a series' own. `UpdateSeries` writes the fields its mask names, and
 * a mask has to name one, so it names the label and is sent the label read
 * just now: only a label change saved between the read and the write is lost.
 */
const saveSeriesEyeCatchImageThroughUpdate = async (
  input: {
    tenantId: string;
    id: string;
    publicId: string;
    image: EyeCatchImageChange;
  },
  sessionId: string,
  locale: Locale
): Promise<UpdateSeriesResult> => {
  const t = await getMessagesFor(locale);
  const tenant = { tenantId: input.tenantId };

  try {
    const current = await apiClient.series.getSeries(
      { publicId: input.publicId, tenant },
      withSessionHeaders(sessionId)
    );

    if (!current.series?.id?.trim()) {
      return { message: t("admin.series.save_failed"), ok: false };
    }

    const response = await apiClient.series.updateSeries(
      {
        tenant,
        clearEyeCatchImage: input.image === null,
        eyeCatchImageContentType: input.image?.contentType,
        eyeCatchImageData: input.image?.data,
        labelId: current.series.label?.id ?? "",
        seriesId: input.id,
        updateMask: { paths: ["label_id"] },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.series?.publicId?.trim()) {
      return { message: t("admin.series.save_failed"), ok: false };
    }

    return {
      ok: true,
      series: mapSeries(response.series, response.creatorCredits),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.series.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Gives the series an eye-catch, all four ratios cut from the one image, or
 * takes its eye-catch away, and changes nothing else about it.
 */
export const saveSeriesEyeCatchImage = async (
  input: {
    tenantId: string;
    id: string;
    /** Read by a server of the release before, which is sent the label. */
    publicId: string;
    image: EyeCatchImageChange;
  },
  locale: Locale
): Promise<UpdateSeriesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  const tenant = { tenantId: input.tenantId };

  try {
    const response = input.image
      ? await apiClient.series.uploadSeriesEyeCatchImage(
          {
            imageContentType: input.image.contentType,
            imageData: input.image.data,
            seriesId: input.id,
            tenant,
          },
          withSessionHeaders(sessionId)
        )
      : await apiClient.series.deleteSeriesEyeCatchImage(
          { seriesId: input.id, tenant },
          withSessionHeaders(sessionId)
        );

    if (!response.series?.publicId?.trim()) {
      return {
        message: t("admin.series.save_failed"),
        ok: false,
      };
    }

    return { ok: true, series: mapSeries(response.series) };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);

    // The previous release's server has no such RPC, and an install may run
    // it beside this console while it upgrades.
    if (rpcErrorCode(error) === Code.Unimplemented) {
      return saveSeriesEyeCatchImageThroughUpdate(input, sessionId, locale);
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.series.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Deletes the series' translation in one language. The API keeps a series'
 * last translation, and refuses to delete it.
 */
export const deleteSeriesTranslation = async (
  input: {
    tenantId: string;
    id: string;
    translationLocale: Locale;
  },
  locale: Locale
): Promise<DeleteSeriesTranslationResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    await apiClient.series.deleteSeriesTranslation(
      {
        locale: input.translationLocale,
        seriesId: input.id,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.translations.delete_failed"),
        {
          locale,
          overrides: {
            "not-found": t("admin.series.translations.not_found"),
            precondition: t("admin.series.translations.last_translation"),
          },
        }
      ),
      ok: false,
    };
  }
};

/**
 * What `DeleteSeries` refuses a series for, in the order the API checks them,
 * with the sentence each is worded in and the screen that holds it.
 */
const SERIES_DELETION_REFUSALS: readonly {
  message: AdminMessageKey;
  reason: RpcErrorReason;
  reference: SeriesDeletionReference;
}[] = [
  {
    message: "admin.series.delete.refused.has_episodes",
    reason: RPC_ERROR_REASON.seriesHasEpisodes,
    reference: "episodes",
  },
  {
    message: "admin.series.delete.refused.has_volumes",
    reason: RPC_ERROR_REASON.seriesHasVolumes,
    reference: "volumes",
  },
  {
    message: "admin.series.delete.refused.in_subscription_plan",
    reason: RPC_ERROR_REASON.seriesInSubscriptionPlan,
    reference: "subscription_plans",
  },
  {
    message: "admin.series.delete.refused.in_promotion_code",
    reason: RPC_ERROR_REASON.seriesInPromotionCode,
    reference: "promotion_codes",
  },
];

/**
 * Deletes a series that holds nothing and that nothing refers to. A refusal
 * names what refers to it from the ErrorInfo reason rather than the server's
 * English message, and one with no reason this console knows is still worded
 * as a refusal rather than a failure.
 */
export const deleteSeries = async (
  input: { tenantId: string; id: string },
  locale: Locale
): Promise<DeleteSeriesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.series.deleteSeries(
      { seriesId: input.id, tenant: { tenantId: input.tenantId } },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const refusal = SERIES_DELETION_REFUSALS.find(({ reason }) =>
      rpcErrorHasReason(error, reason)
    );

    if (refusal) {
      return {
        message: t(refusal.message),
        ok: false,
        reference: refusal.reference,
      };
    }

    return {
      message: rpcErrorMessage(error, t("admin.series.delete.failed"), {
        locale,
        overrides: {
          "not-found": t("admin.series.delete.not_found"),
          precondition: t("admin.series.delete.refused.referenced"),
        },
      }),
      ok: false,
    };
  }
};

export type SeriesEyeCatchAspectResult =
  | { ok: true; series: SeriesItem }
  /**
   * The API refused the image itself. It carries no message: the minimum to
   * name is the one of the ratio that was refused, and only the slot that
   * submitted knows which ratio that is and what size it asks for.
   */
  | { ok: false; imageRejected: true }
  | { ok: false; message: string };

/**
 * Replaces the image of one aspect ratio of the series eye-catch. The other
 * ratios keep the images they already hold, so the eye-catch has to exist
 * before one ratio can be swapped on its own.
 */
export const uploadSeriesEyeCatchAspectImage = async (
  input: {
    tenantId: string;
    id: string;
    variantType: string;
    imageContentType?: string;
    imageData: Uint8Array;
    /** Where in the upload the cut is taken; omitted, the API centres it. */
    crop?: CropRect;
  },
  locale: Locale
): Promise<SeriesEyeCatchAspectResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.series.uploadSeriesEyeCatchAspectImage(
      {
        crop: input.crop,
        imageContentType: input.imageContentType,
        imageData: input.imageData,
        seriesId: input.id,
        tenant: { tenantId: input.tenantId },
        variantType: input.variantType,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.series?.publicId?.trim()) {
      return {
        message: t("admin.series.save_failed"),
        ok: false,
      };
    }

    return { ok: true, series: mapSeries(response.series) };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (mentionsAspectImageRejection(error)) {
      return { imageRejected: true, ok: false };
    }

    return {
      // A series with no eye-catch yet has no ratio to replace.
      message: await mapErrorToMessage(
        error,
        t("admin.series.save_failed"),
        locale,
        t("admin.eye_catch.aspect.eye_catch_required")
      ),
      ok: false,
    };
  }
};
