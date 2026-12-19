import type { TenantEmailSettings } from "@publira/api-client/admin/types";
import {
  rpcErrorMessage,
  smtpTestFailureErrorMessage,
} from "@publira/api-client/error-messages";
import {
  RPC_ERROR_REASON,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
  rpcErrorRawMessage,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import {
  isUnauthenticatedError,
  rethrowUnauthenticatedRpcError,
} from "./admin-auth-shared";
import { apiClient, withSessionHeaders } from "./api";
import type { CachedRead } from "./cached-read";
import { settleCachedRead } from "./cached-read";
import type { TenantSmtpSettings } from "./email-settings-shared";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { SECRET_UPDATE_MODE_UNCHANGED } from "./secret-update";
import { getAccessToken } from "./session";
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
  `tenant:${tenantId.trim()}:email-settings`;

/**
 * SMTP failures carry the detail an operator needs to fix the settings ("dial
 * tcp: connection refused", "from_address is required"), so validation and
 * precondition errors pass the server's own text through. Other categories take
 * the shared copy — a raw `[internal]` message is not something to show.
 */
const parseErrorMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);
  const fallback = t("admin.settings.email.failed");
  const serverMessage = rpcErrorRawMessage(cause)?.trim() || fallback;

  return rpcErrorMessage(cause, fallback, {
    locale,
    overrides: {
      "invalid-argument": serverMessage,
      precondition: serverMessage,
    },
  });
};

const parseSmtpTestErrorMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);
  const fallback = t("admin.settings.email.failed");

  return (
    smtpTestFailureErrorMessage(cause, locale) ??
    rpcErrorMessage(cause, fallback, {
      locale,
      overrides: { precondition: fallback },
    })
  );
};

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
      message: await parseErrorMessage(error, locale),
      ok: false,
      requiresSignIn: isUnauthenticatedError(error),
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
      requiresSignIn: isUnauthenticatedError(error),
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

    // Checked before the server's own precondition text passes through: this
    // refusal is the form being stale, which only a reload mends.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.tenantSettingsChanged)) {
      return { message: t("admin.settings.email.save_conflict"), ok: false };
    }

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

    // The select offers only the encryptions the API takes, so the one refusal
    // naming the encryption is None beside a username.
    if (rpcErrorHasFieldViolation(error, "encryption")) {
      return {
        fieldErrors: {
          encryption: t("admin.settings.email.username_requires_tls"),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    // The form keeps the stored password only while it is not opened for
    // editing, and the server keeps it only for the server it was saved for,
    // so a kept password refused is one saved for another server.
    if (
      input.passwordUpdateMode === SECRET_UPDATE_MODE_UNCHANGED &&
      rpcErrorHasFieldViolation(error, "password")
    ) {
      return {
        fieldErrors: {
          password: t("admin.settings.email.password_server_changed"),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return { message: await parseErrorMessage(error, locale), ok: false };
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

    // The dialog has no username or encryption field of its own, so the
    // refusal is its message.
    if (rpcErrorHasFieldViolation(error, "username")) {
      return {
        message: t("admin.settings.email.username_required_with_password"),
        ok: false,
      };
    }

    if (rpcErrorHasFieldViolation(error, "encryption")) {
      return {
        message: t("admin.settings.email.username_requires_tls"),
        ok: false,
      };
    }

    return {
      message: await parseSmtpTestErrorMessage(error, locale),
      ok: false,
    };
  }
};
