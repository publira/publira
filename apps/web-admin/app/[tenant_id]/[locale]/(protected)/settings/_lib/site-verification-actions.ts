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
  tenantSiteVerificationCacheTag,
  updateTenantSiteVerification,
} from "#lib/tenant-site-verification";
import type { SiteVerificationService } from "#lib/tenant-site-verification-shared";
import {
  parseSiteVerificationCode,
  SITE_VERIFICATION_META_NAMES,
} from "#lib/tenant-site-verification-shared";

import type { TenantSiteVerificationActionState } from "../settings-types";

/**
 * Each field holds a bare code or the whole `<meta>` element the service
 * shows, and is read with the rule the settings card applies as it is left,
 * so what is sent is the code alone. Blank clears the code.
 */
const tenantSiteVerificationSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const code = (service: SiteVerificationService) =>
    z.string().transform((value, context) => {
      const result = parseSiteVerificationCode(service, value);

      if (result.ok) {
        return result.code;
      }

      context.addIssue({
        code: "custom",
        message:
          result.reason === "other_service"
            ? t("admin.settings.site_verification.validation.other_service", {
                name: SITE_VERIFICATION_META_NAMES[service],
              })
            : t("admin.settings.site_verification.validation.invalid"),
      });

      return z.NEVER;
    });

  return z.object({
    bing: code("bing"),
    google: code("google"),
  });
};

export const updateTenantSiteVerificationAction = async (
  _prevState: TenantSiteVerificationActionState,
  formData: FormData
): Promise<TenantSiteVerificationActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantSiteVerificationSchema(locale),
  ]);

  const fields = {
    bing: { kind: "value", name: "bing_site_verification" },
    google: { kind: "value", name: "google_site_verification" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { bing, google } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantSiteVerification({ bing, google, tenantId }, locale)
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

  // The settings screen reads the codes through a private cache, so without
  // this the operator would keep seeing the previous ones in the same session.
  // The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantSiteVerificationCacheTag(tenantId));

  return { message: t("admin.settings.site_verification.saved"), ok: true };
};
