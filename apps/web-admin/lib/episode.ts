import { EpisodeCreditUnchangedReason } from "@publira/api-client/admin/series";
import type {
  GetEpisodeResponse,
  UpdateEpisodeLayoutResponse,
} from "@publira/api-client/admin/series";
import { CreatorCreditSource } from "@publira/api-client/admin/types";
import type {
  Creator,
  Episode,
  EpisodeImage,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isMissingResourceRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_METADATA,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
  rpcErrorReasonMetadata,
} from "@publira/api-client/errors";
import type { RpcErrorReason } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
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
import { toEpisodeTranslations } from "./catalog-translation";
import type { EpisodeTranslationItem } from "./catalog-translation";
import type { CropRect } from "./crop-rect";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import type { EpisodeReviewStateValue } from "./episode-review-state";
import { toEpisodeReviewStateValue } from "./episode-review-state-enum";
import { imageContentType } from "./image-format";
import {
  mentionsAnimatedImage,
  mentionsAspectImageRejection,
  mentionsImageFormatRejection,
  mentionsStorageNotConfigured,
} from "./image-rejection";
import { toImageVariants } from "./image-variant";
import type { ImageVariantItem } from "./image-variant";
import { getMessagesFor } from "./messages";
import type { PurchaseAvailabilityOverride } from "./purchase-availability";
import {
  READING_DIRECTION_ENUM,
  toReadingDirectionValue,
} from "./reading-direction-enum";
import type { EpisodeReadingLayoutOverrides } from "./reading-layout";
import { getAccessToken } from "./session";
import type { EpisodeAvailabilityOverride } from "./surface-availability";
import {
  SURFACE_AVAILABILITY_ENUM,
  toSurfaceAvailabilityOverrideEnum,
  toSurfaceAvailabilityValue,
} from "./surface-availability-enum";
import { tenantEpisodeImageSettingsCacheTag } from "./tenant-episode-image-settings";

export interface EpisodeItem {
  id: string;
  publicId: string;
  title: string;
  orderIndex: number;
  price: number;
  readingPeriodHours: number;
  /**
   * What renting the episode costs and how many hours a rental opens it for,
   * both 0 on an episode that is not rented.
   */
  rentalPrice: number;
  rentalPeriodHours: number;
  /**
   * How many of the body's opening pages anyone may read before buying the
   * episode. It opens nothing on a free episode, whose whole body is open.
   */
  previewPageCount: number;
  status: string;
  scheduledAt: string;
  publishedAt: string;
  /**
   * Where its latest round of review left it, empty for an episode never
   * submitted. It says nothing on its own about whether the episode waits:
   * see `pendingEpisodeReviewState`.
   */
  reviewState: "" | EpisodeReviewStateValue;
  /**
   * Which surfaces the episode states of its own, empty where it follows its
   * series. It is the override rather than where the episode ends up, because
   * the series bounds it: see `episodeShownOn`.
   */
  availability: EpisodeAvailabilityOverride;
  /**
   * The episode's own eye-catch, empty when it has none and its series' stands
   * in for it.
   */
  eyeCatchImageVariants: ImageVariantItem[];
  eyeCatchImageUpdatedAt: string;
}

export interface EpisodeImageItem {
  id: string;
  imageUrl: string;
  contentType: string;
  fileSizeBytes: bigint;
  displayOrder: number;
  width: number;
  height: number;
}

export type CreateEpisodeResult =
  | { ok: true; episode: EpisodeItem }
  | { ok: false; message: string };

export type ListEpisodesResult = CursorPageTokens &
  (
    | { ok: true; episodes: EpisodeItem[] }
    | { ok: false; message: string; episodes: EpisodeItem[] }
  );

/**
 * `notFound: true` is the "there is nothing to show here" failure the edit
 * screen turns into `notFound()`. It carries no message: the screen is replaced
 * by `not-found.tsx`, and wording that distinguished a missing episode from
 * another tenant's episode would leak whether it exists.
 */
export type GetEpisodeResult =
  | {
      ok: true;
      episode: EpisodeItem;
      /**
       * What the episode states of its own, apart from the layout it resolves
       * to: the form offers following the series as a choice, so it needs to
       * know which values are the series' rather than what they add up to.
       */
      layout: EpisodeReadingLayoutOverrides;
      /**
       * Where the episode states it may be bought, empty while it follows its
       * series. The form offers following the series as a choice, so it needs
       * this apart from the resolved value.
       */
      purchaseAvailability: PurchaseAvailabilityOverride;
      /**
       * Every translation of the episode, oldest first. `episode.title` is
       * that of the one in the tenant's default language, else the oldest.
       */
      translations: EpisodeTranslationItem[];
    }
  | { notFound: true; ok: false }
  | { message: string; notFound?: false; ok: false };

export type UpdateEpisodePublishScheduleResult =
  | { ok: true; episode: EpisodeItem }
  | { ok: false; message: string };

export type UpdateEpisodeAvailabilityResult =
  | { ok: true; availability: EpisodeAvailabilityOverride }
  | { ok: false; message: string };

export type UpdateEpisodePurchaseAvailabilityResult =
  | { ok: true; purchaseAvailability: PurchaseAvailabilityOverride }
  | { ok: false; message: string };

export type UpdateEpisodeLayoutResult =
  | { ok: true; layout: EpisodeReadingLayoutOverrides }
  | { ok: false; message: string };

export type UploadEpisodePagesResult =
  | { ok: true; uploadedCount: number }
  | {
      ok: false;
      message: string;
      /**
       * Set when the call to the API failed without its answer, so the pages
       * may have been added all the same.
       */
      outcomeUnknown?: true;
    };

