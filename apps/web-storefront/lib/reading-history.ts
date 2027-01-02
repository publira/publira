import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isLegalPageAgreementRequiredRpcError,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import type {
  MyEpisodeRead,
  RecentSeries,
} from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";

import type { RestrictedAgeRating } from "./age-rating";
import { withRestrictedAgeRating } from "./age-rating";
import { apiClient, buildSessionHeaders } from "./api-client";
import { toEpisodeRowEyeCatchImageVariants } from "./catalog";
import type { EyeCatchImageVariant } from "./catalog";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";

const defaultEpisodeReadsPageSize = 20;

/**
 * The most series one `ListMyRecentSeries` page holds. Whether a series is in
 * progress is only known once it is read, so the whole page is asked for and
 * the series with nothing in progress are dropped from it.
 */
const recentSeriesPageSize = 100;

/** What every row of the history draws, whichever list it is in. */
interface ReadingHistoryEntry {
  episode: { id: string; orderIndex: number; publicId: string; title: string };
  /** The picture the row draws, from {@link toEpisodeRowEyeCatchImageVariants}. */
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  series: { ageRating?: RestrictedAgeRating; publicId: string; title: string };
}

export interface EpisodeReadItem extends ReadingHistoryEntry {
  /** When the reader first finished the episode, as RFC 3339. */
  readAt: string;
}

export interface EpisodeInProgressItem extends ReadingHistoryEntry {
  /** How many pages the episode held when the position was saved. */
  pageCount: number;
  /** The page the episode reopens on, counted from 1. */
  pageNumber: number;
}

export type ListEpisodesInProgressResult =
  | { episodes: EpisodeInProgressItem[]; ok: true }
  | { message: string; ok: false };

export type ListEpisodeReadsResult =
  | {
      nextToken: string;
      ok: true;
      previousToken: string;
      reads: EpisodeReadItem[];
    }
  | {
      message: string;
      nextToken: string;
      ok: false;
      previousToken: string;
      reads: EpisodeReadItem[];
      requiresSignIn: boolean;
    };

export interface ListEpisodeReadsInput {
  limit?: number;
  /** UI locale the failure wording is written in. */
  locale: Locale;
  token?: string;
}

const emptyEpisodeReadPage: Pick<
  ListEpisodeReadsResult,
  "nextToken" | "previousToken" | "reads"
> = {
  nextToken: "",
  previousToken: "",
  reads: [],
};

type RawEpisodeRead = Pick<MyEpisodeRead, "episode" | "readAt" | "series">;

type RawRecentSeries = Pick<RecentSeries, "episode" | "position" | "series">;

const mapHistoryEntry = ({
  episode,
  series,
}: Pick<RawEpisodeRead, "episode" | "series">): ReadingHistoryEntry => ({
  episode: {
    id: episode?.id ?? "",
    orderIndex: episode?.orderIndex ?? 0,
    publicId: episode?.publicId ?? "",
    title: episode?.title ?? "",
  },
  eyeCatchImageVariants: toEpisodeRowEyeCatchImageVariants(episode, series),
  series: withRestrictedAgeRating(
    {
      publicId: series?.publicId ?? "",
      title: series?.title ?? "",
    },
    series?.ageRating
  ),
});

const mapEpisodeRead = (read: RawEpisodeRead): EpisodeReadItem => ({
  ...mapHistoryEntry(read),
  readAt: read.readAt ?? "",
});

/**
 * The API offers an episode for every series the reader is in the middle of,
 * and only a saved position says they opened it. The next episode after one
 * they finished comes without a position, and so does an episode whose body
 * they can no longer open.
 */
const mapEpisodeInProgress = (item: RawRecentSeries): EpisodeInProgressItem[] =>
  item.position
    ? [
        {
          ...mapHistoryEntry(item),
          pageCount: item.position.pageCount,
          pageNumber: item.position.pageIndex + 1,
        },
      ]
    : [];

