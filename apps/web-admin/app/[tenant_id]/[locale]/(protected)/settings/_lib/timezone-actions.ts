"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { isValidTimeZone } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { tenantSiteCacheTag } from "#lib/public-api";
import { updateTenantTimezone } from "#lib/tenant-timezone";

/**
 * The Go server validates against the IANA tzdata it embeds
 * (`server/internal/tenanttz`) and stays the authority; this only gives the
 * operator immediate feedback instead of a round trip.
 */
const tenantTimezoneSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    timezone: z
      .string({
        error: t("admin.settings.timezone.validation.required"),
      })
      .trim()
      .min(1, t("admin.settings.timezone.validation.required"))
      .refine(isValidTimeZone, {
        error: t("admin.settings.timezone.validation.invalid"),
      }),
  });
};

export const updateTenantTimezoneAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantTimezoneSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      timezone: "value",
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { timezone } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantTimezone({ tenantId, timezone }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the time zone through a private cache, so without
  // this the operator would keep seeing the previous value in the same session.
  updateTag(tenantSiteCacheTag(tenantId));

  return {
    message: t("admin.settings.timezone.saved"),
    ok: true,
  };
};
