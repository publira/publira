import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { apiClient, buildSessionHeaders } from "./api-client";
import { getMessagesFor } from "./messages";
import { passwordRefusalMessage } from "./password-refusal";
import { resolveAccessToken } from "./session";
import { toPlatformSession } from "./session-cookie";
import type { PlatformSession } from "./session-cookie";

export interface PasswordChangeFieldErrors {
  currentPassword?: string;
  newPassword?: string;
}

export type PlatformPasswordChangeResult =
  | { fieldErrors?: PasswordChangeFieldErrors; message: string; ok: false }
  /** `session` replaces the one the call was made on, which the change ended. */
  | { ok: true; session: PlatformSession };

/** What the API refused about one of the two passwords, if it named one. */
const refusedFields = async (
  cause: unknown,
  locale: Locale
): Promise<PasswordChangeFieldErrors | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "current_password")) {
    return { currentPassword: t("platform.settings.errors.wrong_password") };
  }

  if (rpcErrorHasFieldViolation(cause, "new_password")) {
    return {
      newPassword:
        (await passwordRefusalMessage(cause, "new_password", locale)) ??
        t("platform.settings.validation.password_change_unchanged"),
    };
  }

  return undefined;
};

/** Replace the signed-in operator's password, proven with the current one. */
export const changePlatformPassword = async (
  currentPassword: string,
  newPassword: string,
  locale: Locale
): Promise<PlatformPasswordChangeResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.auth.changePassword(
      { currentPassword, newPassword },
      buildSessionHeaders(accessToken)
    );

    const session = toPlatformSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    // The password has changed by now, so this is no refusal to show on the
    // form.
    if (!session) {
      throw new Error("The API changed the password but answered no session.");
    }

    return { ok: true, session };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const fieldErrors = await refusedFields(error, locale);

    if (fieldErrors) {
      return { fieldErrors, message: t("errors.validation"), ok: false };
    }

    return {
      message: rpcErrorMessage(
        error,
        t("platform.settings.password_change_failed"),
        { locale }
      ),
      ok: false,
    };
  }
};
