"use server";

import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { refresh } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { moderateComment } from "#lib/comment";
import type { CommentModerationAction } from "#lib/comment";
import { assertSameOrigin } from "#lib/csrf";
import { optionalTrimmedString, requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

import { COMMENT_REASON_MAX_LENGTH } from "./comment-shared";
import type { CommentModerationState } from "./comment-shared";

/**
 * The reason is stored on the audit log row, which is where a tenant reads
 * back why a comment was removed when it owes its author a statement of
 * reasons. It is optional here and required by {@link purgeCommentAction}: a
 * purged row leaves nothing behind but that entry.
 */
const moderationSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    commentId: requiredRecordId(t("admin.comments.validation.target_missing")),
    reason: optionalTrimmedString(
      COMMENT_REASON_MAX_LENGTH,
      t("admin.comments.validation.reason_too_long", {
        count: COMMENT_REASON_MAX_LENGTH,
      })
    ),
  });
};

const moderationFormFields = {
  commentId: { kind: "value", name: "comment_id" },
  reason: "value",
} as const;

/** What the toast of a moderation that went through says. */
const moderatedMessage = async (
  action: CommentModerationAction,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (action) {
    case "approve": {
      return t("admin.comments.approved");
    }

    case "hide": {
      return t("admin.comments.hidden");
    }

    case "purge": {
      return t("admin.comments.purged");
    }

    default: {
      return t("admin.comments.restored");
    }
  }
};

/**
 * The body every moderation Action shares: authenticate the submission, read
 * the same three fields out of it, call the RPC the action names, and refresh
 * the route so the list and the navigation badge both come back updated —
 * after a refusal because the comment had already moved, as well.
 *
 * `requireReason` is the one thing that differs, and it differs because the
 * API requires it: a purge deletes the row, so the audit entry is the only
 * record left that the comment existed.
 */
const moderate = async (
  action: CommentModerationAction,
  formData: FormData,
  options: { requireReason?: boolean } = {}
): Promise<CommentModerationState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    moderationSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, moderationFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  if (options.requireReason === true && parsed.data.reason === "") {
    return {
      message: t("admin.comments.validation.reason_required"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    moderateComment(
      {
        action,
        tenantId,
        commentId: parsed.data.commentId,
        reason: parsed.data.reason,
      },
      locale
    )
  );

  // Both reads are uncached (see `lib/comment.ts`), so there is no tag to
  // drop: the route is re-rendered instead, which is also what brings the
  // layout's queue badge back with the new count. A refusal because another
  // moderator moved the comment first re-renders it too, so the row shows
  // where the comment is now rather than buttons that can only fail again.
  if (result.ok || result.moved) {
    refresh();
  }

  if (!result.ok) {
    return { message: result.message, moved: result.moved, ok: false };
  }

  return { message: await moderatedMessage(action, locale), ok: true };
};

// Every exported Action is written `async` rather than as an arrow returning
// the promise `moderate` already produces: Next.js rejects an exported Server
// Action that is not an async function, at build time.
export const approveCommentAction = async (
  _prevState: CommentModerationState | null,
  formData: FormData
): Promise<CommentModerationState> => await moderate("approve", formData);

export const hideCommentAction = async (
  _prevState: CommentModerationState | null,
  formData: FormData
): Promise<CommentModerationState> => await moderate("hide", formData);

export const restoreCommentAction = async (
  _prevState: CommentModerationState | null,
  formData: FormData
): Promise<CommentModerationState> => await moderate("restore", formData);

export const purgeCommentAction = async (
  _prevState: CommentModerationState | null,
  formData: FormData
): Promise<CommentModerationState> =>
  await moderate("purge", formData, { requireReason: true });
