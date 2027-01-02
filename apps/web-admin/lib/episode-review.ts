import type {
  Episode,
  EpisodeInReview,
  EpisodeReviewRound,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { verifyAdminPageSession } from "./admin-page-session";
import {
  apiClient,
  withServiceHeaders,
  withSessionHeaders,
} from "./api-client";
import { cursorPageRequest, cursorPageTokens } from "./cursor-page";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import { tenantDashboardCacheTag } from "./dashboard";
import {
  episodeCacheTag,
  episodePublicationCacheTag,
  episodesCacheTag,
} from "./episode";
import type { EpisodeReviewStateValue } from "./episode-review-state";
import { toEpisodeReviewStateValue } from "./episode-review-state-enum";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

/** One round of an episode's review: who submitted it, and what came of it. */
export interface EpisodeReviewRoundItem {
  id: string;
  submittedAt: string;
  /** Empty for an account deleted since. */
  submittedByName: string;
  /** `in_review` while the round waits for a decision, else the decision. */
  state: EpisodeReviewStateValue;
  /** Empty while the round is in review. */
  decidedAt: string;
  /** Empty while the round is in review, and for an account deleted since. */
  decidedByName: string;
  comment: string;
}

export type ListEpisodeReviewsResult =
  | { ok: true; rounds: EpisodeReviewRoundItem[] }
  | {
      ok: false;
      message: string;
    };

/** One episode of the tenant whose open round waits for a decision. */
export interface EpisodeInReviewItem {
  seriesPublicId: string;
  seriesTitle: string;
  episodePublicId: string;
  episodeTitle: string;
  /** RFC 3339, and possibly past: an episode waits beyond its time. */
  scheduledAt: string;
  submittedAt: string;
  /**
   * Empty for a round opened by turning review on, which nobody submitted,
   * and for an account deleted since.
   */
  submittedByName: string;
  /** Whether an earlier round of it was returned. */
  returnedBefore: boolean;
}

export type ListEpisodesInReviewResult =
  | ({ ok: true; episodes: EpisodeInReviewItem[] } & CursorPageTokens)
  | { ok: false; message: string };

/** What a submission, an approval, or a return leaves of the episode. */
export type DecideEpisodeReviewResult =
  | { ok: true }
  | { ok: false; message: string };

/** The generated `EpisodeReviewRound` fields {@link mapRound} reads. */
type RawEpisodeReviewRound = Pick<
  EpisodeReviewRound,
  | "comment"
  | "decidedAt"
  | "decidedByName"
  | "id"
  | "state"
  | "submittedAt"
  | "submittedByName"
>;

/**
 * A round in a state this build does not know is left out rather than shown
 * as one waiting for a decision nobody can make.
 */
const mapRound = (
  round: RawEpisodeReviewRound
): EpisodeReviewRoundItem | undefined => {
  const state = toEpisodeReviewStateValue(round.state);

  if (!state) {
    return;
  }

  return {
    state,
    comment: round.comment ?? "",
    decidedAt: round.decidedAt ?? "",
    decidedByName: round.decidedByName ?? "",
    id: round.id,
    submittedAt: round.submittedAt ?? "",
    submittedByName: round.submittedByName ?? "",
  };
};

/**
 * Every write to an episode can open a round — a time saved, an approval
 * taken back by an edit — and every such write clears the episode tags, so the
 * rounds are filed under them rather than under a tag of their own.
 *
 * A round names the accounts that submitted and decided it, and an account is
 * renamed on the storefront, which clears no tag of the console's.
 */
const listEpisodeReviewsForTenant = async (
  input: { tenantId: string; episodeId: string },
  locale: Locale
): Promise<CachedRead<ListEpisodeReviewsResult>> => {
  "use cache";
  cacheLife("minutes");
  cacheTag(episodesCacheTag(input.tenantId));
  cacheTag(episodeCacheTag(input.tenantId, input.episodeId));
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.series.listEpisodeReviews(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withServiceHeaders()
    );

    return {
      ok: true,
      rounds: (response.rounds ?? []).flatMap((round) => {
        const mapped = mapRound(round);

        return mapped ? [mapped] : [];
      }),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.review.list_failed"),
        { locale }
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The episode's rounds of review, oldest first. */
export const listEpisodeReviews = async (input: {
  episodeId: string;
}): Promise<ListEpisodeReviewsResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(
    await listEpisodeReviewsForTenant(
      { episodeId: input.episodeId, tenantId },
      locale
    )
  );
};

/** The generated `EpisodeInReview` fields {@link mapEpisodeInReview} reads. */
type RawEpisodeInReview = Pick<
  EpisodeInReview,
  | "episodePublicId"
  | "episodeTitle"
  | "returnedRoundCount"
  | "scheduledAt"
  | "seriesPublicId"
  | "seriesTitle"
  | "submittedAt"
  | "submittedByName"
>;

const mapEpisodeInReview = (item: RawEpisodeInReview): EpisodeInReviewItem => ({
  episodePublicId: item.episodePublicId ?? "",
  episodeTitle: item.episodeTitle ?? "",
  returnedBefore: (item.returnedRoundCount ?? 0) > 0,
  scheduledAt: item.scheduledAt ?? "",
  seriesPublicId: item.seriesPublicId ?? "",
  seriesTitle: item.seriesTitle ?? "",
  submittedAt: item.submittedAt ?? "",
  submittedByName: item.submittedByName ?? "",
});

/**
 * Filed under the episode tags for the reason the rounds of one episode are,
 * and under the dashboard's, which a write that renames a series clears. It
 * names the accounts that submitted the episodes, which clear no tag when they
 * are renamed.
 */
const listEpisodesInReviewForTenant = async (
  input: Required<CursorPageOptions> & { tenantId: string },
  locale: Locale
): Promise<CachedRead<ListEpisodesInReviewResult>> => {
  "use cache";
  cacheLife("minutes");
  cacheTag(tenantDashboardCacheTag(input.tenantId));
  cacheTag(episodesCacheTag(input.tenantId));
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.series.listEpisodesInReview(
      {
        limit: input.limit,
        tenant: { tenantId: input.tenantId },
        token: input.token,
      },
      withServiceHeaders()
    );

    return {
      ok: true,
      ...cursorPageTokens(response),
      episodes: (response.episodes ?? []).map(mapEpisodeInReview),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.episodes_in_review.load_error"),
        {
          locale,
        }
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the tenant's episodes waiting for a decision, soonest
 * publication time first.
 */
export const listEpisodesInReview = async (
  options?: CursorPageOptions
): Promise<ListEpisodesInReviewResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(
    await listEpisodesInReviewForTenant(
      { ...cursorPageRequest(options), tenantId },
      locale
    )
  );
};

/**
 * The failure of a review write. A failed precondition is the episode having
 * moved on since the screen was read — submitted, decided, published, or the
 * tenant having stopped requiring review — which a reload shows.
 */
const mapReviewErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: {
      "not-found": t("admin.series.episodes.errors.episode_not_found"),
      precondition: t("admin.series.episodes.review.errors.state_changed"),
    },
  });
};

