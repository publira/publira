import type { AdminEpisodeFreeWindow } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorCode,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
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
import { episodePublicationCacheTag, episodesCacheTag } from "./episode";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

/** A scheduled period during which one episode reads as free to everyone. */
export interface EpisodeFreeWindowItem {
  id: string;
  episodeId: string;
  episodePublicId: string;
  episodeTitle: string;
  /** RFC 3339. The window covers `startsAt` up to but not including `endsAt`. */
  startsAt: string;
  endsAt: string;
  /**
   * The series whose free-after-publication rule wrote the window, empty on
   * one scheduled by hand. A rule's window runs to the far end and cannot be
   * deleted: it goes when the rule stops covering the episode.
   */
  ruleSeriesId: string;
}

export type ListEpisodeFreeWindowsResult =
  | { ok: true; freeWindows: EpisodeFreeWindowItem[] }
  | { ok: false; message: string };

export type CreateEpisodeFreeWindowResult =
  | { ok: true; freeWindow: EpisodeFreeWindowItem }
  | { ok: false; message: string };

export type CreateSeriesFreeWindowsResult =
  | { ok: true; freeWindows: EpisodeFreeWindowItem[] }
  | { ok: false; message: string };

export type DeleteEpisodeFreeWindowResult =
  | {
      ok: true;
      /** The window was gone before this delete reached it. */
      alreadyDeleted: boolean;
    }
  | { ok: false; message: string };

/**
 * The tag every free window read is filed under. Every Action that schedules
 * or removes a window clears it, so the episode screens show the change.
 */
export const episodeFreeWindowsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "episode-free-windows");

/** The generated fields {@link mapFreeWindow} reads. */
type RawEpisodeFreeWindow = Pick<
  AdminEpisodeFreeWindow,
  | "endsAt"
  | "episodeId"
  | "episodePublicId"
  | "episodeTitle"
  | "id"
  | "ruleSeriesId"
  | "startsAt"
>;

const mapFreeWindow = (
  window: RawEpisodeFreeWindow
): EpisodeFreeWindowItem => ({
  endsAt: window.endsAt,
  episodeId: window.episodeId,
  episodePublicId: window.episodePublicId,
  episodeTitle: window.episodeTitle,
  id: window.id,
  ruleSeriesId: window.ruleSeriesId,
  startsAt: window.startsAt,
});

/**
 * The wording for a rejected schedule. A failed precondition is the overlap
 * the database refuses, which is the one an editor can fix by choosing another
 * period; the field violations name what the server found wrong in the input.
 */
const mapCreateErrorToMessage = async (
  cause: unknown,
  fallback: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (
    rpcErrorHasFieldViolation(cause, "starts_at") ||
    rpcErrorHasFieldViolation(cause, "ends_at")
  ) {
    return t("admin.series.episodes.period.validation.invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "episode_ids")) {
    return t("admin.series.episodes.free_windows.errors.episodes_changed");
  }

  return rpcErrorMessage(cause, fallback, {
    locale,
    overrides: {
      "not-found": rpcErrorHasFieldViolation(cause, "episode_id")
        ? t("admin.series.episodes.errors.episode_not_found")
        : t("admin.series.episodes.errors.series_not_found"),
      precondition: t("admin.series.episodes.free_windows.errors.overlap"),
    },
  });
};

const listEpisodeFreeWindowsForTenant = async (
  input: { episodeId: string; tenantId: string },
  locale: Locale
): Promise<CachedRead<ListEpisodeFreeWindowsResult>> => {
  "use cache";
  cacheTag(episodeFreeWindowsCacheTag(input.tenantId));
  // The rows carry the episode's title, which an episode write can change.
  cacheTag(episodesCacheTag(input.tenantId));
  // Two writes reach the list without this app: publira server's worker opens
  // and removes the windows of a series' free-after rule, and an API key can
  // retitle the episode a row names. Both drop this tag.
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const freeWindows: EpisodeFreeWindowItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.series.listEpisodeFreeWindows(
          {
            limit,
            token,
            scope: { case: "episodeId", value: input.episodeId },
            tenant: { tenantId: input.tenantId },
          },
          withServiceHeaders()
        );

        return {
          items: response.freeWindows ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          freeWindows.push(mapFreeWindow(item));
        }
      }
    );

    // A partial list would hide a window the editor came here to remove.
    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        message: t("admin.series.episodes.free_windows.list_failed"),
        ok: false,
      };
    }

    return { freeWindows, ok: true };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.free_windows.list_failed"),
        { locale }
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every free window scheduled on one episode, latest start first, the ones
 * already over included until someone deletes them.
 *
 * Read with the service credential: the list is the same for every operator
 * of the tenant, so one entry serves all of them.
 */
export const listEpisodeFreeWindows = async (input: {
  episodeId: string;
}): Promise<ListEpisodeFreeWindowsResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(
    await listEpisodeFreeWindowsForTenant({ ...input, tenantId }, locale)
  );
};

export const createEpisodeFreeWindow = async (
  input: {
    tenantId: string;
    episodeId: string;
    startsAt: string;
    endsAt: string;
  },
  locale: Locale
): Promise<CreateEpisodeFreeWindowResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.series.createEpisodeFreeWindow(
      {
        endsAt: input.endsAt,
        episodeId: input.episodeId,
        startsAt: input.startsAt,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.freeWindow) {
      return {
        message: t("admin.series.episodes.free_windows.create_failed"),
        ok: false,
      };
    }

    return { freeWindow: mapFreeWindow(response.freeWindow), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapCreateErrorToMessage(
        error,
        t("admin.series.episodes.free_windows.create_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Schedules one period on several episodes of a series in one all-or-nothing
 * call. No `episodeIds` schedules every episode of the series.
 */
export const createSeriesFreeWindows = async (
  input: {
    tenantId: string;
    seriesId: string;
    episodeIds?: readonly string[];
    startsAt: string;
    endsAt: string;
  },
  locale: Locale
): Promise<CreateSeriesFreeWindowsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.series.createSeriesFreeWindows(
      {
        endsAt: input.endsAt,
        episodeIds: [...(input.episodeIds ?? [])],
        seriesId: input.seriesId,
        startsAt: input.startsAt,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      freeWindows: (response.freeWindows ?? []).map((window) =>
        mapFreeWindow(window)
      ),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapCreateErrorToMessage(
        error,
        t("admin.series.episodes.free_windows.bulk_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const deleteEpisodeFreeWindow = async (
  input: { tenantId: string; freeWindowId: string },
  locale: Locale
): Promise<DeleteEpisodeFreeWindowResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.series.deleteEpisodeFreeWindow(
      {
        freeWindowId: input.freeWindowId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { alreadyDeleted: false, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);

    // Another operator deleted it first, or an earlier attempt committed and
    // lost its response. Either way the window is gone, which is what the
    // delete asked for, so the caller still clears the list that shows it.
    // `NotFound` alone: a refused permission is not a window that is gone.
    if (rpcErrorCode(error) === Code.NotFound) {
      return { alreadyDeleted: true, ok: true };
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.free_windows.delete_failed"),
        { locale }
      ),
      ok: false,
    };
  }
};
