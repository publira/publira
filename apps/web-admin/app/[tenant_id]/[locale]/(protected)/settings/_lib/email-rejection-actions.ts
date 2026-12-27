"use server";

import type { Locale } from "@publira/i18n";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { checkboxOnFormSchema } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantEmailRejectionSettingsCacheTag,
  updateTenantEmailRejectionSettings,
} from "#lib/tenant-email-rejection-settings";
import {
  MAX_EMAIL_REJECTION_ENTRIES,
  parseEmailRejectionEntries,
} from "#lib/tenant-email-rejection-settings-shared";

import type { TenantEmailRejectionActionState } from "../settings-types";

/**
 * The list arrives as one `entries` field per input, blank ones included, and
 * is checked entry by entry with the rule the settings card applies as each
 * field is left — the server's own, so a list this accepts is one the server
 * accepts. The switch is a checkbox, present only while it is on.
 */
const tenantEmailRejectionSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    entries: z.array(z.string()).transform((values, context) => {
      const result = parseEmailRejectionEntries(values);

      if (result.ok) {
        return result.entries;
      }

      context.addIssue({
        code: "custom",
        message:
          result.reason === "too_many"
            ? t("admin.settings.email_rejection.validation.too_many", {
                max: MAX_EMAIL_REJECTION_ENTRIES,
              })
            : t("admin.settings.email_rejection.validation.entry_invalid", {
                entry: result.entry,
              }),
      });

      return z.NEVER;
    }),
    rejectDisposableDomains: checkboxOnFormSchema,
    revision: z.coerce
      .string()
      .trim()
      .regex(
        /^\d{1,19}$/u,
        t("admin.settings.policy.validation.revision_invalid")
      )
      .transform(BigInt),
  });
};

export const updateTenantEmailRejectionAction = async (
  _prevState: TenantEmailRejectionActionState,
  formData: FormData
): Promise<TenantEmailRejectionActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantEmailRejectionSchema(locale),
  ]);

  const fields = {
    entries: "values",
    rejectDisposableDomains: {
      kind: "value",
      name: "reject_disposable_domains",
    },
    revision: { kind: "value", name: "revision" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { hidden: ["revision"], locale });
  }

  const { entries, rejectDisposableDomains, revision } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantEmailRejectionSettings(
      {
        entries,
        tenantId,
        rejectDisposableDomains,
        expectedRevision: revision,
      },
      locale
    )
  );

  if (!result.ok) {
    return {
      fieldErrors: result.entriesError
        ? { entries: result.entriesError }
        : undefined,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the setting through a private cache, so without
  // this the operator would keep seeing the previous list in the same session.
  // The storefront reads it in the API on every sign-up, through no cache.
  updateTag(tenantEmailRejectionSettingsCacheTag(tenantId));

  return { message: t("admin.settings.email_rejection.saved"), ok: true };
};
