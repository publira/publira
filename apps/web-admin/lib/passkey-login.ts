/**
 * The console's side of a sign-in with a passkey and no password. A passkey
 * that answers the step after the password is `lib/mfa.ts`'s.
 */

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { apiClient, withClientAddressHeaders } from "./api-client";
import { getMessagesFor } from "./messages";
import { toAdminSession } from "./session-cookie";
import type { AdminSession } from "./session-cookie";

export type AdminPasskeyLoginStartResult =
  | {
      ok: true;
      /** The options the browser asks the authenticator with, as JSON. */
      optionsJson: string;
    }
  | { ok: false; message: string };

export type AdminPasskeyLoginResult =
  | { ok: true; session: AdminSession }
  | { ok: false; message: string };

const passkeyLoginFailureMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.passkeySignInNotEnabled)) {
    return t("admin.auth.errors.passkey_sign_in_not_enabled");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaLocked)) {
    return t("admin.auth.mfa.errors.locked");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.passwordSignInDisabled)) {
    return t("admin.auth.errors.password_sign_in_off");
  }

  const failed = t("admin.auth.passkey_failed");

  // The release before this one's server does not have the RPCs, and the
  // password form beside the button still works against it.
  if (isRpcError(cause, Code.Unimplemented)) {
    return failed;
  }

  rethrowUnclassifiedRpcError(cause);

  return rpcErrorMessage(cause, failed, {
    locale,
    overrides: { "invalid-argument": failed, unauthenticated: failed },
  });
};

/** Begin a sign-in that names no account: the passkey it is answered with does. */
export const beginAdminPasskeyLogin = async (
  tenantId: string,
  locale: Locale
): Promise<AdminPasskeyLoginStartResult> => {
  try {
    const response = await apiClient.auth.beginPasskeyLogin(
      { tenant: { tenantId } },
      await withClientAddressHeaders()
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
 * Exchange the assertion made over what {@link beginAdminPasskeyLogin}
 * answered for a session.
 */
export const finishAdminPasskeyLogin = async (
  tenantId: string,
  credentialJson: string,
  locale: Locale
): Promise<AdminPasskeyLoginResult> => {
  try {
    const response = await apiClient.auth.finishPasskeyLogin(
      { credentialJson, tenant: { tenantId } },
      await withClientAddressHeaders()
    );

    const session = toAdminSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    if (!session) {
      const t = await getMessagesFor(locale);

      return { message: t("admin.auth.login_processing_failed"), ok: false };
    }

    return { ok: true, session };
  } catch (error) {
    return {
      message: await passkeyLoginFailureMessage(error, locale),
      ok: false,
    };
  }
};