export type ListEpisodeImagesResult =
  | { ok: true; images: EpisodeImageItem[] }
  | {
      ok: false;
      message: string;
      images: EpisodeImageItem[];
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

export type ReorderEpisodesResult =
  | { ok: true; episodes: EpisodeItem[] }
  | {
      ok: false;
      message: string;
      /**
       * Whether the episodes changed after the screen read them, which is when the
       * screen has to be drawn again to show what the order is now.
       */
      conflict: boolean;
    };

export type ReorderEpisodeImagesResult =
  | { ok: true; images: EpisodeImageItem[] }
  | {
      ok: false;
      message: string;
      /**
       * Whether the pages changed after the screen read them, which is when the
       * screen has to be drawn again to show what the order is now.
       */
      conflict: boolean;
    };

export type DeleteEpisodeImageResult =
  | { ok: true; images: EpisodeImageItem[] }
  | { ok: false; message: string };

export type ReplaceEpisodeImageResult =
  | { ok: true; images: EpisodeImageItem[] }
  | { ok: false; message: string };

/**
 * The console list that holds what keeps an episode from being deleted, for a
 * refusal whose reference lives in one.
 */
export type EpisodeDeletionReference = "access_tickets" | "purchases";

export type DeleteEpisodeResult =
  | { ok: true }
  | { ok: false; message: string; reference?: EpisodeDeletionReference };

export type UpdateEpisodeTitleResult =
  | { ok: true; episode: EpisodeItem }
  | { ok: false; message: string };

export type DeleteEpisodeTranslationResult =
  | { ok: true }
  | { ok: false; message: string };

export type UpdateEpisodePricingResult =
  | { ok: true; episode: EpisodeItem }
  | { ok: false; message: string };

export type EpisodeEyeCatchResult =
  | { ok: true; episode: EpisodeItem }
  | { ok: false; message: string };

export type EpisodeEyeCatchAspectResult =
  | { ok: true; episode: EpisodeItem }
  /**
   * The API refused the image itself. It carries no message: the minimum to
   * name is the one of the ratio that was refused, and only the slot that
   * submitted knows which ratio that is and what size it asks for.
   */
  | { ok: false; imageRejected: true }
  | { ok: false; message: string };

export interface EpisodeCreditPair {
  creatorId: string;
  roleId: string;
}

export type BulkEpisodeCreditOperation =
  | { type: "add"; credit: EpisodeCreditPair }
  | { type: "replace"; from: EpisodeCreditPair; to: EpisodeCreditPair }
  | { type: "remove"; credit: EpisodeCreditPair }
  | { type: "set_share"; credit: EpisodeCreditPair; shareBps: number };

export type EpisodeCreditUnchangedReasonValue =
  | "already_credited"
  | "not_credited"
  | "credited_on_the_episode"
  | "unspecified";

export interface UnchangedEpisodeCreditItem {
  episodeId: string;
  reason: EpisodeCreditUnchangedReasonValue;
}

export type BulkEditEpisodeCreditsResult =
  | {
      ok: true;
      changedEpisodeIds: string[];
      unchangedEpisodes: UnchangedEpisodeCreditItem[];
    }
  | { ok: false; message: string };

export interface EpisodeCreatorCreditItem {
  creatorId: string;
  roleId: string;
  /** The share of this episode's sales the credit is paid, in basis points. */
  shareBps: number;
  source: CreatorCreditSource;
}

export type ListEpisodeCreditsResult =
  | { ok: true; credits: EpisodeCreatorCreditItem[] }
  | { ok: false; message: string };

export type ReplaceEpisodeCreditsResult =
  | { ok: true }
  | { ok: false; message: string };

/**
 * Page size for the order-index scan a reorder needs. The RPC caps `limit` at
 * 100, so this is the fewest round trips a series can be read in.
 */
const reorderScanPageSize = 100;

const invalidArgumentMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.creditLimit)) {
    return t("admin.series.form.errors.creators_limit");
  }

  return rpcErrorHasFieldViolation(cause, "locale")
    ? t("admin.series.episodes.translations.errors.locale_not_offered")
    : undefined;
};

/**
 * The wording one RPC chooses for itself. The API answers `not_found` without
 * naming the record, so `notFound` names the one the RPC addresses: the episode
 * for a read or write of one episode, the series for a list or a creation.
 */
interface EpisodeErrorMessages {
  fallback: string;
  notFound: string;
}

const mapErrorToMessage = async (
  cause: unknown,
  messages: EpisodeErrorMessages,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, messages.fallback, {
    locale,
    overrides: {
      // The credits would leave a credit paid other than before, which only a
      // tenant admin may: the shares changed after the form read them.
      forbidden: rpcErrorHasFieldViolation(cause, "creator_credits")
        ? t("admin.series.form.errors.creators_share_refused")
        : undefined,
      "invalid-argument": await invalidArgumentMessage(cause, locale),
      "not-found": messages.notFound,
    },
  });
};

/**
 * The failure of a write that carries a price: the one {@link mapErrorToMessage}
 * words, except a refusal of the currency the price was entered in, which the
 * API gives when the tenant's currency changed after the form read it.
 */
const mapPriceErrorToMessage = async (
  cause: unknown,
  messages: EpisodeErrorMessages,
  locale: Locale
): Promise<string> => {
  if (rpcErrorHasFieldViolation(cause, "currency")) {
    const t = await getMessagesFor(locale);

    return t("admin.price.errors.currency_changed");
  }

  return mapErrorToMessage(cause, messages, locale);
};

const mapReorderErrorToMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, t("admin.series.episodes.reorder_failed"), {
    locale,
    overrides: {
      "not-found": t("admin.series.episodes.errors.series_not_found"),
      precondition: t("admin.series.episodes.errors.reorder_conflict"),
    },
  });
};

/** The generated `Episode` fields {@link mapEpisode} reads. */
type RawEpisode = Pick<
  Episode,
  | "availability"
  | "eyeCatchImageUpdatedAt"
  | "eyeCatchImageVariants"
  | "id"
  | "orderIndex"
  | "previewPageCount"
  | "price"
  | "publicId"
  | "publishedAt"
  | "readingPeriodHours"
  | "rentalPeriodHours"
  | "rentalPrice"
  | "review"
  | "scheduledAt"
  | "status"
  | "title"
>;

/**
 * The tag `getEpisode()`, `listEpisodeCredits()`, and `listEpisodeImages()`
 * cache one episode under.
 * Every Action that changes what the edit screen shows of that episode clears
 * it, which carries the change back to the screen that submitted.
 */
export const episodeCacheTag = (tenantId: string, episodeId: string): string =>
  tenantCacheTag(tenantId, "episodes", episodeId);

/**
 * The tag every shared episode read is filed under — the lists, one episode,
 * and its credits. Every Action that writes an episode clears it, so the
 * change reaches every operator's next read of any of them.
 */
export const episodesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "episodes");

/**
 * The tag `publira server` drops in every app when an episode changes without
 * this app — a scheduled episode going live, a free window opening or closing,
 * an API key writing the episode or its credits. The storefront's series pages
 * carry it for the same reason, so the console's episode reads carry it too
 * rather than showing an episode as scheduled after it went live, or opening a
 * form on credits an API key has since replaced.
 */
export const episodePublicationCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "series", "detail");

const mapEpisode = (episode: RawEpisode): EpisodeItem => ({
  // A value naming none of the three is reported by the reads that open a
  // form on it; a list only loses the mark on that row.
  availability: toSurfaceAvailabilityValue(episode.availability) ?? "",
  eyeCatchImageUpdatedAt: episode.eyeCatchImageUpdatedAt ?? "",
  eyeCatchImageVariants: toImageVariants(episode.eyeCatchImageVariants),
  id: episode.id,
  orderIndex: episode.orderIndex,
  previewPageCount: episode.previewPageCount ?? 0,
  price: episode.price,
  publicId: episode.publicId,
  publishedAt: episode.publishedAt,
  readingPeriodHours: episode.readingPeriodHours ?? 0,
  rentalPeriodHours: episode.rentalPeriodHours ?? 0,
  rentalPrice: episode.rentalPrice ?? 0,
  reviewState: toEpisodeReviewStateValue(episode.review?.state),
  scheduledAt: episode.scheduledAt,
  status: episode.status,
  title: episode.title,
});

/**
 * A direction naming neither value is reported rather than read as following
 * the series: the form would open on that choice, and the next save would
 * write it over the direction the episode holds.
 */
