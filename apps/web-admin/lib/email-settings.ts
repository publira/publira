import type { TenantEmailSettings } from "@publira/api-client/admin/types";
import {
  rpcErrorMessage,
  smtpTestFailureErrorMessage,
} from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { TenantSmtpSettings } from "./email-settings-shared";
import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import type { SettingsRefusalCopy } from "./settings-error";
import {
  secretEncryptionUnavailableCopy,
  settingsFailureMessage,
} from "./settings-error";
import { stepUpCallOptions } from "./step-up";

export type { TenantSmtpSettings } from "./email-settings-shared";

export interface UpdateTenantSmtpSettingsInput {
  tenantId: string;
  /** {@link TenantSmtpSettings.revision} as the form was rendered with it. */
  expectedRevision: bigint;
  smtpOverrideEnabled: boolean;
  host: string;
  port: number;
  username: string;
  passwordUpdateMode: number;
  password: string;
  encryption: string;
  fromName: string;
  fromAddress: string;
  replyTo: string;
}

export interface SendTenantSmtpTestInput {
  tenantId: string;
  recipientType: number;
  recipientEmail: string;
  smtpOverrideEnabled: boolean;
  host: string;
  port: number;
  username: string;
  passwordUpdateMode: number;
  password: string;
  encryption: string;
  fromName: string;
  fromAddress: string;
  replyTo: string;
}

export type TenantSmtpSettingsResult =
  | { ok: true; settings: TenantSmtpSettings }
  | {
      ok: false;
      message: string;
      /**
       * What the save refused about one field, in the form's words. Only
       * {@link updateTenantEmailSettings} sets it.
       */
      fieldErrors?: {
        encryption?: string;
        password?: string;
        username?: string;
      };
      /**
       * The API rejected the session while reading the settings — the page
       * raises the login redirect. The update path throws instead, so only
       * {@link getTenantEmailSettings} ever sets it.
       */
      requiresSignIn?: boolean;
    };

export type TenantSmtpTestResult =
  | { ok: true; recipientEmail: string }
  | { ok: false; message: string };

/**
 * Tag the email screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved SMTP settings visible in the same session instead of
 * leaving the previous host and sender in the private cache.
 */
export const tenantEmailSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "email-settings");

const smtpPasswordServerChanged = (t: AdminMessageAccessor) =>
  ({
    field: "password",
    fieldReason: RPC_FIELD_VIOLATION_REASON.smtpPasswordServerChanged,
    message: t("admin.settings.email.password_server_changed"),
  }) satisfies SettingsRefusalCopy;

const smtpUsernameRequiresTLS = (t: AdminMessageAccessor) =>
  ({
    field: "encryption",
    fieldReason: RPC_FIELD_VIOLATION_REASON.smtpUsernameRequiresTLS,
    message: t("admin.settings.email.username_requires_tls"),
  }) satisfies SettingsRefusalCopy;

const smtpSettingsRefusals = (t: AdminMessageAccessor) =>
  [
    secretEncryptionUnavailableCopy(t),
    {
      message: t("admin.settings.email.save_conflict"),
      reason: RPC_ERROR_REASON.tenantSettingsChanged,
    },
    smtpPasswordServerChanged(t),
    smtpUsernameRequiresTLS(t),
    {
      field: "username",
      message: t("admin.settings.email.username_required_with_password"),
    },
    { field: "host", message: t("admin.settings.email.host_required") },
    { field: "port", message: t("admin.settings.email.port_invalid") },
    { field: "password", message: t("admin.settings.email.password_required") },
    {
      field: "password_update_mode",
      message: t("admin.settings.email.password_update_invalid"),
    },
    {
      field: "encryption",
      message: t("admin.settings.email.encryption_invalid"),
    },
    {
      field: "from_address",
      message: t("admin.settings.email.from_address_invalid"),
    },
    { field: "reply_to", message: t("admin.settings.email.reply_to_invalid") },
    { field: "expected_revision", message: t("errors.validation") },
  ] satisfies readonly SettingsRefusalCopy[];

const smtpStoredPasswordRefusal = (t: AdminMessageAccessor) =>
  ({
    field: "password",
    fieldReason: RPC_FIELD_VIOLATION_REASON.smtpStoredPasswordUnavailable,
    message: t("admin.settings.email.stored_password_unavailable"),
  }) satisfies SettingsRefusalCopy;

const smtpTestRefusals = (t: AdminMessageAccessor) =>
  [
    smtpStoredPasswordRefusal(t),
    ...smtpSettingsRefusals(t),
    { ...secretEncryptionUnavailableCopy(t), disposition: "invalid-argument" },
    {
      disposition: "precondition",
      field: "smtp_override_enabled",
      message: t("admin.settings.email.test_override_required"),
    },
    {
      field: "recipient_email",
      message: t("admin.settings.email.test_recipient_invalid"),
    },
    {
      field: "recipient_type",
      message: t("admin.settings.email.test_recipient_invalid"),
    },
  ] satisfies readonly SettingsRefusalCopy[];

/**
 * The generated `TenantEmailSettings` fields {@link toTenantSmtpSettings}
 * reads. Naming them against the message type is what makes a proto rename fail
 * here — a restated structural type keeps compiling, and the mapper silently
 * substitutes an empty string for the field it can no longer find.
 */
type RawTenantEmailSettings = Pick<
  TenantEmailSettings,
  | "encryption"
  | "fromAddress"
  | "fromName"
  | "hasPassword"
  | "host"
  | "port"
  | "replyTo"
  | "revision"
  | "smtpOverrideEnabled"
  | "username"
