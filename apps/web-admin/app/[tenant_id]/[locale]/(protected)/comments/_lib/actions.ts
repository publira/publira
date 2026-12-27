"use server";

import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { refresh } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { resolveCommentReport } from "#lib/comment";
import { COMMENT_REPORT_RESOLUTIONS } from "#lib/comment-shared";
import type {
  CommentModerationState,
  CommentReportResolution,
} from "#lib/comment-shared";
import { assertSameOrigin } from "#lib/csrf";
import { optionalTrimmedString, requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import type { AdminMessageAccessor } from "#lib/messages";

/**
 * The report decision, which names a report rather than a comment: a comment
 * several readers reported is several rows in the queue, and each of them is
 * decided on its own.
 */
const reportDecisionSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    reason: optionalTrimmedString(1000),
    reportId: requiredRecordId(t("admin.comments.validation.target_missing")),
    resolution: z.enum(COMMENT_REPORT_RESOLUTIONS),
  });
};

const reportDecisionFormFields = {
  reason: "value",
  reportId: { kind: "value", name: "report_id" },
  resolution: "value",
} as const;

/** What the toast of a decision that went through says. */
const decidedMessage = (
  t: AdminMessageAccessor,
  resolution: CommentReportResolution
): string =>
  resolution === "resolved"
    ? t("admin.comments.reports.resolved")
    : t("admin.comments.reports.rejected");

export const resolveCommentReportAction = async (
  _prevState: CommentModerationState | null,
  formData: FormData
): Promise<CommentModerationState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await reportDecisionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, reportDecisionFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    resolveCommentReport(
      {
        reason: parsed.data.reason,
        reportId: parsed.data.reportId,
        resolution: parsed.data.resolution,
        tenantId,
      },
      locale
    )
  );

  // The queue read is uncached like the comment list, so there is no tag to
  // drop: re-rendering the route is what brings the decided report back in the
  // state it is now in, whether this decision went through or another
  // moderator's got there first.
  if (result.ok || result.moved) {
    refresh();
  }

  if (!result.ok) {
    return { message: result.message, moved: result.moved, ok: false };
  }

  const t = await getMessagesFor(locale);

  return { message: decidedMessage(t, parsed.data.resolution), ok: true };
};