const toEpisodeLayoutOverrides = (
  response: Pick<
    GetEpisodeResponse | UpdateEpisodeLayoutResponse,
    "readingDirection" | "spreadStartIndex"
  >
): EpisodeReadingLayoutOverrides | undefined => {
  const readingDirection = toReadingDirectionValue(response.readingDirection);

  if (readingDirection === undefined) {
    return;
  }

  return {
    readingDirection,
    spreadStartIndex: response.spreadStartIndex,
  };
};

/** The generated `EpisodeImage` fields {@link mapEpisodeImage} reads. */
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

const mapEpisodeImage = (image: RawEpisodeImage): EpisodeImageItem => ({
  contentType: image.contentType,
  displayOrder: image.displayOrder,
  fileSizeBytes: image.fileSizeBytes,
  height: image.height,
  id: image.id,
  imageUrl: image.imageUrl,
  width: image.width,
});

type EpisodeCreditShareRecord = Pick<
  EpisodeCreatorCreditItem,
  "creatorId" | "roleId" | "shareBps"
>;

/**
 * The records name each credit by the IDs the form picks from, and a `Creator`
 * by public IDs only, so it lends nothing but `source`. The server fills both
 * lists from the same rows in the same order, which is what pairs them.
 */
const mapEpisodeCredits = (
  creators: readonly Pick<Creator, "source">[],
  records: readonly EpisodeCreditShareRecord[]
): EpisodeCreatorCreditItem[] =>
  records.map((record, index) => ({
    creatorId: record.creatorId,
    roleId: record.roleId,
    shareBps: record.shareBps,
    source: creators[index]?.source ?? CreatorCreditSource.UNSPECIFIED,
  }));

const listEpisodeCreditsForTenant = async (
  input: { tenantId: string; episodeId: string },
  locale: Locale
): Promise<CachedRead<ListEpisodeCreditsResult>> => {
  "use cache";
  cacheTag(episodesCacheTag(input.tenantId));
  cacheTag(episodeCacheTag(input.tenantId, input.episodeId));
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.series.listEpisodeCredits(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withServiceHeaders()
    );

    return {
      credits: mapEpisodeCredits(
        response.creators ?? [],
        response.creatorCredits ?? []
      ),
      ok: true,
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.credits_list_failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The credits one episode carries, read with the service credential: the same
 * for every operator of the tenant, so one entry serves all of them.
 */
export const listEpisodeCredits = async (input: {
  episodeId: string;
}): Promise<ListEpisodeCreditsResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(
    await listEpisodeCreditsForTenant({ ...input, tenantId }, locale)
  );
};

export const replaceEpisodeCredits = async (
  input: {
    tenantId: string;
    episodeId: string;
    creatorCredits: EpisodeCreditShareRecord[];
  },
  locale: Locale
): Promise<ReplaceEpisodeCreditsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.series.replaceEpisodeCredits(
      {
        creatorCredits: input.creatorCredits,
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.credits_save_failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Every archive rejection is `invalid_argument`, so the code alone cannot say
 * whether the ePub is unreadable, its spine is inconsistent, or an entry path
 * escapes the archive — and an uploader needs to know which. The server sends
 * those cases as stable `google.rpc.ErrorInfo` reasons.
 */
const archiveRejectionMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.archiveInvalidEPUB)) {
    return t("admin.series.episodes.errors.epub_invalid");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.archiveInvalidEPUBSpine)) {
    return t("admin.series.episodes.errors.epub_spine_invalid");
  }

  return rpcErrorHasReason(cause, RPC_ERROR_REASON.archiveInvalidPath)
    ? t("admin.series.episodes.errors.archive_path_invalid")
    : undefined;
};

const uploadPreconditionMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.episodePageLimit)) {
    return t("admin.series.episodes.errors.page_limit");
  }

  return mentionsStorageNotConfigured(cause)
    ? t("admin.errors.storage_not_configured")
    : undefined;
};

/** The name of the file an upload was refused for, or its path in the archive. */
const refusedPageFilename = (cause: unknown, reason: RpcErrorReason) =>
  rpcErrorReasonMetadata(cause, reason, RPC_ERROR_METADATA.filename);

const mapEpisodeUploadErrorMessage = async (
  cause: unknown,
  pageCount: number,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  // Every page's own content type is a field of its own.
  const formatRefused = Array.from({ length: pageCount }).some((_, index) =>
    rpcErrorHasFieldViolation(cause, `images[${index}].content_type`)
  );

  let invalidArgument =
    (await archiveRejectionMessage(cause, locale)) ??
    t("errors.rpc.invalid_argument");

  if (formatRefused) {
    invalidArgument = t("admin.series.episodes.errors.page_format_refused");
  } else if (rpcErrorHasReason(cause, RPC_ERROR_REASON.imageAnimated)) {
    const filename = refusedPageFilename(cause, RPC_ERROR_REASON.imageAnimated);

    invalidArgument = filename
      ? t("admin.series.episodes.errors.page_animated", { filename })
      : t("admin.errors.image_animated");
  } else {
    const filename = refusedPageFilename(cause, RPC_ERROR_REASON.imageRefused);

    if (filename) {
      invalidArgument = t("admin.series.episodes.errors.page_refused", {
        filename,
      });
    }
  }

  return rpcErrorMessage(cause, t("admin.series.episodes.upload_failed"), {
    locale,
    overrides: {
      "invalid-argument": invalidArgument,
      "not-found": t("admin.series.episodes.errors.episode_not_found"),
      precondition: await uploadPreconditionMessage(cause, locale),
    },
  });
};

const uploadArchive = async (input: {
  archive: File;
  episodeId: string;
  seriesId?: string;
  tenantId: string;
  sessionId: string;
}) => {
  const request: Parameters<typeof apiClient.series.uploadEpisodeImages>[0] = {
    archiveContentType: input.archive.type || "application/octet-stream",
    archiveData: new Uint8Array(await input.archive.arrayBuffer()),
    archiveFilename: input.archive.name,
    episodeId: input.episodeId,
    seriesId: input.seriesId ?? "",
    tenant: { tenantId: input.tenantId },
  };

  return apiClient.series.uploadEpisodeImages(
    request,
    withSessionHeaders(input.sessionId)
  );
};

const uploadPages = async (input: {
  pages: File[];
  episodeId: string;
  tenantId: string;
  sessionId: string;
}) =>
  apiClient.series.uploadEpisodeImages(
    {
      episodeId: input.episodeId,
      images: await Promise.all(
        input.pages.map(async (page, index) => ({
          contentType: imageContentType(page),
          data: new Uint8Array(await page.arrayBuffer()),
          displayOrder: index,
          filename: page.name,
        }))
      ),
      tenant: { tenantId: input.tenantId },
    },
    withSessionHeaders(input.sessionId)
  );

