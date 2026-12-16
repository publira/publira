import { CommentReportReason as RpcCommentReportReason } from "@publira/api-client/admin/types";
import type {
  AdminComment,
  CommentReport,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isMissingResourceRpcError,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import {
  COMMENT_REPORT_STATUSES,
  COMMENT_STATUSES,
} from "../app/[tenant_id]/[locale]/(protected)/comments/comment-types";
import type {
  CommentCreator,
  CommentHiddenReason,
  CommentItem,
  CommentReportItem,
  CommentReportReason,
  CommentReportResolution,
  CommentReportStatus,
  CommentStatus,
  CountPendingCommentsResult,
  ListCommentReportsResult,
  ListCommentsResult,
} from "../app/[tenant_id]/[locale]/(protected)/comments/comment-types";
import {
  isUnauthenticatedError,
  rethrowUnauthenticatedRpcError,
} from "./admin-auth-shared";
import { apiClient, withSessionHeaders } from "./api";
import type { CursorPageOptions } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { getMessagesFor } from "./messages";
import { toReaderIconImage } from "./reader-icon";
import { getAccessToken } from "./session";

/*
 * Neither read here is cached, unlike most of this console's.
 *
 * The moderation queue is filled from outside the console: a reader posting a
 * comment on the storefront is what puts work into it, and nothing on that
 * path can drop a cache entry web-admin holds. A cached queue would go stale
 * for as long as its entry lives, which is exactly the interval in which a
 * moderator is meant to notice the new work. The audit log is uncached for the
 * same reason, and the moderation Actions call `refresh()` rather than
 * `updateTag()` because there is no entry to invalidate.
 */

/**
 * The wording each moderation action falls back to when the RPC error has no
 * shared category of its own.
 */
const actionErrorMessage = async (
  action: CommentModerationAction,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (action) {
    case "approve": {
      return t("admin.comments.approve_failed");
    }

    case "hide": {
      return t("admin.comments.hide_failed");
    }

    case "restore": {
      return t("admin.comments.restore_failed");
    }

    default: {
      return t("admin.comments.purge_failed");
    }
  }
};

const commentStatuses: ReadonlySet<string> = new Set(COMMENT_STATUSES);

/**
 * The stored state, or `pending` for a value this build does not know.
 *
 * A comment whose state cannot be read is still work waiting to be looked at,
 * so it belongs in the queue rather than silently in the published list.
 */
const isCommentStatus = (raw: string): raw is CommentStatus =>
  commentStatuses.has(raw);

const toCommentStatus = (raw: string): CommentStatus =>
  isCommentStatus(raw) ? raw : "pending";

const toHiddenReason = (raw: string): CommentHiddenReason => {
  if (raw === "staff" || raw === "auto_reports") {
    return raw;
  }

  return "unknown";
};

/** The generated `AdminComment` fields {@link mapComment} reads. */
type RawComment = Pick<
  AdminComment,
  | "authorIconImageVariants"
  | "authorIsStaff"
  | "authorName"
  | "authorPublicId"
  | "body"
  | "createdAt"
  | "creator"
  | "episodePublicId"
  | "episodeTitle"
  | "hiddenAt"
  | "hiddenReason"
  | "id"
  | "openReportCount"
  | "publishedAt"
  | "purgeDueAt"
  | "seriesPublicId"
  | "seriesTitle"
  | "status"
  | "withdrawnAt"
>;

/** The generated `CommentReport` fields {@link mapCommentReport} reads. */
type RawCommentReport = Pick<
  CommentReport,
  | "comment"
  | "commentReportReason"
  | "createdAt"
  | "note"
  | "reason"
  | "reportId"
  | "reporterName"
  | "reporterPublicId"
  | "resolvedAt"
  | "status"
>;

const commentReportStatuses: ReadonlySet<string> = new Set(
  COMMENT_REPORT_STATUSES
);

/**
 * The stored state, or `open` for a value this build does not know.
 *
 * A report whose state cannot be read is still work waiting to be looked at,
 * so it belongs in the queue rather than silently among the decided ones.
 */
const isCommentReportStatus = (raw: string): raw is CommentReportStatus =>
  commentReportStatuses.has(raw);

const toCommentReportStatus = (raw: string): CommentReportStatus =>
  isCommentReportStatus(raw) ? raw : "open";

const commentReportReasons: Partial<
  Record<RpcCommentReportReason, CommentReportReason>
> = {
  [RpcCommentReportReason.SPAM]: "spam",
  [RpcCommentReportReason.ABUSE]: "abuse",
  [RpcCommentReportReason.SPOILER]: "spoiler",
  [RpcCommentReportReason.OTHER]: "other",
};

const toCommentReportReason = ({
  commentReportReason,
  reason,
}: Pick<
  RawCommentReport,
  "commentReportReason" | "reason"
>): CommentReportReason => {
  const known = commentReportReasons[commentReportReason];

  if (known) {
    return known;
  }

  // A server of v0.9.0 or earlier sends only the reason's name.
  if (
    reason === "spam" ||
    reason === "abuse" ||
    reason === "spoiler" ||
    reason === "other"
  ) {
    return reason;
  }

  return "unknown";
};

/** An unset `creator` is every comment no credited creator wrote. */
const toCommentCreator = (
  creator: RawComment["creator"]
): CommentCreator | null =>
  creator
    ? { name: creator.name ?? "", publicId: creator.publicId ?? "" }
    : null;

const mapComment = (item: RawComment): CommentItem => ({
  authorIcon: toReaderIconImage(item.authorIconImageVariants ?? []),
  authorIsStaff: item.authorIsStaff ?? false,
  authorName: item.authorName ?? "",
  authorPublicId: item.authorPublicId ?? "",
  body: item.body ?? "",
  createdAt: item.createdAt ?? "",
  creator: toCommentCreator(item.creator),
  episodePublicId: item.episodePublicId ?? "",
  episodeTitle: item.episodeTitle ?? "",
  hiddenAt: item.hiddenAt ?? "",
  hiddenReason: toHiddenReason(item.hiddenReason ?? ""),
  id: item.id ?? "",
  openReportCount: item.openReportCount ?? 0,
  publishedAt: item.publishedAt ?? "",
  purgeDueAt: item.purgeDueAt ?? "",
  seriesPublicId: item.seriesPublicId ?? "",
  seriesTitle: item.seriesTitle ?? "",
  status: toCommentStatus(item.status ?? ""),
  withdrawnAt: item.withdrawnAt ?? "",
});

/**
 * What a report shows for a response that carried no comment with it.
 *
 * The queue query joins the comment in, so this stands in for a response that
 * changed under this build rather than for a state the API produces: the row
 * still names the report and its decision still goes through, and the text is
 * missing rather than the whole queue.
 */
const missingReportedComment: CommentItem = {
  authorIcon: null,
  authorIsStaff: false,
  authorName: "",
  authorPublicId: "",
  body: "",
  createdAt: "",
  creator: null,
  episodePublicId: "",
  episodeTitle: "",
  hiddenAt: "",
  hiddenReason: "unknown",
  id: "",
  openReportCount: 0,
  publishedAt: "",
  purgeDueAt: "",
  seriesPublicId: "",
  seriesTitle: "",
  status: "pending",
  withdrawnAt: "",
};

const mapCommentReport = (item: RawCommentReport): CommentReportItem => ({
  comment: item.comment ? mapComment(item.comment) : missingReportedComment,
  createdAt: item.createdAt ?? "",
  note: item.note ?? "",
  reason: toCommentReportReason(item),
  reportId: item.reportId ?? "",
  reporterName: item.reporterName ?? "",
  reporterPublicId: item.reporterPublicId ?? "",
  resolvedAt: item.resolvedAt ?? "",
  status: toCommentReportStatus(item.status ?? ""),
});

/**
 * The filters ListComments takes. Each entity is named by its primary key,
 * and by its `public_id` twin as well while the previous release's server,
 * which reads only the twin, may answer.
 */
export interface ListCommentsFilters extends CursorPageOptions {
  /** Only the comments one reader wrote. */
  authorId?: string;
  authorPublicId?: string;
  episodeId?: string;
  episodePublicId?: string;
  seriesId?: string;
  seriesPublicId?: string;
  /** Empty lists every state, which is the whole history in one list. */
  status?: string;
}

/**
 * One page of the tenant's comments for moderation, newest first.
 *
 * Withdrawn comments are in it. The author's own deletion takes the comment
 * away from every reader, but staff keep reading it until the retention purge
 * removes it, so a dispute raised before the deletion can still be settled.
 */
export const listComments = async (
  tenantId: string,
  locale: Locale,
  filters: ListCommentsFilters = {}
): Promise<ListCommentsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      ...emptyCursorPageTokens,
      comments: [],
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.comments.listComments(
      {
        ...cursorPageRequest(filters),
        authorId: filters.authorId?.trim() ?? "",
        authorPublicId: filters.authorPublicId?.trim() ?? "",
        episodeId: filters.episodeId?.trim() ?? "",
        episodePublicId: filters.episodePublicId?.trim() ?? "",
        seriesId: filters.seriesId?.trim() ?? "",
        seriesPublicId: filters.seriesPublicId?.trim() ?? "",
        status: filters.status?.trim() ?? "",
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      comments: (response.comments ?? []).map((item) => mapComment(item)),
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      ...emptyCursorPageTokens,
      comments: [],
      message: rpcErrorMessage(error, t("admin.comments.list_failed"), {
        locale,
      }),
      ok: false,
      rejectedToken:
        Boolean(filters.token) && isRpcError(error, Code.InvalidArgument),
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

export interface ListCommentReportsFilters extends CursorPageOptions {
  /** Empty lists every state, decided reports included. */
  status?: string;
}

/**
 * One page of the tenant's comment reports, newest first.
 *
 * One entry per report rather than per reported comment: a report is what
 * staff decide on, so a comment several readers reported is in the queue once
 * per report, each carrying the reason and the sentence that reader wrote.
 */
export const listCommentReports = async (
  tenantId: string,
  locale: Locale,
  filters: ListCommentReportsFilters = {}
): Promise<ListCommentReportsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      reports: [],
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.comments.listCommentReports(
      {
        ...cursorPageRequest(filters),
        status: filters.status?.trim() ?? "",
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      reports: (response.reports ?? []).map((item) => mapCommentReport(item)),
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      ...emptyCursorPageTokens,
      message: rpcErrorMessage(error, t("admin.comments.reports.list_failed"), {
        locale,
      }),
      ok: false,
      reports: [],
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

export interface ResolveCommentReportInput {
  /** Recorded on the audit log row. Optional, as it is for an approval. */
  reason: string;
  reportId: string;
  resolution: CommentReportResolution;
  tenantId: string;
}

/**
 * Decide one report, either way.
 *
 * It leaves the comment where it is: agreeing with a report is not the same
 * act as removing what it is about, so a moderator who wants both presses
 * Remove as well.
 */
export const resolveCommentReport = async (
  input: ResolveCommentReportInput,
  locale: Locale
): Promise<ModerateCommentResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      moved: false,
      ok: false,
    };
  }

  try {
    await apiClient.comments.resolveCommentReport(
      {
        reason: input.reason,
        reportId: input.reportId,
        resolution: input.resolution,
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
        t("admin.comments.reports.resolve_failed"),
        {
          locale,
          // The report was decided between the queue being rendered and the
          // button being pressed — another moderator got there first.
          overrides: {
            precondition: t("admin.comments.reports.already_decided"),
          },
        }
      ),
      moved:
        isRpcError(error, Code.FailedPrecondition) ||
        isMissingResourceRpcError(error),
      ok: false,
    };
  }
};

/**
 * Size of the approval queue, for the badge on the navigation entry.
 *
 * A classified failure is a navigation with no badge, not a console that fails
 * to render: the count is chrome, and the moderation screen is where an
 * operator finds out what is actually wrong.
 */
export const countPendingComments = async (
  tenantId: string,
  locale: Locale
): Promise<CountPendingCommentsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      pendingCount: 0,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.comments.countPendingComments(
      { tenant: { tenantId } },
      withSessionHeaders(sessionId)
    );

    return { ok: true, pendingCount: response.pendingCount ?? 0 };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.comments.count_failed"), {
        locale,
      }),
      ok: false,
      pendingCount: 0,
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

