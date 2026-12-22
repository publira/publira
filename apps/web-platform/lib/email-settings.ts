import { smtpTestFailureErrorMessage } from "@publira/api-client/error-messages";
import {
  rpcErrorDisposition,
  rethrowUnclassifiedRpcError,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { PlatformEmailSettings } from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  resolveAccessToken,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import { rethrowUnauthenticatedRpcError } from "./auth-shared";
import type { CachedRead } from "./cached-read";
import { settleCachedRead } from "./cached-read";
import type { PlatformSmtpSettings } from "./email-settings-shared";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { SECRET_UPDATE_MODE_UNCHANGED } from "./secret-update";
import { platformSettingsFailureMessage } from "./settings-error";
import { stepUpCallOptions } from "./step-up";

export {
  TEST_EMAIL_RECIPIENT_TYPE_CUSTOM,
  TEST_EMAIL_RECIPIENT_TYPE_SELF,
} from "./email-settings-shared";

export type { PlatformSmtpSettings } from "./email-settings-shared";

const settingsFields = [
  "host",
  "port",
  "username",
  "password",
  "encryption",
  "from_address",
  "reply_to",
  "password_update_mode",
  "expected_revision",
  "recipient_type",
  "recipient_email",
].map((field) => ({ field }));

export interface UpdatePlatformSmtpSettingsInput {
  encryption: string;
  /**
   * The revision the form was rendered at, so a save based on values another
   * session has since replaced is refused instead of rolling them back.
   */
  expectedRevision: bigint;
  fromAddress: string;
  host: string;
  locale: Locale;
  password: string;
  passwordUpdateMode: number;
  port: number;
  replyTo: string;
  username: string;
}

export interface SendPlatformSmtpTestInput {
  encryption: string;
  fromAddress: string;
  host: string;
  locale: Locale;
  password: string;
  passwordUpdateMode: number;
  port: number;
  recipientEmail: string;
  recipientType: number;
  replyTo: string;
  username: string;
}

export type PlatformSmtpSettingsResult =
  | { ok: true; settings: PlatformSmtpSettings }
  | {
      /**
       * What the save refused about one field, in the form's words. Only
       * {@link updatePlatformEmailSettings} sets it.
       */
      fieldErrors?: {
        encryption?: string;
        password?: string;
        username?: string;
      };
      message: string;
      ok: false;
    };

export type PlatformSmtpTestResult =
  | { ok: true; recipientEmail: string }
  | { message: string; ok: false };

/**
 * SMTP failures carry the detail an operator needs to fix the settings
 * ("from_address is required"), so validation errors pass the server's own text
 * through. A refused precondition is the save's revision check: the settings
 * moved on since the form was rendered, and only a reload shows what they are
 * now. Other categories take the shared copy — a raw `[internal]` message is
 * not something to show.
 */
const parseErrorMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);
  const genericErrorMessage = t("platform.common.generic_failed");

  return platformSettingsFailureMessage(cause, locale, genericErrorMessage, {
    fields: settingsFields,
    preconditionMessage: t("platform.settings.save_conflict"),
  });
};

const parseSmtpTestErrorMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);
  const fallback = t("platform.common.generic_failed");

  return (
    smtpTestFailureErrorMessage(cause, locale) ??
    platformSettingsFailureMessage(cause, locale, fallback, {
      fields: settingsFields,
    })
  );
};

/**
 * The generated `PlatformEmailSettings` fields {@link toPlatformSmtpSettings}
 * reads.
 */
type RawPlatformEmailSettings = Pick<
  PlatformEmailSettings,
  | "encryption"
  | "fromAddress"
  | "hasPassword"
  | "host"
  | "port"
  | "replyTo"
  | "revision"
  | "username"
>;

const toPlatformSmtpSettings = (
  settings?: RawPlatformEmailSettings
): PlatformSmtpSettings => ({
  encryption: settings?.encryption ?? "",
  fromAddress: settings?.fromAddress ?? "",
  hasPassword: Boolean(settings?.hasPassword),
  host: settings?.host ?? "",
  port: settings?.port ?? 587,
  replyTo: settings?.replyTo ?? "",
  revision: settings?.revision ?? 0n,
  username: settings?.username ?? "",
});

/** The tag the SMTP settings read is filed under, and their save clears. */
export const platformEmailSettingsCacheTag = "platform:email-settings";

const getPlatformEmailSettingsForLocale = async (
  locale: Locale
): Promise<CachedRead<PlatformSmtpSettingsResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformEmailSettingsCacheTag);

  try {
    const response = await apiClient.emailSettings.getPlatformEmailSettings(
      {},
      withServiceHeaders()
    );

    return { ok: true, settings: toPlatformSmtpSettings(response.settings) };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the settings come back as
    // soon as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: await parseErrorMessage(error, locale),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The SMTP settings, for their screen and the setup checklist. The password
 * itself never leaves the API: the answer says only whether one is set.
 *
 * Read with the service credential: the settings are the same for every
 * operator, so one entry serves all of them.
 */
export const getPlatformEmailSettings =
  async (): Promise<PlatformSmtpSettingsResult> => {
    await verifyPlatformSession();

    return settleCachedRead(
      await getPlatformEmailSettingsForLocale(await getLocale())
    );
  };

export const updatePlatformEmailSettings = async (
  input: UpdatePlatformSmtpSettingsInput
): Promise<PlatformSmtpSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.emailSettings.updatePlatformEmailSettings(
      {
        encryption: input.encryption,
        expectedRevision: input.expectedRevision,
        fromAddress: input.fromAddress,
        host: input.host,
        password: input.password,
        passwordUpdateMode: input.passwordUpdateMode,
        port: input.port,
        replyTo: input.replyTo,
        username: input.username,
      },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true, settings: toPlatformSmtpSettings(response.settings) };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    // The one refusal naming the username is a password, entered or kept from
    // the stored settings, with no username to authenticate it.
    if (rpcErrorHasFieldViolation(error, "username")) {
      return {
        fieldErrors: {
          username: t("platform.settings.username_required_with_password"),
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
          encryption: t("platform.settings.username_requires_tls"),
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
          password: t("platform.settings.password_server_changed"),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return {
      message: await parseErrorMessage(error, input.locale),
      ok: false,
    };
  }
};

export const sendPlatformSmtpTestEmail = async (
  input: SendPlatformSmtpTestInput
): Promise<PlatformSmtpTestResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.emailSettings.sendPlatformSmtpTestEmail(
      {
        encryption: input.encryption,
        fromAddress: input.fromAddress,
        host: input.host,
        password: input.password,
        passwordUpdateMode: input.passwordUpdateMode,
        port: input.port,
        recipientEmail: input.recipientEmail,
        recipientType: input.recipientType,
        replyTo: input.replyTo,
        username: input.username,
      },
      buildSessionHeaders(sessionId)
    );

    return { ok: true, recipientEmail: response.recipientEmail };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    // The dialog has no encryption field of its own, so the refusal is its
    // message.
    if (rpcErrorHasFieldViolation(error, "encryption")) {
      return {
        message: t("platform.settings.username_requires_tls"),
        ok: false,
      };
    }

    return {
      message: await parseSmtpTestErrorMessage(error, input.locale),
      ok: false,
    };
  }
};