export const createEpisode = async (
  input: {
    tenantId: string;
    seriesId: string;
    title: string;
    price: number;
    /** The currency the price was entered in, which the API checks it against. */
    currency: string;
    readingPeriodHours: number;
    /** Both 0 create an episode that is not rented. */
    rentalPrice: number;
    rentalPeriodHours: number;
    previewPageCount: number;
    publishAt: string;
    availability: EpisodeAvailabilityOverride;
    /** The empty value follows the series. */
    purchaseAvailability: PurchaseAvailabilityOverride;
    /** The language `title` is written in. Absent writes the tenant's default. */
    translationLocale?: Locale;
  },
  locale: Locale
): Promise<CreateEpisodeResult> => {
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
    const response = await apiClient.series.createEpisode(
      {
        availability: input.availability
          ? SURFACE_AVAILABILITY_ENUM[input.availability]
          : undefined,
        currency: input.currency,
        locale: input.translationLocale,
        // Omitting orderIndex makes the server append to the end.
        previewPageCount: input.previewPageCount,
        price: input.price,
        purchaseAvailability: toSurfaceAvailabilityOverrideEnum(
          input.purchaseAvailability
        ),
        readingPeriodHours: input.readingPeriodHours,
        rentalPeriodHours: input.rentalPeriodHours,
        rentalPrice: input.rentalPrice,
        scheduledAt: input.publishAt,
        seriesId: input.seriesId,
        tenant: { tenantId: input.tenantId },
        title: input.title,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.create_failed"),
        ok: false,
      };
    }

    return {
      episode: mapEpisode(response.episode),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapPriceErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.create_failed"),
          notFound: t("admin.series.episodes.errors.series_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

const listEpisodesForTenant = async (
  input: {
    tenantId: string;
    seriesId: string;
  } & CursorPageOptions,
  locale: Locale
): Promise<CachedRead<ListEpisodesResult>> => {
  "use cache";
  cacheTag(episodesCacheTag(input.tenantId));
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.series.listEpisodes(
      {
        ...cursorPageRequest(input),
        seriesId: input.seriesId,
        tenant: { tenantId: input.tenantId },
      },
      withServiceHeaders()
    );

    return {
      ...cursorPageTokens(response),
      episodes: (response.episodes ?? []).map((episode) => mapEpisode(episode)),
      ok: true,
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      episodes: [],
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.list_failed"),
          notFound: t("admin.series.episodes.errors.series_not_found"),
        },
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of a series' episodes, in the order the series displays them.
 *
 * The rows keep the server's keyset order (`order_index`, `id` ascending).
 * Sorting them here would only sort the rows that happen to share a page, which
 * reads as a broken order as soon as the series spans more than one page.
 *
 * Read with the service credential: the page is the same for every operator of
 * the tenant, so one entry serves all of them.
 */
export const listEpisodes = async (
  input: { seriesId: string } & CursorPageOptions
): Promise<ListEpisodesResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(
    await listEpisodesForTenant({ ...input, tenantId }, locale)
  );
};

const readAllEpisodesForTenant = async (
  input: {
    seriesId: string;
    tenantId: string;
  },
  locale: Locale
): Promise<CachedRead<ListEpisodesResult>> => {
  "use cache";
  cacheTag(episodesCacheTag(input.tenantId));
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const episodes: EpisodeItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.series.listEpisodes(
          {
            limit,
            token,
            seriesId: input.seriesId,
            tenant: { tenantId: input.tenantId },
          },
          withServiceHeaders()
        );

        return {
          items: response.episodes ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          episodes.push(mapEpisode(item));
        }
      }
    );

    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        ...emptyCursorPageTokens,
        episodes: [],
        message: t("admin.series.episodes.list_failed"),
        ok: false,
      };
    }

    return {
      ...emptyCursorPageTokens,
      episodes,
      ok: true,
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      episodes: [],
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.list_failed"),
          notFound: t("admin.series.episodes.errors.series_not_found"),
        },
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * {@link listAllEpisodes} for the tenant and locale it is given.
 *
 * Exported for a Server Action, which cannot read the `[tenant_id]` segment
 * and is given the tenant by the client: it calls `verifyAdminSession` with
 * that tenant first, because the service credential this reads with answers
 * for any tenant.
 */
export const listAllEpisodesForTenant = async (
  input: {
    seriesId: string;
    tenantId: string;
  },
  locale: Locale
): Promise<ListEpisodesResult> =>
  settleCachedRead(await readAllEpisodesForTenant(input, locale));

/**
 * Every episode in a series for combobox pickers (access-ticket form).
 *
 * Walks `ListEpisodes` cursor pages so the picker can search beyond a single
 * RPC page. The series episode list keeps {@link listEpisodes} (one page) so
 * list paging stays independent of picker loading.
 *
 * Rows stay in the server's display order (`order_index`). An incomplete walk
 * fails with an empty list rather than a partial option set that would hide
 * later episodes.
 */
export const listAllEpisodes = async (input: {
  seriesId: string;
}): Promise<ListEpisodesResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return listAllEpisodesForTenant({ ...input, tenantId }, locale);
};