>;

const toTenantSmtpSettings = (
  settings?: RawTenantEmailSettings
): TenantSmtpSettings => ({
  encryption: settings?.encryption ?? "starttls",
  fromAddress: settings?.fromAddress ?? "",
  fromName: settings?.fromName ?? "",
  hasPassword: Boolean(settings?.hasPassword),
  host: settings?.host ?? "",
  port: settings?.port ?? 587,
  replyTo: settings?.replyTo ?? "",
  revision: settings?.revision ?? 0n,
  smtpOverrideEnabled: Boolean(settings?.smtpOverrideEnabled),
  username: settings?.username ?? "",
});

const getTenantEmailSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantSmtpSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);
  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: !sessionId,
    };
  }

  cacheTag(tenantEmailSettingsCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.emailSettings.getTenantEmailSettings(
      {
        tenant: { tenantId: normalizedTenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true, settings: toTenantSmtpSettings(response.settings) };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.email.failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantEmailSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantSmtpSettingsResult> =>
  settleCachedRead(
    await getTenantEmailSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

export type TenantEmailSenderResult =
  | {
      ok: true;
      /** Empty when the settings in force name no sender. */
      fromAddress: string;
    }
  | { ok: false; message: string; requiresSignIn?: boolean };

const getTenantEmailSenderForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantEmailSenderResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);
  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: !sessionId,
    };
  }

  // The sender follows the tenant's SMTP settings, so a save on the email
  // screen has to reach this read as well. The platform's sender is saved in
  // the platform console, which no tag of this app hears; a private entry is
  // kept only in the browser that filled it, for the route's five-minute
  // stale time, so that change shows within five minutes, at once on a reload.
  // A shorter stale time would take the route out of its App Shell.
  cacheTag(tenantEmailSettingsCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.emailSettings.getTenantEmailSender(
      { tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return { fromAddress: response.fromAddress, ok: true };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.email.sender_load_failed"),
        { locale }
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The address the tenant's mail is sent from: its own sender while its SMTP
 * override is on, the platform's otherwise, which no other read shows a
 * tenant.
 */
export const getTenantEmailSender = async (
  tenantId: string,
  locale: Locale
): Promise<TenantEmailSenderResult> =>
  settleCachedRead(
    await getTenantEmailSenderForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

export const updateTenantEmailSettings = async (
  input: UpdateTenantSmtpSettingsInput,
  locale: Locale
): Promise<TenantSmtpSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.emailSettings.updateTenantEmailSettings(
      {
        encryption: input.encryption,
        expectedRevision: input.expectedRevision,
        fromAddress: input.fromAddress,
        fromName: input.fromName,
        host: input.host,
        password: input.password,
        passwordUpdateMode: input.passwordUpdateMode,
        port: input.port,
        replyTo: input.replyTo,
        smtpOverrideEnabled: input.smtpOverrideEnabled,
        tenant: { tenantId: normalizedTenantId },
        username: input.username,
      },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true, settings: toTenantSmtpSettings(response.settings) };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    // The one refusal naming the username is a password, entered or kept from
    // the stored settings, with no username to authenticate it.
    if (rpcErrorHasFieldViolation(error, "username")) {
      return {
        fieldErrors: {
          username: t("admin.settings.email.username_required_with_password"),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    const usernameRequiresTLS = smtpUsernameRequiresTLS(t);

    if (
      rpcErrorHasFieldViolation(
        error,
        usernameRequiresTLS.field,
        usernameRequiresTLS.fieldReason
      ) ||
      (input.encryption === "none" &&
        input.username.trim() !== "" &&
        rpcErrorHasFieldViolation(error, "encryption"))
    ) {
      return {
        fieldErrors: { encryption: usernameRequiresTLS.message },
        message: t("errors.validation"),
        ok: false,
      };
    }

    const passwordServerChanged = smtpPasswordServerChanged(t);

    if (
      rpcErrorHasFieldViolation(
        error,
        passwordServerChanged.field,
        passwordServerChanged.fieldReason
      )
    ) {
      return {
        fieldErrors: { password: passwordServerChanged.message },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.email.failed"),
        locale,
        smtpSettingsRefusals(t)
      ),
      ok: false,
    };
  }
};

export const sendTenantSmtpTestEmail = async (
  input: SendTenantSmtpTestInput,
  locale: Locale
): Promise<TenantSmtpTestResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.emailSettings.sendTenantSmtpTestEmail(
      {
        encryption: input.encryption,
        fromAddress: input.fromAddress,
        fromName: input.fromName,
        host: input.host,
        password: input.password,
        passwordUpdateMode: input.passwordUpdateMode,
        port: input.port,
        recipientEmail: input.recipientEmail,
        recipientType: input.recipientType,
        replyTo: input.replyTo,
        smtpOverrideEnabled: input.smtpOverrideEnabled,
        tenant: { tenantId: normalizedTenantId },
        username: input.username,
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true, recipientEmail: response.recipientEmail };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const rules =
      input.encryption === "none" && input.username.trim() !== ""
        ? [
            {
              field: "encryption",
              message: smtpUsernameRequiresTLS(t).message,
            } satisfies SettingsRefusalCopy,
            ...smtpTestRefusals(t),
          ]
        : smtpTestRefusals(t);

    return {
      message:
        smtpTestFailureErrorMessage(error, locale) ??
        settingsFailureMessage(
          error,
          t("admin.settings.email.failed"),
          locale,
          rules
        ),
      ok: false,
    };
  }
};
