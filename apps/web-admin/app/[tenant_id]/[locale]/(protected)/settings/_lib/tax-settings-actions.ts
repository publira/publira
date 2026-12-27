"use server";

import type { Locale } from "@publira/i18n";
import { toSubmittedFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantTaxSettingsCacheTag,
  updateTenantTaxSettings,
} from "#lib/tenant-tax-settings";
import {
  invoiceLegalNameProblem,
  invoiceRegistrationNumberProblem,
  MAX_INVOICE_LEGAL_NAME_LENGTH,
  MAX_INVOICE_REGISTRATION_NUMBER_LENGTH,
  ratePercentToBps,
} from "#lib/tenant-tax-settings-shared";

import type { TenantTaxSettingsActionState } from "../settings-types";

/**
 * Each rate is a percentage with at most two decimal places, empty for none,
 * and the name and the number are trimmed, empty clearing them. The Go server
 * applies the same rules and stays the authority; this only gives the operator
 * immediate feedback instead of a round trip.
 */
const tenantTaxSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const rate = z
    .string()
    .default("")
    .transform((value, context) => {
      const bps = ratePercentToBps(value);

      if (bps !== undefined) {
        return bps;
      }

      context.addIssue({
        code: "custom",
        message: t("admin.settings.tax.validation.rate"),
      });

      return z.NEVER;
    });

  return z.object({
    invoiceLegalName: z
      .string()
      .default("")
      .transform((value) => value.trim())
      .superRefine((value, context) => {
        const problem = invoiceLegalNameProblem(value);

        if (problem === "too_long") {
          context.addIssue({
            code: "custom",
            message: t("admin.settings.tax.validation.legal_name_too_long", {
              max: MAX_INVOICE_LEGAL_NAME_LENGTH,
            }),
          });
        } else if (problem === "control") {
          context.addIssue({
            code: "custom",
            message: t("admin.settings.tax.validation.legal_name_control"),
          });
        }
      }),
    invoiceRegistrationNumber: z
      .string()
      .default("")
      .transform((value) => value.trim())
      .superRefine((value, context) => {
        const problem = invoiceRegistrationNumberProblem(value);

        if (problem === "too_long") {
          context.addIssue({
            code: "custom",
            message: t(
              "admin.settings.tax.validation.registration_number_too_long",
              { max: MAX_INVOICE_REGISTRATION_NUMBER_LENGTH }
            ),
          });
        } else if (problem === "whitespace") {
          context.addIssue({
            code: "custom",
            message: t(
              "admin.settings.tax.validation.registration_number_whitespace"
            ),
          });
        }
      }),
    taxRateBps: rate,
    withholdingRateBps: rate,
  });
};

export const updateTenantTaxSettingsAction = async (
  _prevState: TenantTaxSettingsActionState,
  formData: FormData
): Promise<TenantTaxSettingsActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantTaxSettingsSchema(locale),
  ]);

  const fields = {
    invoiceLegalName: { kind: "value", name: "invoice_legal_name" },
    invoiceRegistrationNumber: {
      kind: "value",
      name: "invoice_registration_number",
    },
    taxRateBps: { kind: "value", name: "tax_rate" },
    withholdingRateBps: { kind: "value", name: "withholding_rate" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantTaxSettings({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors:
        result.fieldErrors &&
        toSubmittedFieldErrors(result.fieldErrors, fields),
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the settings through a private cache, so
  // without this the operator would keep seeing the previous ones in the same
  // session. The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantTaxSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.tax.saved"),
    ok: true,
  };
};
