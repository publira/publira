import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isMissingResourceRpcError,
  isUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { CommentReportReason } from "@publira/api-client/public/comment";
import { ClientSurface } from "@publira/api-client/public/types";
import type {
  EpisodeComment,
  MyEpisodeComment,
} from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import { parseInstant } from "@publira/utils";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { toAccountIcon } from "./account-icon";
import { apiClient, buildSessionHeaders } from "./api-client";
import type { AccountIcon } from "./auth";
import { getMessagesFor } from "./messages";
import { localizedReadFailure } from "./read-failure";
import { resolveAccessToken } from "./session";

/** Rows one comment page asks the API for. The server caps this at 100. */
const COMMENT_PAGE_SIZE = 20;

/**
 * How many of the viewer's own comments are read alongside a public page.
 *
 * These are the ones the public list cannot carry — awaiting approval, or
 * removed — so a reader has a handful of them on an episode at most. Reading
 * the server's maximum in one request is what lets them be placed by date
 * among the public rows instead of being paged on their own.
 */
const OWN_COMMENT_PAGE_SIZE = 100;

/**
 * One comment as the section renders it, whoever wrote it.
 *
 * `awaitingApproval` is true only for a comment nobody but its author can read
 * yet. It is deliberately **not** a removal flag: a comment staff took down
 * keeps whatever value it had, because its author is never told (see
 * `proto/publira/v1/comment.proto`).
 */
export interface EpisodeCommentItem {
  /** The author's icon as their account shows it now, or `null` for none. */
  authorIcon: AccountIcon | null;
  /** Empty on the viewer's own rows the public list does not carry. */
  authorPublicId: string;
  authorName: string;
  awaitingApproval: boolean;
  body: string;
  createdAt: string;
  /**
   * The name this episode credits the author as, and empty on every comment
   * whose author it does not credit. The server decides it per episode, so the
   * same account reads as a creator on their own work and as a reader anywhere
   * else.
   */
  creatorName: string;
  /**
   * The public ID of the creator {@link creatorName} names, which the
   * storefront's creator page resolves; empty exactly when `creatorName` is.
   */
  creatorPublicId: string;
  id: string;
}

/**
 * The name a comment is shown under: the credited name for a creator, because
 * that is the name a reader knows the work by, and the account's otherwise.
 */
export const episodeCommentDisplayName = (
  comment: Pick<EpisodeCommentItem, "authorName" | "creatorName">
): string => comment.creatorName || comment.authorName;

export interface EpisodeCommentPage {
  comments: EpisodeCommentItem[];
  nextToken: string;
  previousToken: string;
}

export interface ListEpisodeCommentsInput {
  episodeId: string;
  /** Keys the tag the API drops this list's cache entry by. */
  episodePublicId: string;
  /** UI locale the failure wording belongs to, and part of the cache key. */
  locale: Locale;
  token?: string;
}

/** The viewer as their own comments are rendered under. */
export interface OwnCommentAuthor {
  icon: AccountIcon | null;
  name: string;
  publicId: string;
}

const emptyPage: EpisodeCommentPage = {
  comments: [],
  nextToken: "",
  previousToken: "",
};

/** The generated `EpisodeComment` fields {@link toPublicComment} reads. */
type RawEpisodeComment = Pick<
  EpisodeComment,
  | "authorIconImageVariants"
  | "authorName"
  | "authorPublicId"
  | "body"
  | "createdAt"
  | "creator"
  | "id"
>;

/** The generated `MyEpisodeComment` fields {@link toOwnComment} reads. */
type RawMyEpisodeComment = Pick<
  MyEpisodeComment,
  "awaitingApproval" | "body" | "createdAt" | "creator" | "id"
>;

/**
 * A published comment as every list of them renders it: the episode's own and
 * the one an Author reads of all their episodes.
 */
export const toPublicComment = (
  comment: RawEpisodeComment
): EpisodeCommentItem => ({
  authorIcon: toAccountIcon(comment.authorIconImageVariants ?? []),
  authorName: comment.authorName ?? "",
  authorPublicId: comment.authorPublicId ?? "",
  awaitingApproval: false,
  body: comment.body ?? "",
  createdAt: comment.createdAt ?? "",
  creatorName: comment.creator?.name ?? "",
  creatorPublicId: comment.creator?.publicId ?? "",
  id: comment.id ?? "",
});