const readEpisodeForTenant = async (
  input: {
    tenantId: string;
    seriesPublicId: string;
    publicId: string;
  },
  locale: Locale
): Promise<CachedRead<GetEpisodeResult>> => {
  "use cache";
  cacheTag(episodesCacheTag(input.tenantId));
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.series.getEpisode(
      {
        publicId: input.publicId,
        seriesPublicId: input.seriesPublicId,
        tenant: { tenantId: input.tenantId },
      },
      withServiceHeaders()
    );

    const layout = toEpisodeLayoutOverrides(response);

    const purchaseAvailability = toSurfaceAvailabilityValue(
      response.purchaseAvailability
    );

    // An unknown availability would open the form on following the series,
    // and the next save would write that over the episode's own value.
    if (
      !response.episode?.publicId?.trim() ||
      layout === undefined ||
      purchaseAvailability === undefined ||
      toSurfaceAvailabilityValue(response.episode.availability) === undefined
    ) {
      dropFailedCacheEntry();

      return {
        message: t("admin.series.episodes.get_failed"),
        ok: false,
      };
    }

    cacheTag(episodeCacheTag(input.tenantId, response.episode.id));

    return {
      layout,
      purchaseAvailability,
      episode: mapEpisode(response.episode),
      ok: true,
      translations: toEpisodeTranslations(response.translations),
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
        {
          fallback: t("admin.series.episodes.get_failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * {@link getEpisode} for the tenant and locale it is given.
 *
 * Exported for a Server Action, which cannot read the `[tenant_id]` segment
 * and is given the tenant by the client: it calls `verifyAdminSession` with
 * that tenant first, because the service credential this reads with answers
 * for any tenant.
 */
export const getEpisodeForTenant = async (
  input: {
    tenantId: string;
    seriesPublicId: string;
    publicId: string;
  },
  locale: Locale
): Promise<GetEpisodeResult> =>
  settleCachedRead(await readEpisodeForTenant(input, locale));

export const getEpisode = async (input: {
  seriesPublicId: string;
  publicId: string;
}): Promise<GetEpisodeResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return getEpisodeForTenant({ ...input, tenantId }, locale);
};

export const updateEpisodePublishSchedule = async (
  input: {
    tenantId: string;
    episodeId: string;
    publishAt: string;
  },
  locale: Locale
): Promise<UpdateEpisodePublishScheduleResult> => {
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
    const response = await apiClient.series.updateEpisodePublishSchedule(
      {
        episodeId: input.episodeId,
        scheduledAt: input.publishAt,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.schedule_failed"),
        ok: false,
      };
    }

    return {
      episode: mapEpisode(response.episode),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.schedule_failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/** The empty value puts the episode back on following its series. */
export const updateEpisodeAvailability = async (
  input: {
    tenantId: string;
    episodeId: string;
    availability: EpisodeAvailabilityOverride;
  },
  locale: Locale
): Promise<UpdateEpisodeAvailabilityResult> => {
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
    const response = await apiClient.series.updateEpisodeAvailability(
      {
        availability: input.availability
          ? SURFACE_AVAILABILITY_ENUM[input.availability]
          : undefined,
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    const availability = toSurfaceAvailabilityValue(
      response.episode?.availability
    );

    if (availability === undefined) {
      return {
        message: t("admin.series.episodes.availability.failed"),
        ok: false,
      };
    }

    return { availability, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.availability.failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/** The empty value puts the episode back on following its series. */
export const updateEpisodePurchaseAvailability = async (
  input: {
    tenantId: string;
    episodeId: string;
    purchaseAvailability: PurchaseAvailabilityOverride;
  },
  locale: Locale
): Promise<UpdateEpisodePurchaseAvailabilityResult> => {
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
    const response = await apiClient.series.updateEpisodePurchaseAvailability(
      {
        episodeId: input.episodeId,
        purchaseAvailability: toSurfaceAvailabilityOverrideEnum(
          input.purchaseAvailability
        ),
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    const purchaseAvailability = toSurfaceAvailabilityValue(
      response.purchaseAvailability
    );

    if (purchaseAvailability === undefined) {
      return {
        message: t("admin.series.episodes.purchase_availability.failed"),
        ok: false,
      };
    }

    return { ok: true, purchaseAvailability };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.purchase_availability.failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Writes both overrides on every call, so the empty direction and an absent
 * index put that value back on following the series.
 */
export const updateEpisodeLayout = async (
  input: {
    tenantId: string;
    episodeId: string;
  } & EpisodeReadingLayoutOverrides,
  locale: Locale
): Promise<UpdateEpisodeLayoutResult> => {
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
    const response = await apiClient.series.updateEpisodeLayout(
      {
        episodeId: input.episodeId,
        readingDirection: input.readingDirection
          ? READING_DIRECTION_ENUM[input.readingDirection]
          : undefined,
        spreadStartIndex: input.spreadStartIndex,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    const layout = toEpisodeLayoutOverrides(response);

    if (layout === undefined) {
      return {
        message: t("admin.series.episodes.layout.failed"),
        ok: false,
      };
    }

    return { layout, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.layout.failed"),
        {
          locale,
          overrides: {
            // Only the server counts the pages, so it is what refuses a page
            // past the last one when the form had no count to limit it by.
            "invalid-argument": rpcErrorHasFieldViolation(
              error,
              "spread_start_index"
            )
              ? t("admin.series.episodes.errors.spread_start_past_last_page")
              : t("errors.rpc.invalid_argument"),
            "not-found": t("admin.series.episodes.errors.episode_not_found"),
          },
        }
      ),
      ok: false,
    };
  }
};

export const uploadEpisodePages = async (
  input: {
    tenantId: string;
    episodeId: string;
    seriesId?: string;
    pages?: File[];
    archive?: File;
  },
  locale: Locale
): Promise<UploadEpisodePagesResult> => {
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

  if (!input.archive && (!input.pages || input.pages.length === 0)) {
    return {
      message: t("admin.series.episodes.validation.pages_required"),
      ok: false,
    };
  }

  try {
    const response = input.archive
      ? await uploadArchive({
          sessionId,
          archive: input.archive,
          episodeId: input.episodeId,
          seriesId: input.seriesId,
          tenantId: input.tenantId,
        })
      : await uploadPages({
          sessionId,
          episodeId: input.episodeId,
          pages: input.pages ?? [],
          tenantId: input.tenantId,
        });

    return {
      ok: true,
      uploadedCount: response.images.length,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const message = await mapEpisodeUploadErrorMessage(
      error,
      input.pages?.length ?? 0,
      locale
    );

    return rpcErrorDisposition(error) === "unavailable"
      ? { message, ok: false, outcomeUnknown: true }
      : { message, ok: false };
  }
};

const listEpisodeImagesForSession = async (
  input: {
    tenantId: string;
    episodeId: string;
  },
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListEpisodeImagesResult>> => {
  "use cache: private";
  cacheTag(
    episodeCacheTag(input.tenantId, input.episodeId),
    tenantEpisodeImageSettingsCacheTag(input.tenantId)
  );

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      images: [],
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.series.listEpisodeImages(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      images: (response.images ?? []).map((image) => mapEpisodeImage(image)),
      ok: true,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      images: [],
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.image_list_failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const listEpisodeImages = async (
  input: {
    tenantId: string;
    episodeId: string;
  },
  locale: Locale
): Promise<ListEpisodeImagesResult> =>
  settleCachedRead(
    await listEpisodeImagesForSession(input, locale, await getAccessToken())
  );

/**
 * The current image URL of each of an episode's pages, by image id, read
 * uncached: the admin media token a URL carries expires a while after it was
 * issued, and a cached answer would hand back the one that already has.
 * `undefined` when the pages could not be read.
 */
export const renewEpisodeImageUrls = async (input: {
  tenantId: string;
  episodeId: string;
}): Promise<Record<string, string> | undefined> => {
  const sessionId = await getAccessToken();

  if (!sessionId) {
    return;
  }

  try {
    const response = await apiClient.series.listEpisodeImages(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return Object.fromEntries(
      (response.images ?? []).map((image) => [image.id, image.imageUrl])
    );
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);
  }
};

const reorderEpisodes = async (
  input: {
    tenantId: string;
    seriesId: string;
    episodeIds: string[];
    expectedEpisodeIds: string[];
  },
  locale: Locale
): Promise<ReorderEpisodesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      conflict: false,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (input.episodeIds.length === 0) {
    return {
      conflict: false,
      message: t("admin.series.episodes.validation.no_episodes_to_sort"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.series.reorderEpisodes(
      {
        episodeIds: input.episodeIds,
        expectedEpisodeIds: input.expectedEpisodeIds,
        seriesId: input.seriesId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      episodes: (response.episodes ?? []).map((episode) => mapEpisode(episode)),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      conflict: rpcErrorDisposition(error) === "precondition",
      message: await mapReorderErrorToMessage(error, locale),
      ok: false,
    };
  }
};

/**
 * Slot the new order of one page back into the series' current order.
 *
 * A drag only ever permutes the rows of the page it happened on, so every other
 * episode keeps its position and the page's rows are refilled, in their new
 * order, into the slots that page already occupied.
 *
 * `currentPageIds` is the order the page was showing when the drag
 * started, and it is checked against the series before anything is written: the
 * page's rows must still sit in one unbroken run of slots, in exactly that
 * order. Comparing ids alone is not enough. If someone else moves an episode
 * into the middle of the page — `[C, D]` on screen while the series becomes
 * `[C, A, B, D]` — the ids all still exist, and dropping `[D, C]` into the two
 * slots those ids now occupy would write `[D, A, B, C]`, moving rows the user
 * never touched.
 *
 * Returns `null` whenever the page no longer lines up with the series that way,
 * including a duplicate id or an id the series does not have because it was
 * created or deleted while the page was on screen. The order is then left alone
 * and the screen reloads instead of writing a guess.
 *
 * The check is against the order this request read back, so it closes the
 * window the page was on screen for. The remaining window — between that
 * read and the write — is closed by sending the read order as
 * `expectedEpisodeIds`. The server locks the series, compares, and
 * rejects the write when it no longer matches.
 */
export const mergeEpisodeOrder = (
  seriesEpisodeIds: readonly string[],
  currentPageIds: readonly string[],
  nextPageIds: readonly string[]
): string[] | null => {
  if (
    nextPageIds.length === 0 ||
    currentPageIds.length !== nextPageIds.length
  ) {
    return null;
  }

  const pageIdSet = new Set(nextPageIds);

  if (pageIdSet.size !== nextPageIds.length) {
    return null;
  }

  const slots: number[] = [];

  for (const [index, id] of seriesEpisodeIds.entries()) {
    if (pageIdSet.has(id)) {
      slots.push(index);
    }
  }

  if (slots.length !== nextPageIds.length) {
    return null;
  }

  // One unbroken run of slots, holding exactly the order the page was showing.
  const [firstSlot = 0] = slots;
  const lastSlot = slots.at(-1) ?? 0;

  if (lastSlot - firstSlot !== slots.length - 1) {
    return null;
  }

  if (
    slots.some(
      (slot, index) => seriesEpisodeIds[slot] !== currentPageIds[index]
    )
  ) {
    return null;
  }

  const merged = [...seriesEpisodeIds];

  for (const [index, slot] of slots.entries()) {
    merged[slot] = nextPageIds[index];
  }

  return merged;
};

const listSeriesEpisodeIds = async (input: {
  sessionId: string;
  tenantId: string;
  seriesId: string;
}): Promise<string[] | null> => {
  const ids: string[] = [];

  const stop = await forEachPageWithToken<string>(
    async (token, limit) => {
      const response = await apiClient.series.listEpisodes(
        {
          limit,
          token,
          seriesId: input.seriesId,
          tenant: { tenantId: input.tenantId },
        },
        withSessionHeaders(input.sessionId)
      );

      return {
        items: (response.episodes ?? []).map((episode) => episode.id),
        nextToken: response.nextToken ?? "",
      };
    },
    (items) => {
      ids.push(...items);
    },
    { pageSize: reorderScanPageSize }
  );

  // A walk that stopped on a bound saw only part of the series, and a partial
  // order would move every episode it never read. Better to give up.
  return stop === "completed" ? ids : null;
};

/**
 * Apply the new order of one episode list page.
 *
 * `ReorderEpisodes` takes the whole series in one request — it renumbers
 * `order_index` from the list it is given and rejects anything shorter — but a
 * paginated screen only holds one page of it. So the series' current order is
 * read back here and the page is merged into it before the RPC is called.
 *
 * `currentEpisodeIds` is the page's order as the screen was showing it,
 * and the merge writes nothing unless the series still agrees with it — see
 * `mergeEpisodeOrder`.
 */
export const reorderEpisodePage = async (
  input: {
    tenantId: string;
    seriesId: string;
    currentEpisodeIds: string[];
    episodeIds: string[];
  },
  locale: Locale
): Promise<ReorderEpisodesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      conflict: false,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (input.episodeIds.length === 0) {
    return {
      conflict: false,
      message: t("admin.series.episodes.validation.no_episodes_to_sort"),
      ok: false,
    };
  }

  let seriesEpisodeIds: string[] | null;

  try {
    seriesEpisodeIds = await listSeriesEpisodeIds({
      sessionId,
      seriesId: input.seriesId,
      tenantId: input.tenantId,
    });
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      conflict: false,
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.reorder_failed"),
          notFound: t("admin.series.episodes.errors.series_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }

  if (!seriesEpisodeIds) {
    return {
      conflict: false,
      message: t("admin.series.episodes.errors.reorder_too_many"),
      ok: false,
    };
  }

  const episodeIds = mergeEpisodeOrder(
    seriesEpisodeIds,
    input.currentEpisodeIds,
    input.episodeIds
  );

  if (!episodeIds) {
    return {
      conflict: true,
      message: t("admin.series.episodes.errors.reorder_conflict"),
      ok: false,
    };
  }

  return await reorderEpisodes(
    {
      episodeIds,
      expectedEpisodeIds: seriesEpisodeIds,
      seriesId: input.seriesId,
      tenantId: input.tenantId,
    },
    locale
  );
};

export const reorderEpisodeImages = async (
  input: {
    tenantId: string;
    episodeId: string;
    imageIds: string[];
  },
  locale: Locale
): Promise<ReorderEpisodeImagesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      conflict: false,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  if (input.imageIds.length === 0) {
    return {
      conflict: false,
      message: t("admin.series.episodes.validation.no_images_to_sort"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.series.reorderEpisodeImages(
      {
        episodeId: input.episodeId,
        imageIds: input.imageIds,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      images: (response.images ?? []).map((image) => mapEpisodeImage(image)),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const disposition = rpcErrorDisposition(error);

    // The API refuses an order that does not name exactly the pages the
    // episode holds as an invalid argument, and the order sent is the whole
    // grid, so the grid no longer matches the episode.
    if (disposition === "invalid-argument" || disposition === "precondition") {
      return {
        conflict: true,
        message: t("admin.series.episodes.errors.image_reorder_conflict"),
        ok: false,
      };
    }

    return {
      conflict: false,
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.image_reorder_failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/**
 * A page that is not the episode's, or no longer is, is `not_found`: someone
 * else deleted or replaced it since the screen was drawn.
 */
const mapEpisodeImageErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: {
      "not-found": t("admin.series.episodes.errors.page_not_found"),
    },
  });
};

/** Takes one page out of the episode; the pages after it move up one place. */
export const deleteEpisodeImage = async (
  input: {
    tenantId: string;
    episodeId: string;
    imageId: string;
  },
  locale: Locale
): Promise<DeleteEpisodeImageResult> => {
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
    const response = await apiClient.series.deleteEpisodeImage(
      {
        episodeId: input.episodeId,
        imageId: input.imageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      images: (response.images ?? []).map((image) => mapEpisodeImage(image)),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapEpisodeImageErrorToMessage(
        error,
        t("admin.series.episodes.image_delete.failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * What `DeleteEpisode` refuses an episode for, in the order the API checks
 * them, with the sentence each is worded in and the list that holds it. A
 * purchase made in a store or paid with coins is a purchase as well, and
 * **Purchases** lists it.
 */
const episodeDeletionRefusals = async (
  locale: Locale
): Promise<
  readonly {
    message: string;
    reason: RpcErrorReason;
    reference?: EpisodeDeletionReference;
  }[]
> => {
  const t = await getMessagesFor(locale);

  return [
    {
      message: t("admin.series.episodes.delete.errors.purchased"),
      reason: RPC_ERROR_REASON.episodePurchased,
      reference: "purchases",
    },
    {
      message: t("admin.series.episodes.delete.errors.store_purchased"),
      reason: RPC_ERROR_REASON.episodeStorePurchased,
      reference: "purchases",
    },
    {
      message: t("admin.series.episodes.delete.errors.payment_pending"),
      reason: RPC_ERROR_REASON.episodePaymentPending,
    },
    {
      message: t("admin.series.episodes.delete.errors.access_ticket_issued"),
      reason: RPC_ERROR_REASON.episodeAccessTicketIssued,
      reference: "access_tickets",
    },
    {
      message: t("admin.series.episodes.delete.errors.on_royalty_statement"),
      reason: RPC_ERROR_REASON.episodeOnRoyaltyStatement,
    },
    {
      message: t("admin.series.episodes.delete.errors.paid_with_coins"),
      reason: RPC_ERROR_REASON.episodePaidWithCoins,
      reference: "purchases",
    },
    {
      message: t("admin.series.episodes.delete.errors.promotion_code_redeemed"),
      reason: RPC_ERROR_REASON.episodePromotionCodeRedeemed,
    },
    {
      message: t("admin.series.episodes.delete.errors.in_published_volume"),
      reason: RPC_ERROR_REASON.episodeInPublishedVolume,
    },
  ];
};

/**
 * Deletes an episode nothing that has to be kept refers to. A refusal names
 * what refers to it from the ErrorInfo reason rather than the server's English
 * message, and one with no reason this console knows is still worded as a
 * refusal rather than a failure.
 */
export const deleteEpisode = async (
  input: { tenantId: string; episodeId: string },
  locale: Locale
): Promise<DeleteEpisodeResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.series.deleteEpisode(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const refusals = await episodeDeletionRefusals(locale);

    const refusal = refusals.find(({ reason }) =>
      rpcErrorHasReason(error, reason)
    );

    if (refusal) {
      return {
        message: refusal.message,
        ok: false,
        reference: refusal.reference,
      };
    }

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.delete.failed"),
        {
          locale,
          overrides: {
            "not-found": t("admin.series.episodes.delete.errors.not_found"),
            precondition: t("admin.series.episodes.delete.errors.referenced"),
          },
        }
      ),
      ok: false,
    };
  }
};

/**
 * Puts `image` in the place of one page, leaving every other page where it
 * was. The new page gets an id of its own, so the screen reads the list again
 * rather than keeping the old one's.
 */
export const replaceEpisodeImage = async (
  input: {
    tenantId: string;
    episodeId: string;
    imageId: string;
    image: File;
  },
  locale: Locale
): Promise<ReplaceEpisodeImageResult> => {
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
    const response = await apiClient.series.replaceEpisodeImage(
      {
        contentType: imageContentType(input.image),
        data: new Uint8Array(await input.image.arrayBuffer()),
        episodeId: input.episodeId,
        filename: input.image.name,
        imageId: input.imageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      images: (response.images ?? []).map((image) => mapEpisodeImage(image)),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    // The ids come from the screen, so what the server refuses is the image:
    // one it cannot decode, or one over its size.
    let invalidArgument = t(
      "admin.series.episodes.image_replace.errors.invalid"
    );

    if (rpcErrorHasFieldViolation(error, "content_type")) {
      invalidArgument = t("admin.series.episodes.errors.page_format_refused");
    } else if (mentionsAnimatedImage(error)) {
      invalidArgument = t("admin.errors.image_animated");
    }

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.image_replace.failed"),
        {
          locale,
          overrides: {
            "invalid-argument": invalidArgument,
            "not-found": t("admin.series.episodes.errors.page_not_found"),
            precondition: mentionsStorageNotConfigured(error)
              ? t("admin.errors.storage_not_configured")
              : undefined,
          },
        }
      ),
      ok: false,
    };
  }
};

/**
 * Renames the episode in one language, adding its translation in that
 * language when it has none. The title is sent as the caller hands it over,
 * already trimmed: the API stores what it is given.
 */
export const updateEpisodeTitle = async (
  input: {
    tenantId: string;
    episodeId: string;
    title: string;
    /** Absent writes the tenant's default language. */
    translationLocale?: Locale;
  },
  locale: Locale
): Promise<UpdateEpisodeTitleResult> => {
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
    const response = await apiClient.series.updateEpisodeTitle(
      {
        episodeId: input.episodeId,
        locale: input.translationLocale,
        tenant: { tenantId: input.tenantId },
        title: input.title,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.rename.failed"),
        ok: false,
      };
    }

    return {
      episode: mapEpisode(response.episode),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.rename.failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Deletes the episode's title in one language. The API keeps an episode's last
 * translation, and refuses to delete it.
 */
export const deleteEpisodeTranslation = async (
  input: {
    tenantId: string;
    episodeId: string;
    translationLocale: Locale;
  },
  locale: Locale
): Promise<DeleteEpisodeTranslationResult> => {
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
    await apiClient.series.deleteEpisodeTranslation(
      {
        episodeId: input.episodeId,
        locale: input.translationLocale,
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
        t("admin.series.episodes.translations.delete_failed"),
        {
          locale,
          overrides: {
            "not-found": t(
              "admin.series.episodes.translations.errors.not_found"
            ),
            precondition: t(
              "admin.series.episodes.translations.errors.last_translation"
            ),
          },
        }
      ),
      ok: false,
    };
  }
};

/**
 * Sets the episode's price and reading period, its rental, and its preview
 * pages, all on every call. None reaches back: a purchase already made keeps the price it was paid
 * and the expiry it was given.
 */
export const updateEpisodePricing = async (
  input: {
    tenantId: string;
    episodeId: string;
    price: number;
    /** The currency the price was entered in, which the API checks it against. */
    currency: string;
    readingPeriodHours: number;
    /** Both 0 stop renting the episode. */
    rentalPrice: number;
    rentalPeriodHours: number;
    previewPageCount: number;
  },
  locale: Locale
): Promise<UpdateEpisodePricingResult> => {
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
    const response = await apiClient.series.updateEpisodePricing(
      {
        currency: input.currency,
        episodeId: input.episodeId,
        previewPageCount: input.previewPageCount,
        price: input.price,
        readingPeriodHours: input.readingPeriodHours,
        rentalPeriodHours: input.rentalPeriodHours,
        rentalPrice: input.rentalPrice,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.pricing.failed"),
        ok: false,
      };
    }

    return {
      episode: mapEpisode(response.episode),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapPriceErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.pricing.failed"),
          notFound: t("admin.series.episodes.errors.episode_not_found"),
        },
        locale
      ),
      ok: false,
    };
  }
};

/**
 * The failure of a write on the episode's eye-catch. An image the API refused
 * is named apart from the rest, since replacing the image is what clears it,
 * and so is an upload no object store has been set up to take.
 */
const mapEyeCatchErrorToMessage = async (
  cause: unknown,
  locale: Locale,
  /** What any other failed precondition means for this write. */
  preconditionMessage?: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  const invalidArgument = (): string | undefined => {
    if (mentionsAnimatedImage(cause)) {
      return t("admin.errors.image_animated");
    }

    if (mentionsImageFormatRejection(cause)) {
      return t("admin.errors.image_format_refused");
    }

    return mentionsAspectImageRejection(cause)
      ? t("admin.series.episodes.eye_catch.errors.image_invalid")
      : undefined;
  };

  return rpcErrorMessage(cause, t("admin.series.episodes.eye_catch.failed"), {
    locale,
    overrides: {
      "invalid-argument": invalidArgument(),
      "not-found": t("admin.series.episodes.errors.episode_not_found"),
      precondition: mentionsStorageNotConfigured(cause)
        ? t("admin.errors.storage_not_configured")
        : preconditionMessage,
    },
  });
};

/**
 * Gives the episode an eye-catch of its own from one image, which the API cuts
 * into every ratio from its centre.
 */
export const uploadEpisodeEyeCatchImage = async (
  input: {
    tenantId: string;
    episodeId: string;
    imageContentType?: string;
    imageData: Uint8Array;
  },
  locale: Locale
): Promise<EpisodeEyeCatchResult> => {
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
    const response = await apiClient.series.uploadEpisodeEyeCatchImage(
      {
        episodeId: input.episodeId,
        imageContentType: input.imageContentType,
        imageData: input.imageData,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.eye_catch.failed"),
        ok: false,
      };
    }

    return { episode: mapEpisode(response.episode), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapEyeCatchErrorToMessage(error, locale),
      ok: false,
    };
  }
};

/**
 * Replaces the image of one aspect ratio of the episode's eye-catch. The other
 * ratios keep the images they already hold, so the eye-catch has to exist
 * first.
 */
export const uploadEpisodeEyeCatchAspectImage = async (
  input: {
    tenantId: string;
    episodeId: string;
    variantType: string;
    imageContentType?: string;
    imageData: Uint8Array;
    /** Where in the upload the cut is taken; omitted, the API centres it. */
    crop?: CropRect;
  },
  locale: Locale
): Promise<EpisodeEyeCatchAspectResult> => {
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
    const response = await apiClient.series.uploadEpisodeEyeCatchAspectImage(
      {
        crop: input.crop,
        episodeId: input.episodeId,
        imageContentType: input.imageContentType,
        imageData: input.imageData,
        tenant: { tenantId: input.tenantId },
        variantType: input.variantType,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.eye_catch.failed"),
        ok: false,
      };
    }

    return { episode: mapEpisode(response.episode), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (mentionsAspectImageRejection(error)) {
      return { imageRejected: true, ok: false };
    }

    return {
      // An episode with no eye-catch yet has no ratio to replace.
      message: await mapEyeCatchErrorToMessage(
        error,
        locale,
        t("admin.eye_catch.aspect.errors.eye_catch_required")
      ),
      ok: false,
    };
  }
};

/**
 * Takes the episode's eye-catch away, so its series' is shown in its place.
 */
export const deleteEpisodeEyeCatchImage = async (
  input: { tenantId: string; episodeId: string },
  locale: Locale
): Promise<EpisodeEyeCatchResult> => {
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
    const response = await apiClient.series.deleteEpisodeEyeCatchImage(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.episode?.publicId?.trim()) {
      return {
        message: t("admin.series.episodes.eye_catch.failed"),
        ok: false,
      };
    }

    return { episode: mapEpisode(response.episode), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapEyeCatchErrorToMessage(error, locale),
      ok: false,
    };
  }
};

const toUnchangedReason = (
  reason: EpisodeCreditUnchangedReason
): EpisodeCreditUnchangedReasonValue => {
  if (reason === EpisodeCreditUnchangedReason.ALREADY_CREDITED) {
    return "already_credited";
  }

  if (reason === EpisodeCreditUnchangedReason.NOT_CREDITED) {
    return "not_credited";
  }

  if (reason === EpisodeCreditUnchangedReason.CREDITED_ON_THE_EPISODE) {
    return "credited_on_the_episode";
  }

  return "unspecified";
};

const toBulkCreditOperation = (operation: BulkEpisodeCreditOperation) => {
  if (operation.type === "add") {
    return { case: "add" as const, value: { credit: operation.credit } };
  }

  if (operation.type === "replace") {
    return {
      case: "replace" as const,
      value: { from: operation.from, to: operation.to },
    };
  }

  if (operation.type === "set_share") {
    return {
      case: "setShare" as const,
      value: { credit: { ...operation.credit, shareBps: operation.shareBps } },
    };
  }

  return { case: "remove" as const, value: { credit: operation.credit } };
};

/**
 * Why an operation over a range was refused to its caller. Only a tenant admin
 * changes what a credit is paid: Set share is theirs alone, and a replace or a
 * remove is theirs where the credit is paid on an episode of the range, since
 * the one carries the share over to someone else and the other drops it. An
 * add pays nothing, so its refusal is the shared one.
 */
const bulkCreditRefusalMessage = async (
  operation: BulkEpisodeCreditOperation,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  switch (operation.type) {
    case "set_share": {
      return t("admin.series.episodes.credits.errors.set_share_admin_only");
    }

    case "replace":
    case "remove": {
      return t("admin.series.episodes.credits.errors.paid_credit_admin_only");
    }

    default: {
      return undefined;
    }
  }
};

/**
 * The message for an operation over a range the API refused. A set-share
 * refused as invalid is one that would take an episode of the range over 100%,
 * which the console can only find out from the server: the other credits on
 * those episodes are not on screen.
 */
const mapBulkCreditErrorToMessage = async (
  cause: unknown,
  operation: BulkEpisodeCreditOperation,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(
    cause,
    t("admin.series.episodes.credits.apply_failed"),
    {
      locale,
      overrides: {
        forbidden: await bulkCreditRefusalMessage(operation, locale),
        "invalid-argument":
          operation.type === "set_share"
            ? t("admin.series.episodes.credits.errors.share_over_limit")
            : t("admin.series.episodes.credits.apply_failed"),
        "not-found": t("admin.series.episodes.errors.series_not_found"),
        precondition: rpcErrorHasReason(cause, RPC_ERROR_REASON.creditLimit)
          ? t("admin.series.episodes.credits.errors.limit_reached")
          : t("admin.series.episodes.credits.errors.duplicate"),
      },
    }
  );
};

/**
 * One credit correction over a range of episodes. The range is the list of
 * public ids the console's picker composed; the RPC does not take a span of
 * order indexes, because a later reorder would make that span name a
 * different set than the picker showed.
 */
export const bulkEditEpisodeCredits = async (
  input: {
    tenantId: string;
    seriesId: string;
    episodeIds: string[];
    operation: BulkEpisodeCreditOperation;
  },
  locale: Locale
): Promise<BulkEditEpisodeCreditsResult> => {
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
    const response = await apiClient.series.bulkEditEpisodeCredits(
      {
        episodeIds: input.episodeIds,
        operation: toBulkCreditOperation(input.operation),
        seriesId: input.seriesId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      changedEpisodeIds: response.changedEpisodeIds ?? [],
      ok: true,
      unchangedEpisodes: (response.unchangedEpisodes ?? []).map((episode) => ({
        episodeId: episode.episodeId,
        reason: toUnchangedReason(episode.reason),
      })),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapBulkCreditErrorToMessage(
        error,
        input.operation,
        locale
      ),
      ok: false,
    };
  }
};
