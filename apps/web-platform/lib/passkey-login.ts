/**
 * The console's side of a sign-in with a passkey and no password. A passkey
 * that answers the step after the password is `lib/mfa.ts`'s.
 */

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { apiClient, buildClientAddressHeaders } from "./api-client";
import { getMessagesFor } from "./messages";
import { arePasskeysUnavailable } from "./mfa";
import { toPlatformSession } from "./session-cookie";
import type { PlatformSession } from "./session-cookie";

export type PlatformPasskeyLoginStartResult =
  | {
      ok: true;
      /** The options the browser asks the authenticator with, as JSON. */
      optionsJson: string;
    }
  | { ok: false; message: string };

export type PlatformPasskeyLoginResult =
  | { ok: true; session: PlatformSession }
  | { ok: false; message: string };

const passkeyLoginFailureMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.passkeySignInNotEnabled)) {
    return t("platform.auth.errors.passkey_sign_in_not_enabled");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaLocked)) {
    return t("platform.auth.mfa.errors.locked");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.passwordSignInDisabled)) {
    return t("platform.auth.errors.password_sign_in_off");
  }

  // The password form beside the button still works against such a server.
  if (arePasskeysUnavailable(cause)) {
    return t("platform.auth.errors.passkeys_unavailable");
  }

  const failed = t("platform.auth.login.passkey_failed");

  rethrowUnclassifiedRpcError(cause);

  return rpcErrorMessage(cause, failed, {
    locale,
    overrides: { "invalid-argument": failed, unauthenticated: failed },
  });
};

/** Begin a sign-in that names no account: the passkey it is answered with does. */
export const beginPlatformPasskeyLogin = async (
  locale: Locale
): Promise<PlatformPasskeyLoginStartResult> => {
  try {
    const response = await apiClient.auth.beginPasskeyLogin(
      {},
      await buildClientAddressHeaders()
    );

    return { ok: true, optionsJson: response.requestOptionsJson };
  } catch (error) {
    return {
      message: await passkeyLoginFailureMessage(error, locale),
      ok: false,
    };
  }
};

/**
 * Exchange the assertion made over what {@link beginPlatformPasskeyLogin}
 * answered for a session.
 */
export const finishPlatformPasskeyLogin = async (
  credentialJson: string,
  locale: Locale
): Promise<PlatformPasskeyLoginResult> => {
  try {
    const response = await apiClient.auth.finishPasskeyLogin(
      { credentialJson },
      await buildClientAddressHeaders()
    );

    const session = toPlatformSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    if (!session) {
      const t = await getMessagesFor(locale);

      return { message: t("platform.auth.login.processing_failed"), ok: false };
    }

    return { ok: true, session };
  } catch (error) {
    return {
      message: await passkeyLoginFailureMessage(error, locale),
      ok: false,
    };
  }
};