/**
 * The viewer's own comment, given the author the message leaves out: it is the
 * caller, so the API does not repeat their name or icon back to them.
 */
const toOwnComment = (
  comment: RawMyEpisodeComment,
  author: OwnCommentAuthor
): EpisodeCommentItem => ({
  authorIcon: author.icon,
  authorName: author.name,
  authorPublicId: author.publicId,
  awaitingApproval: comment.awaitingApproval === true,
  body: comment.body ?? "",
  createdAt: comment.createdAt ?? "",
  creatorName: comment.creator?.name ?? "",
  creatorPublicId: comment.creator?.publicId ?? "",
  id: comment.id ?? "",
});

/**
 * The cached public comment list of one episode. Posting and withdrawing both
 * change what it answers, so the Actions behind those controls drop it.
 *
 * The viewer's own comments are read uncached and carry no tag: nothing holds
 * them, so there is nothing to invalidate.
 */
export const episodeCommentsCacheTag = (
  tenantId: string,
  episodePublicId: string
): string =>
  `tenant:${tenantId.trim()}:episode:${episodePublicId.trim()}:comments`;

/**
 * One page of the episode's published comments, newest first.
 *
 * Public and identical for every reader, which is what lets it be cached: a
 * comment in any other state reaches its author through
 * {@link listMyEpisodeComments} instead, so no viewer's pending or removed row
 * can enter a shared entry.
 *
 * A missing episode answers with an empty page rather than a failure. The page
 * around this section resolves the episode itself and has already answered
 * `notFound()` by the time that could matter.
 */
export const listEpisodeComments = async (
  tenantId: string,
  input: ListEpisodeCommentsInput
): Promise<CachedReadResult<EpisodeCommentPage>> => {
  "use cache";
  cacheTag(episodeCommentsCacheTag(tenantId, input.episodePublicId));

  try {
    const response = await apiClient.comment.listEpisodeComments({
      episodeId: input.episodeId,
      limit: COMMENT_PAGE_SIZE,
      surface: ClientSurface.WEB,
      tenant: { tenantId },
      token: input.token ?? "",
    });

    return {
      ok: true,
      value: {
        comments: (response.comments ?? []).map(toPublicComment),
        nextToken: response.nextToken ?? "",
        previousToken: response.previousToken ?? "",
      },
    };
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: emptyPage };
    }

    const t = await getMessagesFor(input.locale);

    return localizedReadFailure<EpisodeCommentPage>(
      error,
      input.locale,
      t("storefront.episode.comments.list_failed")
    );
  }
};

export interface ListMyEpisodeCommentsInput extends ListEpisodeCommentsInput {
  /** The viewer, so their own rows can carry the author the message omits. */
  author: OwnCommentAuthor;
}

/**
 * The viewer's own comments on this episode that the public list omits.
 *
 * Deliberately **uncached**, where the public list above is cached for
 * everyone. These rows belong to one reader — a comment awaiting approval, or
 * one staff removed — and the only way to be sure none of them ever reaches
 * another reader is for no cache entry to hold them at all. The section calls
 * this inside its own `<Suspense>`, so the request it makes dynamic is that
 * boundary rather than the episode page.
 */
export const listMyEpisodeComments = async (
  tenantId: string,
  input: ListMyEpisodeCommentsInput
): Promise<CachedReadResult<EpisodeCommentItem[]>> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    // Not a failure: a reader without a session has no comments of their own,
    // and the section renders the sign-in prompt rather than a message.
    return { ok: true, value: [] };
  }

  try {
    const response = await apiClient.comment.listMyEpisodeComments(
      {
        episodeId: input.episodeId,
        limit: OWN_COMMENT_PAGE_SIZE,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: "",
      },
      buildSessionHeaders(accessToken)
    );

    return {
      ok: true,
      value: (response.comments ?? []).map((comment) =>
        toOwnComment(comment, input.author)
      ),
    };
  } catch (error) {
    // A session the API rejected leaves the reader with no comments of their
    // own rather than with a message: the surrounding section already resolved
    // the viewer, so it is showing the sign-in prompt for the same reason.
    if (isMissingResourceRpcError(error) || isUnauthenticatedRpcError(error)) {
      return { ok: true, value: [] };
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.episode.comments.own_failed"),
        {
          locale: input.locale,
        }
      ),
      ok: false,
    };
  }
};

