"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toSubmittedFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { checkboxOnFormSchema, isFormText } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { refusedForm } from "#lib/refused-form";
import {
  hasSecretKey,
  secretKeyFormInput,
  secretKeySchema,
  toSecretKeyUpdate,
} from "#lib/secret-key-form";
import { consoleSignInProvidersCacheTag } from "#lib/sign-in-providers";
import {
  tenantSignInSettingsCacheTag,
  updateTenantSignInSettings,
} from "#lib/tenant-sign-in-settings";

// The API's patterns (server/internal/signin), which it applies after trimming
// and, for the two Apple IDs, capitalizing.
const SERVICES_ID_RE = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u;
const APPLE_ID_RE = /^[A-Z0-9]{10}$/u;
const GOOGLE_CLIENT_ID_RE = /^\d+-[0-9a-z]+\.apps\.googleusercontent\.com$/u;

/** An application (client) ID, which the API stores in lower case. */
const MICROSOFT_CLIENT_ID_RE =
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

const trimmed = z.preprocess(
  (value) => (isFormText(value) ? value.trim() : ""),
  z.string()
);

const capitalized = z.preprocess(
  (value) => (isFormText(value) ? value.trim().toUpperCase() : ""),
  z.string()
);

/** What is wrong with the application (client) ID posted, if anything. */
const microsoftClientIdProblem = ({
  microsoftClientId,
  microsoftEnabled,
}: {
  microsoftClientId: string;
  microsoftEnabled: boolean;
}): "invalid" | "required" | undefined => {
  if (microsoftClientId) {
    return MICROSOFT_CLIENT_ID_RE.test(microsoftClientId)
      ? undefined
      : "invalid";
  }

  return microsoftEnabled ? "required" : undefined;
};

/**
 * A provider's fields are posted whether or not it is switched on, so turning
 * one off keeps what it had; switched on, it needs everything the API does.
 */
const signInSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      appleEnabled: checkboxOnFormSchema,
      googleEnabled: checkboxOnFormSchema,
      iosClientId: trimmed,
      keyId: capitalized,
      microsoftClientId: trimmed,
      microsoftClientSecret: secretKeySchema(
        t("admin.settings.sign_in.validation.client_secret_too_large")
      ),
      microsoftEnabled: checkboxOnFormSchema,
      privateKey: secretKeySchema(
        t("admin.settings.sign_in.validation.key_too_large")
      ),
      servicesId: trimmed,
      teamId: capitalized,
      webClientId: trimmed,
    })
    .superRefine((value, ctx) => {
      if (value.servicesId && !SERVICES_ID_RE.test(value.servicesId)) {
        ctx.addIssue({
          code: "custom",
          message: t("admin.settings.sign_in.validation.services_id_invalid"),
          path: ["servicesId"],
        });
      }

      for (const field of ["teamId", "keyId"] as const) {
        const id = value[field];

        if (id && !APPLE_ID_RE.test(id)) {
          ctx.addIssue({
            code: "custom",
            message:
              field === "teamId"
                ? t("admin.settings.sign_in.validation.team_id_invalid")
                : t("admin.settings.sign_in.validation.key_id_invalid"),
            path: [field],
          });
        }
      }

      if (value.appleEnabled) {
        if (!value.teamId) {
          ctx.addIssue({
            code: "custom",
            message: t("admin.settings.sign_in.validation.team_id_required"),
            path: ["teamId"],
          });
        }

        if (!value.keyId) {
          ctx.addIssue({
            code: "custom",
            message: t("admin.settings.sign_in.validation.key_id_required"),
            path: ["keyId"],
          });
        }

        if (!hasSecretKey(value.privateKey)) {
          ctx.addIssue({
            code: "custom",
            message: t(
              "admin.settings.sign_in.validation.private_key_required"
            ),
            path: ["privateKey"],
          });
        }
      }

      for (const field of ["webClientId", "iosClientId"] as const) {
        const id = value[field];

        if (id && !GOOGLE_CLIENT_ID_RE.test(id)) {
          ctx.addIssue({
            code: "custom",
            message: t("admin.settings.sign_in.validation.client_id_invalid"),
            path: [field],
          });
        }
      }

      if (value.googleEnabled && !value.webClientId && !value.iosClientId) {
        ctx.addIssue({
          code: "custom",
          message: t("admin.settings.sign_in.validation.client_id_required"),
          path: ["webClientId"],
        });
      }

      const microsoftClientId = microsoftClientIdProblem(value);

      if (microsoftClientId) {
        ctx.addIssue({
          code: "custom",
          message:
            microsoftClientId === "invalid"
              ? t(
                  "admin.settings.sign_in.validation.microsoft_client_id_invalid"
                )
              : t(
                  "admin.settings.sign_in.validation.microsoft_client_id_required"
                ),
          path: ["microsoftClientId"],
        });
      }
    });
};

export const updateTenantSignInSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    signInSettingsSchema(locale),
  ]);

  const fields = {
    appleEnabled: { kind: "value", name: "apple_enabled" },
    googleEnabled: { kind: "value", name: "google_enabled" },
    iosClientId: { kind: "value", name: "google_ios_client_id" },
    keyId: { kind: "value", name: "apple_key_id" },
    microsoftClientId: { kind: "value", name: "microsoft_client_id" },
    microsoftClientSecret: {
      kind: "value",
      name: "credential_microsoft_client_secret",
    },
    microsoftEnabled: { kind: "value", name: "microsoft_enabled" },
    privateKey: { kind: "value", name: "apple_private_key" },
    servicesId: { kind: "value", name: "apple_services_id" },
    teamId: { kind: "value", name: "apple_team_id" },
    webClientId: { kind: "value", name: "google_web_client_id" },
  } as const;

  const parsed = schema.safeParse({
    ...toFormDataInput(formData, fields),
    microsoftClientSecret: secretKeyFormInput(
      formData,
      fields.microsoftClientSecret.name
    ),
    privateKey: secretKeyFormInput(formData, fields.privateKey.name),
  });

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { data } = parsed;

  const [privateKey, clientSecret] = await Promise.all([
    toSecretKeyUpdate(data.privateKey),
    toSecretKeyUpdate(data.microsoftClientSecret),
  ]);

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      updateTenantSignInSettings(
        {
          apple: {
            privateKey,
            enabled: data.appleEnabled,
            keyId: data.keyId,
            servicesId: data.servicesId,
            teamId: data.teamId,
          },
          google: {
            enabled: data.googleEnabled,
            iosClientId: data.iosClientId,
            webClientId: data.webClientId,
          },
          microsoft: {
            clientSecret,
            clientId: data.microsoftClientId,
            enabled: data.microsoftEnabled,
          },
          tenantId,
        },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return {
      fieldErrors:
        result.fieldErrors &&
        toSubmittedFieldErrors(result.fieldErrors, fields),
      message: result.message,
      ok: false,
    };
  }

  // The public site's tenant read is revalidated by the API as the save lands.
  updateTag(tenantSignInSettingsCacheTag(tenantId));
  updateTag(consoleSignInProvidersCacheTag(tenantId));

  return { message: t("admin.settings.sign_in.saved"), ok: true };
};
