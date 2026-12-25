"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { getActionLocale } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { consoleSignInProvidersCacheTag } from "#lib/sign-in-providers";
import {
  saveConsoleSignInClient,
  tenantConsoleSignInSettingsCacheTag,
} from "#lib/tenant-console-sign-in-settings";
import type { ConsoleSignInClientUpdate } from "#lib/tenant-console-sign-in-settings";

import {
  googleClientFormFields,
  googleClientFormSchema,
  microsoftClientFormFields,
  microsoftClientFormSchema,
  removeClientFormFields,
  removeClientFormSchema,
} from "./console-client-form-schemas";

/** Send `update` and clear what it changed, or answer why it was refused. */
const saveClient = async (
  tenantId: string,
  update: ConsoleSignInClientUpdate,
  revision: bigint,
  locale: Locale
): Promise<ActionForm.State> => {
  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      saveConsoleSignInClient(tenantId, update, revision, locale)
    )
  );

  if (isReauthenticationRequired(result) || !result.ok) {
    return result;
  }

  updateTag(tenantConsoleSignInSettingsCacheTag(tenantId));
  updateTag(consoleSignInProvidersCacheTag(tenantId));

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
  const locale = await getActionLocale(formData);
  const schema = await googleClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, googleClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { clientId, revision, tenantId } = parsed.data;

  return saveClient(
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
  const locale = await getActionLocale(formData);
  const schema = await microsoftClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, microsoftClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { clientId, directoryId, revision, tenantId } = parsed.data;

  return saveClient(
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
  const locale = await getActionLocale(formData);
  const schema = await removeClientFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, removeClientFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { provider, revision, tenantId } = parsed.data;

  return saveClient(
    tenantId,
    provider === "google"
      ? { clientId: "", provider }
      : { clientId: "", directoryId: "", provider },
    revision,
    locale
  );
};
