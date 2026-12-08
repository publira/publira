"use server";

import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import {
  redirectToLoginIfSessionRejected,
  withAdminSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { closeRoyaltyStatement, previewRoyaltyStatement } from "#lib/royalties";
import { royaltyPeriodSchema } from "#lib/royalty-period";

import type { CloseRoyaltyStatementActionState } from "../royalty-types";

/**
 * Closes the month the form names, then opens its statement. The fields are
 * hidden, so a failure to parse them is not something the operator can correct
 * and is worded as a failed close.
 *
 * The API closes the month as it stands when the request arrives, and a refund
 * or a purchase may have moved it since the confirmation stated its payout, so
 * the month is read again first and is closed only when the payout is still
 * the one the operator confirmed. When it moved, the page is rendered again
 * with the figures as they are now, for the operator to confirm afresh.
 */
export const closeRoyaltyStatementAction = async (
  _prevState: CloseRoyaltyStatementActionState,
  formData: FormData
): Promise<CloseRoyaltyStatementActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);
  const closeFailed = t("admin.royalties.close_failed");

  const parsed = z
    .object({
      payout: z
        .string(closeFailed)
        .regex(/^-?\d+$/u, closeFailed)
        .transform(BigInt),
      period: royaltyPeriodSchema,
      tenantId: requiredTrimmedString(closeFailed),
    })
    .safeParse(
      toFormDataInput(formData, {
        payout: "value",
        period: "value",
        tenantId: { kind: "value", name: "tenant_id" },
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { payout, period, tenantId } = parsed.data;

  const preview = await withAdminSessionReauth(() =>
    previewRoyaltyStatement(tenantId, locale, period)
  );

  await redirectToLoginIfSessionRejected(preview);

  if (!preview.ok) {
    // A month closed meanwhile, by someone else or by the worker, is no
    // longer one this page offers to close.
    if (preview.notOpen) {
      refresh();
    }

    return { message: preview.message, ok: false };
  }

  if (preview.totals.payout !== payout) {
    refresh();

    return { message: t("admin.royalties.payout_changed"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    closeRoyaltyStatement({ period, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect(`/royalties/statements/${period}?closed=1`);
};
