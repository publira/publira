"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { toProviderCredentialUpdates } from "@publira/utils/provider-credential-form";
import {
  SECRET_UPDATE_MODE_REPLACE,
  secretFormModeSchema,
  toSecretUpdateMode,
} from "@publira/utils/secret-update";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  sendTenantSmtpTestEmail,
  tenantEmailSettingsCacheTag,
  updateTenantEmailSettings,
} from "#lib/email-settings";
import {
  TEST_EMAIL_RECIPIENT_TYPE_CUSTOM,
  TEST_EMAIL_RECIPIENT_TYPE_SELF,
} from "#lib/email-settings-shared";
import {
  checkboxOnFormSchema,
  isFormText,
  optionalBoundedIntFormSchema,
  optionalTrimmedString,
  requiredTrimmedString,
} from "#lib/form-schemas";
import {
  getInboundEmailProvider,
  tenantInboundEmailSettingsCacheTag,
  updateTenantInboundEmailSettings,
} from "#lib/inbound-email-settings";
import {
  getMailEventProvider,
  tenantMailEventSettingsCacheTag,
  updateTenantMailEventSettings,
} from "#lib/mail-event-settings";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { refusedForm } from "#lib/refused-form";

import type {
  TenantEmailSettingsFormState,
  TenantInboundEmailSettingsFormState,
  TenantSmtpTestFormState,
} from "../email-types";

const recipientTypeFormSchema = z.preprocess((value) => {
  const raw = isFormText(value) ? value.trim() : "";

  return raw === String(TEST_EMAIL_RECIPIENT_TYPE_CUSTOM)
    ? TEST_EMAIL_RECIPIENT_TYPE_CUSTOM
    : TEST_EMAIL_RECIPIENT_TYPE_SELF;
}, z.number());

/**
 * The SMTP form, which a save and the connection test both post. The fields
 * are closed, and so not posted, while the override is off; whether they hold
 * settings that can send is the API's to say. The password is sent only when
 * it replaces the stored one.
 */
const tenantSmtpFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      encryption: z.preprocess(
        (value) => (isFormText(value) ? value.trim().toLowerCase() : ""),
        z.string()
      ),
      fromAddress: optionalTrimmedString(),
      fromName: optionalTrimmedString(),
      host: optionalTrimmedString(),
      password: z.preprocess(
        (value) => (isFormText(value) ? value : ""),
        z.string()
      ),
      passwordMode: secretFormModeSchema,
      // Absent is 0, which the API reads as no port given.
      port: optionalBoundedIntFormSchema(
        t("admin.settings.email.validation.port_invalid"),
        {
          max: 65_535,
          min: 1,
        }
      ).transform((port) => port ?? 0),
      recipientEmail: optionalTrimmedString(),
      recipientType: recipientTypeFormSchema,
      replyTo: optionalTrimmedString(),
      smtpOverrideEnabled: checkboxOnFormSchema,
      username: optionalTrimmedString(),
    })
    .transform(({ password, passwordMode, ...fields }) => {
      const passwordUpdateMode = toSecretUpdateMode(passwordMode, password);

      return {
        ...fields,
        password:
          passwordUpdateMode === SECRET_UPDATE_MODE_REPLACE ? password : "",
        passwordUpdateMode,
      };
    });
};

const tenantSmtpFormFields = {
  encryption: "value",
  fromAddress: { kind: "value", name: "from_address" },
  fromName: { kind: "value", name: "from_name" },
  host: "value",
  password: "value",
  passwordMode: { kind: "value", name: "password_mode" },
  port: "value",
  recipientEmail: { kind: "value", name: "recipient_email" },
  recipientType: { kind: "value", name: "recipient_type" },
  replyTo: { kind: "value", name: "reply_to" },
  smtpOverrideEnabled: { kind: "value", name: "smtp_override_enabled" },
  username: "value",
} as const;

const parseTenantSmtpFormData = async (formData: FormData, locale: Locale) => {
  const schema = await tenantSmtpFormSchema(locale);

  return schema.safeParse(toFormDataInput(formData, tenantSmtpFormFields));
};

/**
 * The revision the form was rendered with, which only a save sends. Zero is a
 * tenant that has saved no settings yet, not a missing field.
 */
const parseExpectedRevision = async (formData: FormData, locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      revision: z.preprocess(
        (value) => (isFormText(value) ? value.trim() : ""),
        z
          .string()
          .regex(
            /^\d{1,19}$/u,
            t("admin.settings.policy.validation.revision_invalid")
          )
          .transform(BigInt)
      ),
    })
    .safeParse(toFormDataInput(formData, { revision: "value" }));
};

export const updateTenantEmailSettingsAction = async (
  _prevState: TenantEmailSettingsFormState,
  formData: FormData
): Promise<TenantEmailSettingsFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, parsed, revision] = await Promise.all([
    getMessagesFor(locale),
    parseTenantSmtpFormData(formData, locale),
    parseExpectedRevision(formData, locale),
  ]);

  if (!parsed.success) {
    return refusedForm(parsed.error, tenantSmtpFormFields, { locale });
  }

  if (!revision.success) {
    return {
      message: toFormErrorMessage(revision.error, { locale }),
      ok: false,
    };
  }

  const input = {
    ...parsed.data,
    expectedRevision: revision.data.revision,
    tenantId,
  };

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      updateTenantEmailSettings(input, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantEmailSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.email.saved"),
    ok: true,
    settings: result.settings,
  };
};

