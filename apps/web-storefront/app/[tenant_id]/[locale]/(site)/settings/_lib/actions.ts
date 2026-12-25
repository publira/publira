"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { accountCacheTag, deleteMe, updateMe } from "#lib/auth";
import type { AccountConfirmation, DeleteMeOutcome } from "#lib/auth";
import {
  birthDateFormSchema,
  passkeyCredentialFormSchema,
  passwordFormSchema,
  submittedTenantId,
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
import type { StorefrontMessageAccessor } from "#lib/messages";
import { settingsFormNotice, settingsNoticePath } from "#lib/settings-notice";
import type { SettingsScreen } from "#lib/settings-notice";
import { tenantLocalePath } from "#lib/tenant-locale-path";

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
      submittedTenantId(formData),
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

const deletionRefusalMessage = (
  t: StorefrontMessageAccessor,
  refusal: Exclude<DeleteMeOutcome, "deleted">
): string => {
  switch (refusal) {
    case "last_tenant_admin": {
      return t("storefront.settings.delete_last_tenant_admin");
    }

    case "wrong_password": {
      return t("storefront.settings.confirm_wrong_password");
    }

    default: {
      return t("storefront.settings.delete_failed");
    }
  }
};

/**
 * Delete the account the session belongs to, once `confirmation` proves it is
 * the reader's. A refusal is returned for the dialog to show; a deletion signs
 * the reader out and ends on the sign-in page.
 */
const deleteConfirmedAccount = async (
  locale: Locale,
  tenantId: string,
  confirmation: AccountConfirmation
): Promise<ActionForm.State> => {
  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  // A confirmation that does not verify is `invalid_argument`, not
  // `unauthenticated`, so it stays a form error instead of ending the session.
  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => deleteMe(tenantId, confirmation, accessToken),
    tenantId
  );

  if (outcome !== "deleted") {
    const t = await getMessagesFor(locale);

    return { message: deletionRefusalMessage(t, outcome), ok: false };
  }

  await clearPublicSessionCookie();

  const params = new URLSearchParams({
    [NOTICE_PARAM_NAME]: "account_deleted",
  });

  const loginPath = await tenantLocalePath(tenantId, locale, "/login");
  redirect(`${loginPath}?${params.toString()}`);
};

const deleteAccountFormSchema = async (locale: Locale) =>
  z.object({
    locale: localeFormSchema,
    password: await passwordFormSchema(locale),
    tenantId: tenantIdSchema,
  });

/** Delete the account of a reader who confirms with their password. */
export const deleteAccountAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));
  const schema = await deleteAccountFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      password: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const t = await getMessagesFor(submittedLocale);

    return { message: t("storefront.settings.delete_failed"), ok: false };
  }

  const { locale, password, tenantId } = parsed.data;

  return await deleteConfirmedAccount(locale, tenantId, { password });
};

const deleteAccountWithPasskeyFormSchema = z.object({
  locale: localeFormSchema,
  passkeyCredential: passkeyCredentialFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * Delete the account of a reader without a password, confirmed with an
 * assertion one of their passkeys made.
 */
export const deleteAccountWithPasskeyAction = async (
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const parsed = deleteAccountWithPasskeyFormSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      passkeyCredential: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const t = await getMessagesFor(submittedLocale);

    return { message: t("storefront.settings.delete_failed"), ok: false };
  }

  const { locale, passkeyCredential, tenantId } = parsed.data;

  return await deleteConfirmedAccount(locale, tenantId, { passkeyCredential });
};