/**
 * Newest first by absolute time, the order both lists already arrive in.
 * Unparseable timestamps sort last rather than silently becoming the epoch,
 * and the id breaks a tie so the merged order is stable.
 */
const compareNewestFirst = (
  left: EpisodeCommentItem,
  right: EpisodeCommentItem
): number => {
  const leftAt = parseInstant(left.createdAt);
  const rightAt = parseInstant(right.createdAt);

  if (leftAt && rightAt) {
    const byTime = Temporal.Instant.compare(rightAt, leftAt);

    if (byTime !== 0) {
      return byTime;
    }

    return right.id.localeCompare(left.id);
  }

  if (leftAt) {
    return -1;
  }

  if (rightAt) {
    return 1;
  }

  return right.id.localeCompare(left.id);
};

/**
 * True while `createdAt` falls inside the stretch of time the public page
 * covers.
 *
 * A page's own rows define that stretch: its newest row is the upper bound
 * whenever an earlier page exists, and its oldest row the lower bound whenever
 * a later one does. Either bound is open on the outermost page, which is what
 * puts a brand new comment of the viewer's on the first page. Without this the
 * same private row would be repeated on every page, and repetition is exactly
 * the kind of marker a removed comment must not acquire.
 */
const withinPageWindow = (
  createdAt: string,
  bounds: { newest?: string; oldest?: string }
): boolean => {
  const at = parseInstant(createdAt);

  if (!at) {
    return false;
  }

  const newest = bounds.newest ? parseInstant(bounds.newest) : null;

  if (newest && Temporal.Instant.compare(at, newest) > 0) {
    return false;
  }

  const oldest = bounds.oldest ? parseInstant(bounds.oldest) : null;

  return !(oldest && Temporal.Instant.compare(at, oldest) < 0);
};

/**
 * Fold the viewer's own comments into the public page they belong on, in date
 * order.
 *
 * Placing them by date is the whole point: a comment staff removed has to read
 * exactly as it did before, so it cannot be pinned to the top, badged, or
 * moved into a list of its own.
 *
 * A page with no public rows takes the own comments only when it is the one
 * and only page. A `?token=` that lands past the end of the list has no window
 * to place anything in, and showing the reader's own comments there would make
 * that empty page look like a page of theirs.
 *
 * The two lists are disjoint at the API — the caller's list carries only what
 * the public one omits — but the public half is cached and the private half is
 * not. In the moment between staff removing a published comment and the cached
 * page catching up, its author holds both copies of it, and rendering the row
 * twice is exactly the kind of change a removal is not allowed to make to it.
 * The public row wins, because it is the one the author was already reading.
 */
export const mergeOwnEpisodeComments = (
  page: EpisodeCommentPage,
  ownComments: EpisodeCommentItem[]
): EpisodeCommentItem[] => {
  if (ownComments.length === 0) {
    return page.comments;
  }

  const published = new Set(page.comments.map((comment) => comment.id));

  const unpublished = ownComments.filter(
    (comment) => !published.has(comment.id)
  );

  if (unpublished.length === 0) {
    return page.comments;
  }

  if (page.comments.length === 0) {
    if (page.nextToken || page.previousToken) {
      return page.comments;
    }

    return unpublished.toSorted(compareNewestFirst);
  }

  const bounds = {
    newest: page.previousToken ? page.comments[0]?.createdAt : undefined,
    oldest: page.nextToken ? page.comments.at(-1)?.createdAt : undefined,
  };

  const placed = unpublished.filter((comment) =>
    withinPageWindow(comment.createdAt, bounds)
  );

  return [...page.comments, ...placed].toSorted(compareNewestFirst);
};

export interface PostEpisodeCommentInput {
  body: string;
  episodeId: string;
  locale: Locale;
  tenantId: string;
}

export type PostEpisodeCommentResult =
  | { awaitingApproval: boolean; ok: true }
  | { message: string; ok: false };

/**
 * Post one comment as the signed-in reader.
 *
 * `awaitingApproval` is what the caller tells the reader afterwards: under
 * `approval_required` the comment is stored but nobody else can read it yet.
 */