export const sendTenantSmtpTestEmailAction = async (
  _prevState: TenantSmtpTestFormState,
  formData: FormData
): Promise<TenantSmtpTestFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, parsed] = await Promise.all([
    getMessagesFor(locale),
    parseTenantSmtpFormData(formData, locale),
  ]);

  if (!parsed.success) {
    // The fields are the save's, whose Action alone they show an error of, so
    // the test says what is wrong in the message beside its own button.
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    sendTenantSmtpTestEmail({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  return {
    message: t("admin.settings.email.test_sent", {
      recipient: result.recipientEmail,
    }),
    ok: true,
    recipientEmail: result.recipientEmail,
  };
};

/**
 * The longest inbound domain the API stores: the per-message address
 * `contact+<public id>@<domain>` has to fit in a 254-byte mailbox.
 */
const MAX_INBOUND_DOMAIN_LENGTH = 233;

const tenantInboundEmailSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      domain: optionalTrimmedString(
        MAX_INBOUND_DOMAIN_LENGTH,
        t("admin.settings.inbound_email.validation.domain_invalid")
      ),
      enabled: checkboxOnFormSchema,
      provider: requiredTrimmedString(
        t("admin.settings.inbound_email.validation.provider_invalid")
      ),
    })
    .superRefine((input, context) => {
      if (input.enabled && input.domain === "") {
        context.addIssue({
          code: "custom",
          message: t("admin.settings.inbound_email.validation.domain_required"),
          path: ["domain"],
        });
      }
    });
};

export const updateTenantInboundEmailSettingsAction = async (
  _prevState: TenantInboundEmailSettingsFormState,
  formData: FormData
): Promise<TenantInboundEmailSettingsFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantInboundEmailSettingsSchema(locale),
  ]);

  const formFields = {
    domain: "value",
    enabled: "value",
    provider: "value",
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, formFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, formFields, {
      hidden: ["provider"],
      locale,
    });
  }

  const declared = await withAdminSessionReauth(() =>
    getInboundEmailProvider(tenantId, parsed.data.provider, locale)
  );

  if (!declared.ok) {
    return { message: declared.message, ok: false };
  }

  const credentials = toProviderCredentialUpdates(
    formData,
    declared.provider.fields,
    {
      enabled: parsed.data.enabled,
      requiredMessage: t(
        "admin.settings.inbound_email.validation.field_required"
      ),
    }
  );

  if (!credentials.ok) {
    return {
      fieldErrors: credentials.fieldErrors,
      message: t("errors.validation"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      updateTenantInboundEmailSettings(
        {
          domain: parsed.data.domain,
          enabled: parsed.data.enabled,
          fields: credentials.fields,
          provider: declared.provider.id,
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
    return result.domainInvalid
      ? {
          fieldErrors: {
            domain: t("admin.settings.inbound_email.validation.domain_invalid"),
          },
          message: result.message,
          ok: false,
        }
      : { message: result.message, ok: false };
  }

  updateTag(tenantInboundEmailSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.inbound_email.saved"),
    ok: true,
  };
};

const tenantMailEventSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    enabled: checkboxOnFormSchema,
    provider: requiredTrimmedString(
      t("admin.settings.mail_events.validation.provider_invalid")
    ),
  });
};

/**
 * Its `fieldErrors` are keyed by `credential_<field name>`, the name each
 * credential posts as.
 */
export const updateTenantMailEventSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema, revision] = await Promise.all([
    getMessagesFor(locale),
    tenantMailEventSettingsSchema(locale),
    parseExpectedRevision(formData, locale),
  ]);

  const formFields = {
    enabled: "value",
    provider: "value",
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, formFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, formFields, {
      hidden: ["provider"],
      locale,
    });
  }

  if (!revision.success) {
    return {
      message: toFormErrorMessage(revision.error, { locale }),
      ok: false,
    };
  }

  const { enabled } = parsed.data;

  const declared = await withAdminSessionReauth(() =>
    getMailEventProvider(tenantId, parsed.data.provider, locale)
  );

  if (!declared.ok) {
    return { message: declared.message, ok: false };
  }

  const credentials = toProviderCredentialUpdates(
    formData,
    declared.provider.fields,
    {
      enabled,
      requiredMessage: t(
        "admin.settings.mail_events.validation.field_required"
      ),
    }
  );

  if (!credentials.ok) {
    return {
      fieldErrors: credentials.fieldErrors,
      message: t("errors.validation"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      updateTenantMailEventSettings(
        {
          enabled,
          tenantId,
          expectedRevision: revision.data.revision,
          fields: credentials.fields,
          provider: declared.provider.id,
        },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantMailEventSettingsCacheTag(tenantId));

  return { message: t("admin.settings.mail_events.saved"), ok: true };
};
