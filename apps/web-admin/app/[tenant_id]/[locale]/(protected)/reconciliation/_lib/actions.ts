"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { plainDateOrNull } from "@publira/utils";
import { toFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredPlainDate, requiredTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import type { AdminMessageAccessor } from "#lib/messages";
import { startPaymentReconciliation } from "#lib/payment-reconciliation";

import { reconciliationPeriodProblem } from "./period";

const startReconciliationSchema = (t: AdminMessageAccessor) =>
  z
    .object({
      endDate: requiredPlainDate(t("admin.reconciliation.period.end_required")),
      startDate: requiredPlainDate(
        t("admin.reconciliation.period.start_required")
      ),
      tenantId: requiredTrimmedString(t("admin.reconciliation.start_failed")),
    })
    .superRefine((value, ctx) => {
      // zod runs this after a field has failed too, and a field that is not a
      // day has already said so.
      if (!(
        plainDateOrNull(value.startDate) && plainDateOrNull(value.endDate)
      )) {
        return;
      }

      switch (reconciliationPeriodProblem(value)) {
        case "reversed": {
          ctx.addIssue({
            code: "custom",
            message: t("admin.reconciliation.period.reversed"),
            path: ["endDate"],
          });
          break;
        }

        case "too_long": {
          ctx.addIssue({
            code: "custom",
            message: t("admin.reconciliation.period.too_long"),
            path: ["endDate"],
          });
          break;
        }

        default: {
          break;
        }
      }
    });

/**
 * Starts a reconciliation of the period the form names, then opens the first
 * page of the list, where the runs it wrote are, the one started last first:
 * a form submitted from a later page would otherwise stay on runs that do not
 * include them, and the screen refreshes itself only while a run it lists is
 * unfinished. The list and the audit log the start is recorded in are
 * uncached (see `lib/payment-reconciliation.ts`), so there is no tag to drop.
 */
export const startPaymentReconciliationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);

  const parsed = startReconciliationSchema(t).safeParse(
    toFormDataInput(formData, {
      endDate: { kind: "value", name: "end_date" },
      startDate: { kind: "value", name: "start_date" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    // Every field sits in one row, so the first thing wrong with it is the
    // one message the form shows.
    return {
      message:
        fieldErrors.startDate ??
        fieldErrors.endDate ??
        fieldErrors.tenantId ??
        t("errors.validation"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    startPaymentReconciliation(parsed.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect("/reconciliation?started=1");
};