export const postEpisodeComment = async (
  input: PostEpisodeCommentInput
): Promise<PostEpisodeCommentResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    // The Action resolves the session before calling this, so an empty token
    // here means it expired in between; the caller sends the reader to sign in.
    return {
      message: t("storefront.episode.comments.post_failed"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.comment.postEpisodeComment(
      {
        body: input.body,
        episodeId: input.episodeId,
        surface: ClientSurface.WEB,
        tenant: { tenantId: input.tenantId },
      },
      buildSessionHeaders(accessToken)
    );

    return {
      awaitingApproval: response.comment?.awaitingApproval === true,
      ok: true,
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.episode.comments.post_failed"),
        {
          locale: input.locale,
          // The one conflict this RPC answers is the reader repeating a body
          // inside the duplicate comment window. The shared wording asks them
          // to change the values, and what they need to hear is that the
          // comment is already there and that the same text can wait.
          overrides: {
            conflict: t("storefront.episode.comments.errors.post_duplicate"),
          },
        }
      ),
      ok: false,
    };
  }
};

export interface WithdrawEpisodeCommentInput {
  commentId: string;
  locale: Locale;
  tenantId: string;
}

export type WithdrawEpisodeCommentResult =
  | { message: string; ok: false }
  | { ok: true };

/**
 * Take one of the reader's own comments down. It leaves every list, the
 * author's own included.
 */
export const withdrawEpisodeComment = async (
  input: WithdrawEpisodeCommentInput
): Promise<WithdrawEpisodeCommentResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return {
      message: t("storefront.episode.comments.delete_failed"),
      ok: false,
    };
  }

  try {
    await apiClient.comment.withdrawEpisodeComment(
      {
        commentId: input.commentId,
        tenant: { tenantId: input.tenantId },
      },
      buildSessionHeaders(accessToken)
    );

    return { ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.episode.comments.delete_failed"),
        { locale: input.locale }
      ),
      ok: false,
    };
  }
};

/**
 * Why a reader says a comment breaks the rules. The stored
 * `episode_comment_reports.reason` values rather than the generated enum, so
 * the chooser, the `FormData` it submits, the Action's schema, and the catalog
 * keys naming each option are all the same four strings; `reportReasonCodes`
 * is where they become the wire enum.
 */
export type EpisodeCommentReportReason = "abuse" | "other" | "spam" | "spoiler";

/** The order the chooser offers, ending with the one that needs a sentence. */
export const EPISODE_COMMENT_REPORT_REASONS = [
  "spam",
  "abuse",
  "spoiler",
  "other",
] as const satisfies readonly EpisodeCommentReportReason[];

/**
 * The stored reason as the wire enum. The record is exhaustive by its type, so
 * adding a reason to `EpisodeCommentReportReason` without wiring it here is a
 * type error rather than a report the server answers `invalid_argument` for.
 */
const reportReasonCodes: Record<
  EpisodeCommentReportReason,
  CommentReportReason
> = {
  abuse: CommentReportReason.ABUSE,
  other: CommentReportReason.OTHER,
  spam: CommentReportReason.SPAM,
  spoiler: CommentReportReason.SPOILER,
};

export interface ReportEpisodeCommentInput {
  commentId: string;
  locale: Locale;
  /** The reporter's own sentence. Optional; blank is stored as no note. */
  note: string;
  reason: EpisodeCommentReportReason;
  tenantId: string;
}

export type ReportEpisodeCommentResult =
  | { message: string; ok: false }
  | { ok: true };

/**
 * Flag one comment as breaking the rules, as the signed-in reader.
 *
 * The result says only whether the report was accepted. A reader who has
 * already reported this comment is answered the same way as one whose report
 * was the first, because what the platform has since done about that earlier
 * report — including removing the comment — is not something a second
 * submission may reveal.
 */
export const reportEpisodeComment = async (
  input: ReportEpisodeCommentInput
): Promise<ReportEpisodeCommentResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return {
      message: t("storefront.episode.comments.report_failed"),
      ok: false,
    };
  }

  try {
    await apiClient.comment.reportEpisodeComment(
      {
        commentId: input.commentId,
        note: input.note,
        reason: reportReasonCodes[input.reason],
        surface: ClientSurface.WEB,
        tenant: { tenantId: input.tenantId },
      },
      buildSessionHeaders(accessToken)
    );

    return { ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.episode.comments.report_failed"),
        { locale: input.locale }
      ),
      ok: false,
    };
  }
};
