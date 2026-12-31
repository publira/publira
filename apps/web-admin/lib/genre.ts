import type { Genre } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { RpcErrorMessageOverrides } from "@publira/api-client/error-messages";
import {
  Code,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorCode,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import { parseLocale } from "@publira/i18n";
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
import { CATALOG_NAME_MAX_LENGTH } from "./catalog-name";
import type { CropRect } from "./crop-rect";
import {
  mentionsAnimatedImage,
  mentionsAspectImageRejection,
  mentionsImageFormatRejection,
  mentionsImageRejection,
  mentionsStorageNotConfigured,
} from "./image-rejection";
import { toImageVariants } from "./image-variant";
import type { ImageVariantItem } from "./image-variant";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

/** One language's name of a genre. */
export interface GenreTranslationItem {
  locale: Locale;
  name: string;
}

export interface GenreItem {
  /** The primary key every genre write addresses the genre by. */
  id: string;
  publicId: string;
  /**
   * The name in the tenant's default language, else the one the API falls back
   * to: the console's reads ask for the default language.
   */
  name: string;
  /** Every name the genre has, oldest first. */
  translations: GenreTranslationItem[];
  slug: string;
  eyeCatchImageUpdatedAt: string;
  eyeCatchImageVariants: ImageVariantItem[];
}

export type ListGenresResult =
  | { ok: true; genres: GenreItem[] }
  | { ok: false; message: string; genres: GenreItem[] };

export type CreateGenreResult =
  | { ok: true; genre: GenreItem }
  | { ok: false; message: string };

export type UpdateGenreResult =
  | { ok: true; genre: GenreItem }
  | { ok: false; message: string };

/** One name {@link saveGenreNames} writes. */
export interface GenreNameWrite {
  /** The language the name is in; absent, the tenant's default language. */
  translationLocale?: Locale;
  name: string;
}

export type SaveGenreNamesResult =
  | { ok: true }
  /** The names before the one that failed are written. */
  | { ok: false; message: string };

/**
 * `notFound: true` is the "there is nothing to show here" failure the genre
 * screen turns into `notFound()`, carrying no message for the same reason
 * `GetLabelResult` carries none.
 */
export type GetGenreResult =
  | { ok: true; genre: GenreItem }
  | { notFound: true; ok: false }
  | { message: string; notFound?: false; ok: false };

export type GenreEyeCatchAspectResult =
  | { ok: true; genre: GenreItem }
  /** The API refused the image itself; the slot that submitted words it. */
  | { ok: false; imageRejected: true }
  | { ok: false; message: string };

export type ReorderGenresResult =
  | { ok: true; genres: GenreItem[] }
  | { ok: false; message: string };

export type DeleteGenreResult = { ok: true } | { ok: false; message: string };

/** The tag every genre read is filed under, and every genre write drops. */
export const genresCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-genres");

/**
 * The rules the API enforces on the writes that carry a name and an eye-catch.
 * `invalid-argument` is the image or the language when a field violation names
 * one of them, and otherwise one of the three name rules — empty, too long,
 * and no letter or digit to derive a slug from. `conflict` is another genre
 * whose slug this name would collide with, which the two names need not look
 * alike to do.
 */
const saveOverrides = async (
  cause: unknown,
  locale: Locale
): Promise<RpcErrorMessageOverrides> => {
  const t = await getMessagesFor(locale);

  const invalidArgument = (): string => {
    if (mentionsAnimatedImage(cause)) {
      return t("admin.errors.image_animated");
    }

    if (mentionsImageFormatRejection(cause)) {
      return t("admin.errors.image_format_refused");
    }

    if (mentionsImageRejection(cause)) {
      return t("admin.genres.errors.image_invalid");
    }

    // A form opened before a language was switched off saves into a language
    // the site no longer offers.
    if (rpcErrorHasFieldViolation(cause, "locale")) {
      return t("admin.genres.errors.locale_not_offered");
    }

    return t("admin.genres.errors.name_invalid", {
      count: CATALOG_NAME_MAX_LENGTH,
    });
  };

  return {
    conflict: t("admin.genres.errors.name_taken"),
    "invalid-argument": invalidArgument(),
    precondition: mentionsStorageNotConfigured(cause)
      ? t("admin.errors.storage_not_configured")
      : undefined,
  };
};

const mapErrorToMessage = (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale,
  overrides?: RpcErrorMessageOverrides
): string => rpcErrorMessage(cause, fallbackMessage, { locale, overrides });

/** The generated `Genre` fields {@link mapGenre} reads (see `label.ts`). */
type RawGenre = Pick<
  Genre,
  | "eyeCatchImageUpdatedAt"
  | "eyeCatchImageVariants"
  | "id"
  | "name"
  | "publicId"
  | "slug"
  | "translations"
>;

const mapGenre = (genre: RawGenre): GenreItem => ({
  eyeCatchImageUpdatedAt: genre.eyeCatchImageUpdatedAt ?? "",
  eyeCatchImageVariants: toImageVariants(genre.eyeCatchImageVariants),
  id: genre.id ?? "",
  name: genre.name ?? "",
  publicId: genre.publicId ?? "",
  slug: genre.slug ?? "",
  translations: (genre.translations ?? []).flatMap((translation) => {
    const code = parseLocale(translation.locale ?? "");

    return code ? [{ locale: code, name: translation.name ?? "" }] : [];
  }),
});

const listGenresForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<ListGenresResult>> => {
  "use cache";
  cacheTag(genresCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  try {
    const genres: GenreItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.genre.listGenres(
          {
            limit,
            token,
            tenant: { tenantId },
          },
          withServiceHeaders()
        );

        return {
          items: response.genres ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          genres.push(mapGenre(item));
        }
      }
    );

    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        genres: [],
        message: t("admin.genres.list_failed"),
        ok: false,
      };
    }

    return { genres, ok: true };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the list comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      genres: [],
      message: await mapErrorToMessage(
        error,
        t("admin.genres.list_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every genre of the tenant, in the order the tenant put them in.
 *
 * The whole list rather than one page, because `ReorderGenres` compares the
 * order the client posts against the tenant's entire order and refuses a
 * mismatch: a screen holding one page could not name an order to send. Genres
 * are a hand-curated vocabulary, so the walk is a page or two in practice.
 *
 * An incomplete walk fails with an empty list rather than a partial one. A
 * partial list would not only hide genres — it would make every move button on
 * screen post an order that is missing rows, which the API refuses.
 *
 * Read with the service credential: the list is the same for every operator of
 * the tenant, so one entry serves all of them.
 */
export const listGenres = async (): Promise<ListGenresResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await listGenresForTenant(tenantId, locale));
};

