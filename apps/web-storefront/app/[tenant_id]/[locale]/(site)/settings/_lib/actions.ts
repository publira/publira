"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { accountCacheTag, deleteMe, updateMe } from "#lib/auth";
import type { DeleteMeOutcome } from "#lib/auth";
import {
  birthDateFormSchema,
  passkeyCredentialFormSchema,
  tenantIdFormSchema,
  tenantIdSchema,
} from "#lib/auth-input";
import {
  clearPublicSessionCookie,
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { NOTICE_PARAM_NAME } from "#lib/login-notice";
import { getMessagesFor } from "#lib/messages";
import {
  passwordFieldNotice,
  settingsFormNotice,
  settingsNoticePath,
} from "#lib/settings-notice";
import type { SettingsNotice, SettingsScreen } from "#lib/settings-notice";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import { parseDeleteAccountForm } from "./settings-form";

const SETTINGS_RETURN_TO = "/settings" satisfies SettingsScreen;

const updateProfileFormSchema = async (locale: Locale) => {
  const [t, birthDate, tenantId] = await Promise.all([
    getMessagesFor(locale),
    birthDateFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  const nameRequired = t("storefront.settings.name_required");

  return z.object({
    birthDate,
    tenantId,
    locale: localeFormSchema,
    name: z
      .string({ error: nameRequired })
      .trim()
      .min(1, nameRequired)
      .max(100, t("storefront.settings.name_too_long")),
  });
};

export const updateProfileAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema = await updateProfileFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      birthDate: "value",
      locale: "value",
      name: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      SETTINGS_RETURN_TO,
      settingsFormNotice(parsed.error, {
        birthDate: () => "birth_date_invalid",
        name: (issue) =>
          issue.code === "too_big" ? "name_too_long" : "name_required",
      })
    );

    redirect(errorPath);
  }

  const { birthDate, locale, name, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  const updated = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => updateMe(tenantId, { birthDate, name }, accessToken),
    tenantId
  );

  if (!updated) {
    const errorPath = await settingsNoticePath(
      locale,
      tenantId,
      SETTINGS_RETURN_TO,
      "profile_update_failed"
    );

    redirect(errorPath);
  }

  // The site header names the reader from the private account read.
  updateTag(accountCacheTag(tenantId));

  const successPath = await settingsNoticePath(
    locale,
    tenantId,
    SETTINGS_RETURN_TO,
    "profile_updated"
  );

  redirect(successPath);
};

const DELETE_REFUSAL_NOTICES = {
  failed: "delete_failed",
  last_tenant_admin: "delete_last_tenant_admin",
  wrong_password: "confirm_wrong_password",
} as const satisfies Record<
  Exclude<DeleteMeOutcome, "deleted">,
  SettingsNotice
>;

/**
 * Delete the account of a reader who confirms with their password. A refusal
 * returns to the settings screen with the reason; a deletion signs them out
 * and ends on the sign-in page.
 */
export const deleteAccountAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const parsed = await parseDeleteAccountForm(submittedLocale, formData);

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      SETTINGS_RETURN_TO,
      settingsFormNotice(parsed.error, {
        password: passwordFieldNotice,
      })
    );

    redirect(errorPath);
  }

  const { locale, password, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  // A wrong `password` is `invalid_argument` with a field violation, not
  // `unauthenticated`, so it stays a form error instead of ending the session.
  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => deleteMe(tenantId, { password }, accessToken),
    tenantId
  );

  if (outcome !== "deleted") {
    const errorPath = await settingsNoticePath(
      locale,
      tenantId,
      SETTINGS_RETURN_TO,
      DELETE_REFUSAL_NOTICES[outcome]
    );

    redirect(errorPath);
  }

  await clearPublicSessionCookie();

  const params = new URLSearchParams({
    [NOTICE_PARAM_NAME]: "account_deleted",
  });

  const loginPath = await tenantLocalePath(tenantId, locale, "/login");
  redirect(`${loginPath}?${params.toString()}`);
};

const deleteAccountWithPasskeyFormSchema = z.object({
  locale: localeFormSchema,
  passkeyCredential: passkeyCredentialFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * Delete the account of a reader without a password, confirmed with an
 * assertion one of their passkeys made. A refusal stays in the dialog, beside
 * the button the reader can try again with; a deletion signs them out and
 * ends on the sign-in page, as one confirmed with a password does.
 */
export const deleteAccountWithPasskeyAction = async (
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));
  const t = await getMessagesFor(submittedLocale);

  const parsed = deleteAccountWithPasskeyFormSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      passkeyCredential: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return { message: t("storefront.settings.delete_failed"), ok: false };
  }

  const { locale, passkeyCredential, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  // An assertion that does not verify is `invalid_argument`, not
  // `unauthenticated`, so it stays a form error instead of ending the session.
  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => deleteMe(tenantId, { passkeyCredential }, accessToken),
    tenantId
  );

  if (outcome === "last_tenant_admin") {
    return {
      message: t("storefront.settings.delete_last_tenant_admin"),
      ok: false,
    };
  }

  if (outcome !== "deleted") {
    return { message: t("storefront.settings.delete_failed"), ok: false };
  }

  await clearPublicSessionCookie();

  const params = new URLSearchParams({
    [NOTICE_PARAM_NAME]: "account_deleted",
  });

  const loginPath = await tenantLocalePath(tenantId, locale, "/login");
  redirect(`${loginPath}?${params.toString()}`);
};