/**
 * Where the episode's latest round stands now, past the cached rounds above,
 * and `undefined` when it cannot be read. Only the wording of a save depends
 * on it, so a read that fails does not stop the save: what is wrong, a
 * rejected session included, is the save's own to report.
 */
const readLatestReviewState = async (input: {
  episodeId: string;
  tenantId: string;
}): Promise<"" | EpisodeReviewStateValue | undefined> => {
  const sessionId = await getAccessToken();

  if (!sessionId) {
    return;
  }

  try {
    const response = await apiClient.series.listEpisodeReviews(
      {
        episodeId: input.episodeId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return toEpisodeReviewStateValue(response.rounds?.at(-1)?.state);
  } catch (error) {
    console.warn("[web-admin] readLatestReviewState failed", error);
  }
};

/**
 * Runs a save and adds to its result whether it took the episode's approval
 * back. The API reopens the review of an approved episode in the save itself
 * and most of its answers do not say so, so the episode's latest round is read
 * on either side of it.
 */
export const withReviewReopened = async <T extends { ok: boolean }>(
  target: { episodeId: string; tenantId: string },
  save: () => Promise<T>
): Promise<T & { reviewReopened: boolean }> => {
  if ((await readLatestReviewState(target)) !== "approved") {
    return { ...(await save()), reviewReopened: false };
  }

  const result = await save();

  return {
    ...result,
    reviewReopened:
      result.ok && (await readLatestReviewState(target)) === "in_review",
  };
};

/** Runs one review write with the operator's session, and words its failure. */
const writeEpisodeReview = async (
  locale: Locale,
  fallback: string,
  write: (sessionId: string) => Promise<{ episode?: Episode }>
): Promise<DecideEpisodeReviewResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await write(sessionId);

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapReviewErrorToMessage(error, fallback, locale),
      ok: false,
    };
  }
};

/** Submits an episode for review again without moving its time. */
export const submitEpisodeForReview = async (
  input: { tenantId: string; episodeId: string },
  locale: Locale
): Promise<DecideEpisodeReviewResult> => {
  const t = await getMessagesFor(locale);

  return writeEpisodeReview(
    locale,
    t("admin.series.episodes.review.submit_failed"),
    (sessionId) =>
      apiClient.series.submitEpisodeForReview(
        { episodeId: input.episodeId, tenant: { tenantId: input.tenantId } },
        withSessionHeaders(sessionId)
      )
  );
};

/** Approves the open round, with an optional comment. */
export const approveEpisode = async (
  input: { tenantId: string; episodeId: string; comment: string },
  locale: Locale
): Promise<DecideEpisodeReviewResult> => {
  const t = await getMessagesFor(locale);

  return writeEpisodeReview(
    locale,
    t("admin.series.episodes.review.approve_failed"),
    (sessionId) =>
      apiClient.series.approveEpisode(
        {
          comment: input.comment,
          episodeId: input.episodeId,
          tenant: { tenantId: input.tenantId },
        },
        withSessionHeaders(sessionId)
      )
  );
};

/** Sends the open round back to whoever submitted it, saying what to fix. */
export const returnEpisode = async (
  input: { tenantId: string; episodeId: string; comment: string },
  locale: Locale
): Promise<DecideEpisodeReviewResult> => {
  const t = await getMessagesFor(locale);

  return writeEpisodeReview(
    locale,
    t("admin.series.episodes.review.return_failed"),
    (sessionId) =>
      apiClient.series.returnEpisode(
        {
          comment: input.comment,
          episodeId: input.episodeId,
          tenant: { tenantId: input.tenantId },
        },
        withSessionHeaders(sessionId)
      )
  );
};