export type CommentModerationAction = "approve" | "hide" | "purge" | "restore";

export interface ModerateCommentInput {
  action: CommentModerationAction;
  commentId: string;
  /** Recorded on the audit log row. Required for a purge, optional otherwise. */
  reason: string;
  tenantId: string;
}

export type ModerateCommentResult =
  | {
      message: string;
      /**
       * The comment or the report is no longer in the state the screen showed
       * it in: `failed_precondition` when another moderator moved or decided
       * it first, a missing resource when it was purged since. The Action
       * re-renders the route on this refusal as it does on a success, so the
       * row stops offering a decision that can only be refused again.
       */
      moved: boolean;
      ok: false;
    }
  | { ok: true };

const callModeration = async (
  input: ModerateCommentInput,
  sessionId: string
): Promise<void> => {
  const request = {
    commentId: input.commentId,
    reason: input.reason,
    tenant: { tenantId: input.tenantId },
  };

  const headers = withSessionHeaders(sessionId);

  switch (input.action) {
    case "approve": {
      await apiClient.comments.approveComment(request, headers);

      return;
    }

    case "hide": {
      await apiClient.comments.hideComment(request, headers);

      return;
    }

    case "restore": {
      await apiClient.comments.restoreComment(request, headers);

      return;
    }

    default: {
      await apiClient.comments.purgeComment(request, headers);
    }
  }
};

/**
 * Apply one moderation action to one comment.
 *
 * The four transitions share this entry point because they differ only in
 * which RPC they call: each takes the same comment and the same reason, and
 * each fails the same two ways — a rejected session, which leaves as a throw
 * so the Action can send the operator to sign in, and a state the comment is
 * no longer in, which comes back `moved` so the Action re-renders the row.
 */
export const moderateComment = async (
  input: ModerateCommentInput,
  locale: Locale
): Promise<ModerateCommentResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      moved: false,
      ok: false,
    };
  }

  try {
    await callModeration(input, sessionId);

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        await actionErrorMessage(input.action, locale),
        {
          locale,
          // The comment moved between the screen being rendered and the button
          // being pressed — another moderator got there first.
          overrides: {
            precondition: t("admin.comments.already_moved"),
          },
        }
      ),
      moved:
        isRpcError(error, Code.FailedPrecondition) ||
        isMissingResourceRpcError(error),
      ok: false,
    };
  }
};
