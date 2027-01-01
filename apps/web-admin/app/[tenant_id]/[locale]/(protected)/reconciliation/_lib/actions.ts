"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { plainDateOrNull } from "@publira/utils";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredPlainDate } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { startPaymentReconciliation } from "#lib/payment-reconciliation";
import { refusedForm } from "#lib/refused-form";

import { reconciliationPeriodProblem } from "./period";

const startReconciliationSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      endDate: requiredPlainDate(
        t("admin.reconciliation.period.validation.end_required")
      ),
      startDate: requiredPlainDate(
        t("admin.reconciliation.period.validation.start_required")
      ),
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
            message: t("admin.reconciliation.period.validation.reversed"),
            path: ["endDate"],
          });
          break;
        }

        case "too_long": {
          ctx.addIssue({
            code: "custom",
            message: t("admin.reconciliation.period.validation.too_long"),
            path: ["endDate"],
          });
          break;
        }

        default: {
          break;
        }
      }
    });
};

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
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await startReconciliationSchema(locale);

  const fields = {
    endDate: { kind: "value", name: "end_date" },
    startDate: { kind: "value", name: "start_date" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const result = await withAdminSessionReauth(() =>
    startPaymentReconciliation({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect("/reconciliation?started=1");
};
