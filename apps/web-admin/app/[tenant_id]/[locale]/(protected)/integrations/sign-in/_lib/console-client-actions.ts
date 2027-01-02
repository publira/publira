"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { refusedForm } from "#lib/refused-form";
import { consoleSignInProvidersCacheTag } from "#lib/sign-in-providers";
import {
  saveTenantConsoleSignInSettings,
  tenantConsoleSignInSettingsCacheTag,
} from "#lib/tenant-console-sign-in-settings";
import type { ConsoleSignInSettingsUpdate } from "#lib/tenant-console-sign-in-settings";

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
} from "./console-client-form-schemas";

/** Send `update` and clear what it changed, or answer why it was refused. */
const saveSettings = async (
  tenantId: string,
  update: ConsoleSignInSettingsUpdate,
  revision: bigint,
  locale: Locale
): Promise<ActionForm.State> => {
  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      saveTenantConsoleSignInSettings(tenantId, update, revision, locale)
    )
  );

  if (isReauthenticationRequired(result) || !result.ok) {
    return result;
  }

  updateTag(tenantConsoleSignInSettingsCacheTag(tenantId));
  updateTag(consoleSignInProvidersCacheTag(tenantId));

  // The section the page renders again says whether it is on.
  if (!("provider" in update)) {
    return { message: "", ok: true };
  }

  const t = await getMessagesFor(locale);

  return {
    message:
      update.clientId === ""
        ? t("admin.settings.console_sign_in.removed")
        : t("admin.settings.console_sign_in.saved"),
    ok: true,
  };
};

export const saveConsoleGoogleClientAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await googleClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, googleClientFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, googleClientFormFields, {
      hidden: ["revision"],
      locale,
    });
  }

  const { clientId, revision } = parsed.data;

  return saveSettings(
    tenantId,
    { clientId, provider: "google" },
    revision,
    locale
  );
};

export const saveConsoleMicrosoftClientAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await microsoftClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, microsoftClientFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, microsoftClientFormFields, {
      hidden: ["revision"],
      locale,
    });
  }

  const { clientId, directoryId, revision } = parsed.data;

  return saveSettings(
    tenantId,
    { clientId, directoryId, provider: "microsoft" },
    revision,
    locale
  );
};

export const removeConsoleClientAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await removeClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, removeClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { provider, revision } = parsed.data;

  return saveSettings(
    tenantId,
    provider === "google"
      ? { clientId: "", provider }
      : { clientId: "", directoryId: "", provider },
    revision,
    locale
  );
};

export const setConsolePasswordSignInAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await passwordSignInFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, passwordSignInFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { passwordSignIn, revision } = parsed.data;

  return saveSettings(
    tenantId,
    { passwordSignInDisabled: passwordSignIn === "off" },
    revision,
    locale
  );
};

export const setConsoleProviderMfaAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await providerMfaFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, providerMfaFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { providerMfa, revision } = parsed.data;

  return saveSettings(
    tenantId,
    { providerMfaAccepted: providerMfa === "on" },
    revision,
    locale
  );
};