/**
 * One genre of the tenant, for the screen its eye-catch is edited on.
 *
 * There is no `GetGenre` RPC: the genre is picked out of {@link listGenres},
 * which the console already reads whole and files under the same tag.
 */
export const getGenre = async (input: {
  publicId: string;
}): Promise<GetGenreResult> => {
  const result = await listGenres();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  const genre = result.genres.find(
    (candidate) => candidate.publicId === input.publicId
  );

  return genre ? { genre, ok: true } : { notFound: true, ok: false };
};

export const createGenre = async (
  input: {
    tenantId: string;
    name: string;
    /** The language the name is in; absent, the tenant's default language. */
    translationLocale?: Locale;
  },
  locale: Locale
): Promise<CreateGenreResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.genre.createGenre(
      {
        locale: input.translationLocale ?? "",
        name: input.name,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.genre?.id?.trim()) {
      return { message: t("admin.genres.save_failed"), ok: false };
    }

    return { genre: mapGenre(response.genre), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.genres.save_failed"),
        locale,
        await saveOverrides(error, locale)
      ),
      ok: false,
    };
  }
};

export const updateGenre = async (
  input: {
    tenantId: string;
    id: string;
    /**
     * Absent, every name the genre has stays as it is, which only a save that
     * changes the eye-catch may ask for.
     */
    name?: string;
    /** The language the name is in; absent, the tenant's default language. */
    translationLocale?: Locale;
    clearEyeCatchImage?: boolean;
    eyeCatchImageContentType?: string;
    eyeCatchImageData?: Uint8Array;
  },
  locale: Locale
): Promise<UpdateGenreResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.genre.updateGenre(
      {
        clearEyeCatchImage: input.clearEyeCatchImage,
        eyeCatchImageContentType: input.eyeCatchImageContentType,
        eyeCatchImageData: input.eyeCatchImageData,
        genreId: input.id,
        locale: input.translationLocale ?? "",
        name: input.name ?? "",
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.genre?.id?.trim()) {
      return { message: t("admin.genres.save_failed"), ok: false };
    }

    return { genre: mapGenre(response.genre), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.genres.save_failed"),
        locale,
        await saveOverrides(error, locale)
      ),
      ok: false,
    };
  }
};

/**
 * Removes a genre's name in one language. A name that is already gone counts
 * as removed, since that is what the form asked for.
 */
const deleteGenreTranslation = async (
  input: { tenantId: string; id: string; translationLocale: Locale },
  locale: Locale
): Promise<{ ok: true } | { ok: false; message: string }> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.genre.deleteGenreTranslation(
      {
        genreId: input.id,
        locale: input.translationLocale,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);

    if (rpcErrorCode(error) === Code.NotFound) {
      return { ok: true };
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.genres.save_failed"),
        locale,
        {
          precondition: t("admin.genres.validation.name_required"),
        }
      ),
      ok: false,
    };
  }
};