/**
 * One page of the signed-in reader's reading history, most recently finished
 * first.
 *
 * Uncached, unlike the purchases list beside it on `/my`. What changes this
 * answer is the beacon the viewer sends when a reader reaches the last page, so
 * a reader who finishes an episode and opens this page has no Server Action in
 * between that could drop a stored entry; a reused one would keep telling them
 * they have read nothing.
 *
 * A session the API rejects is reported as `requiresSignIn` rather than as an
 * empty history, because the two are different answers and only one of them is
 * this reader's own: the page sends them to sign in again instead of showing
 * the empty state to someone who has read plenty.
 */
export const listMyEpisodeReads = async (
  tenantId: string,
  input: ListEpisodeReadsInput
): Promise<ListEpisodeReadsResult> => {
  const { locale } = input;

  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return {
      ...emptyEpisodeReadPage,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.episodeRead.listMyEpisodeReads(
      {
        locale,
        limit: input.limit ?? defaultEpisodeReadsPageSize,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: input.token ?? "",
      },
      buildSessionHeaders(accessToken)
    );

    return {
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
      reads: (response.reads ?? []).map(mapEpisodeRead),
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      ...emptyEpisodeReadPage,
      message: rpcErrorMessage(error, t("storefront.my.history_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isRpcError(error, Code.Unauthenticated),
    };
  }
};

/**
 * The episodes the signed-in reader opened and has not finished, the most
 * recently read series first and one episode a series: the one they were last
 * reading, which is also the one Home and the series page offer to continue.
 *
 * Uncached for the reason {@link listMyEpisodeReads} is. A rejected session is
 * an empty list, because that read reports it for the section they share.
 */
export const listMyEpisodesInProgress = async (
  tenantId: string,
  input: Pick<ListEpisodeReadsInput, "locale">
): Promise<ListEpisodesInProgressResult> => {
  const { locale } = input;
  const accessToken = await resolveAccessToken();

  if (!accessToken) {
    return { episodes: [], ok: true };
  }

  try {
    const response = await apiClient.episodeRead.listMyRecentSeries(
      {
        locale,
        limit: recentSeriesPageSize,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: "",
      },
      buildSessionHeaders(accessToken)
    );

    return {
      episodes: (response.series ?? []).flatMap(mapEpisodeInProgress),
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (isRpcError(error, Code.Unauthenticated)) {
      return { episodes: [], ok: true };
    }

    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("storefront.top.continue_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};

export type ChangeReadingHistoryResult =
  | { ok: true }
  | { message: string; ok: false };

export interface ClearMyReadingHistoryInput {
  /** UI locale the failure wording is written in. */
  locale: Locale;
  tenantId: string;
}

export interface DeleteMyReadingHistoryEntryInput extends ClearMyReadingHistoryInput {
  episodeId: string;
}

/**
 * Take one episode out of the signed-in reader's history. The saved page goes
 * with the finished read, so the episode also leaves Home's series to continue
 * and the marks on its series page.
 *
 * A rejected session, and an agreement the reader owes the tenant's terms, are
 * thrown: the Action sends both to another screen through
 * `withPublicSessionReauth`.
 */
export const deleteMyReadingHistoryEntry = async ({
  episodeId,
  locale,
  tenantId,
}: DeleteMyReadingHistoryEntryInput): Promise<ChangeReadingHistoryResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.episodeRead.deleteMyReadingHistoryEntry(
      { episodeId, tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return { ok: true };
  } catch (error) {
    if (
      isUnauthenticatedRpcError(error) ||
      isLegalPageAgreementRequiredRpcError(error)
    ) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.my.history_remove_failed"),
        {
          locale,
        }
      ),
      ok: false,
    };
  }
};

/** What {@link deleteMyReadingHistoryEntry} does, for every episode at once. */
export const clearMyReadingHistory = async ({
  locale,
  tenantId,
}: ClearMyReadingHistoryInput): Promise<ChangeReadingHistoryResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.episodeRead.clearMyReadingHistory(
      { tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return { ok: true };
  } catch (error) {
    if (
      isUnauthenticatedRpcError(error) ||
      isLegalPageAgreementRequiredRpcError(error)
    ) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("storefront.my.history_clear_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};
