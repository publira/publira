"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { platformSignInProvidersCacheTag } from "#lib/sign-in-providers";
import {
  platformSignInSettingsCacheTag,
  savePlatformSignInSettings,
} from "#lib/sign-in-settings";
import type { SignInSettingsUpdate } from "#lib/sign-in-settings";

import {
  googleClientFormFields,
  googleClientFormSchema,
  microsoftClientFormFields,
  microsoftClientFormSchema,
  passwordSignInFormFields,
  passwordSignInFormSchema,
  providerMfaFormFields,
  providerMfaFormSchema,
  removeClientFormFields,
  removeClientFormSchema,
} from "./form-schemas";

/** Send `update` and clear what it changed, or answer why it was refused. */
const saveSettings = async (
  update: SignInSettingsUpdate,
  revision: bigint,
  locale: Locale
): Promise<ActionForm.State> => {
  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_super_admin", () =>
      savePlatformSignInSettings(update, revision, locale)
    )
  );

  if (isReauthenticationRequired(result) || !result.ok) {
    return result;
  }

  updateTag(platformSignInSettingsCacheTag);
  updateTag(platformSignInProvidersCacheTag);
  updateTag(platformAuditLogsCacheTag);

  // The section the page renders again says whether it is on.
  if (!("provider" in update)) {
    return { message: "", ok: true };
  }

  const t = await getMessagesFor(locale);

  return {
    message:
      update.clientId === ""
        ? t("platform.sign_in.removed")
        : t("platform.sign_in.saved"),
    ok: true,
  };
};

export const saveGoogleClientAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await googleClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, googleClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { clientId, revision } = parsed.data;

  return saveSettings({ clientId, provider: "google" }, revision, locale);
};

export const saveMicrosoftClientAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await microsoftClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, microsoftClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { clientId, directoryId, revision } = parsed.data;

  return saveSettings(
    { clientId, directoryId, provider: "microsoft" },
    revision,
    locale
  );
};

export const removeClientAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await removeClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, removeClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { provider, revision } = parsed.data;

  return saveSettings(
    provider === "google"
      ? { clientId: "", provider }
      : { clientId: "", directoryId: "", provider },
    revision,
    locale
  );
};

export const setPasswordSignInAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await passwordSignInFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, passwordSignInFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { passwordSignIn, revision } = parsed.data;

  return saveSettings(
    { passwordSignInDisabled: passwordSignIn === "off" },
    revision,
    locale
  );
};

export const setProviderMfaAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await providerMfaFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, providerMfaFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { providerMfa, revision } = parsed.data;

  return saveSettings(
    { providerMfaAccepted: providerMfa === "on" },
    revision,
    locale
  );
};