/** Runs `writes` one after another, stopping at the first that fails. */
const writeInTurn = async (
  writes: readonly (() => Promise<
    { ok: true } | { ok: false; message: string }
  >)[]
): Promise<SaveGenreNamesResult> => {
  const [write, ...rest] = writes;

  if (!write) {
    return { ok: true };
  }

  const result = await write();

  return result.ok ? writeInTurn(rest) : result;
};

/**
 * Writes a genre's names, one request per language since the API takes one
 * name at a time, and then removes the ones `removedLocales` names.
 *
 * The writes go one after another in the order given, so the default
 * language's name — the one the slug is derived from and the one a taken slug
 * refuses — is written first and fails before anything else is. The removals
 * come last: the API refuses to remove a genre's last name, and a name written
 * first can only keep that from happening.
 */
export const saveGenreNames = (
  input: {
    tenantId: string;
    id: string;
    names: readonly GenreNameWrite[];
    removedLocales: readonly Locale[];
  },
  locale: Locale
): Promise<SaveGenreNamesResult> =>
  writeInTurn([
    ...input.names.map(
      ({ name, translationLocale }) =>
        () =>
          updateGenre(
            { id: input.id, tenantId: input.tenantId, name, translationLocale },
            locale
          )
    ),
    ...input.removedLocales.map(
      (translationLocale) => () =>
        deleteGenreTranslation(
          { id: input.id, tenantId: input.tenantId, translationLocale },
          locale
        )
    ),
  ]);

/**
 * Writes the tenant's genre order.
 *
 * `expectedIds` is the order the screen was showing when the editor
 * pressed the button. The API locks the tenant's genres, re-reads their order,
 * and refuses with a failed precondition when it no longer matches — a console
 * left open while someone else added or moved a genre therefore reports the
 * conflict instead of writing an order composed from a stale list.
 */
export const reorderGenres = async (
  input: {
    tenantId: string;
    ids: string[];
    expectedIds: string[];
  },
  locale: Locale
): Promise<ReorderGenresResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.genre.reorderGenres(
      {
        expectedGenreIds: input.expectedIds,
        genreIds: input.ids,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      genres: (response.genres ?? []).map((genre) => mapGenre(genre)),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.genres.reorder_failed"),
        locale,
        {
          precondition: t("admin.genres.errors.reorder_conflict"),
        }
      ),
      ok: false,
    };
  }
};

/**
 * Removes a genre no series carries.
 *
 * A genre still assigned comes back as a failed precondition: deleting it would
 * reclassify every series holding it without anyone saying so, so the editor is
 * told to unassign it first.
 */
export const deleteGenre = async (
  input: { tenantId: string; id: string },
  locale: Locale
): Promise<DeleteGenreResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.genre.deleteGenre(
      {
        genreId: input.id,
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
        t("admin.genres.delete_failed"),
        locale,
        {
          precondition: t("admin.genres.errors.delete_in_use"),
        }
      ),
      ok: false,
    };
  }
};

/**
 * Replaces the image of one aspect ratio of the genre eye-catch. The other
 * ratios keep the images they already hold, so the eye-catch has to exist
 * before one ratio can be swapped on its own.
 */
export const uploadGenreEyeCatchAspectImage = async (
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
): Promise<GenreEyeCatchAspectResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.genre.uploadGenreEyeCatchAspectImage(
      {
        crop: input.crop,
        genreId: input.id,
        imageContentType: input.imageContentType,
        imageData: input.imageData,
        tenant: { tenantId: input.tenantId },
        variantType: input.variantType,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.genre?.id?.trim()) {
      return { message: t("admin.genres.save_failed"), ok: false };
    }

    return { genre: mapGenre(response.genre), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (mentionsAspectImageRejection(error)) {
      return { imageRejected: true, ok: false };
    }

    let invalidArgument: string | undefined;

    if (mentionsAnimatedImage(error)) {
      invalidArgument = t("admin.errors.image_animated");
    } else if (mentionsImageFormatRejection(error)) {
      invalidArgument = t("admin.errors.image_format_refused");
    }

    return {
      // A genre with no eye-catch yet has no ratio to replace.
      message: await mapErrorToMessage(
        error,
        t("admin.genres.save_failed"),
        locale,
        {
          "invalid-argument": invalidArgument,
          precondition: mentionsStorageNotConfigured(error)
            ? t("admin.errors.storage_not_configured")
            : t("admin.eye_catch.aspect.errors.eye_catch_required"),
        }
      ),
      ok: false,
    };
  }
};
