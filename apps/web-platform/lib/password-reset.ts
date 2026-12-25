import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { io } from "next/cache";

import { apiClient, buildClientAddressHeaders } from "./api-client";
import { getMessagesFor } from "./messages";
import { passwordRefusalMessage } from "./password-refusal";

export type PlatformPasswordResetRequestResult =
  | {
      ok: true;
      requested: boolean;
    }
  | {
      ok: false;
      message: string;
    };

export type PlatformPasswordResetConfirmResult =
  | {
      ok: true;
      confirmed: boolean;
    }
  | {
      ok: false;
      message: string;
      /** `password` is a new password the API does not take. */
      reason: "expired" | "invalid" | "password" | "system";
    };

export const requestPlatformPasswordReset = async (
  email: string,
  locale: Locale
): Promise<PlatformPasswordResetRequestResult> => {
  const normalizedEmail = email.trim();

  if (!normalizedEmail) {
    const t = await getMessagesFor(locale);

    return {
      message: t("platform.auth.fields.email_required"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.auth.requestPasswordReset(
      { email: normalizedEmail },
      await buildClientAddressHeaders()
    );

    return {
      ok: true,
      requested: response.requested,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(
        error,
        t("platform.auth.errors.reset_request_failed"),
        {
          locale,
          overrides: {
            // Email is the only field this call takes.
            "invalid-argument": t(
              "platform.auth.errors.reset_request_invalid_email"
            ),
          },
        }
      ),
      ok: false,
    };
  }
};

/** What the link a mail carried can still do. */
export interface PlatformPasswordResetLink {
  /**
   * Whether it can set the account up with a provider account in place of a
   * password: the account was just added and has never had a way to sign in.
   */
  acceptsProvider: boolean;
  valid: boolean;
}

/**
 * Read a mailed link without spending it, or `null` when the API could not
 * say, which leaves setting a password to tell. A screen reads it while it
 * renders, so it is marked as I/O the way `resolveAccessToken` is.
 */
export const readPlatformPasswordResetLink = async (
  token: string
): Promise<PlatformPasswordResetLink | null> => {
  await io();

  try {
    const response = await apiClient.auth.verifyPasswordResetToken(
      { token },
      await buildClientAddressHeaders()
    );

    return { acceptsProvider: response.acceptsIdToken, valid: response.valid };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return null;
  }
};

export const confirmPlatformPasswordReset = async (
  token: string,
  newPassword: string,
  locale: Locale
): Promise<PlatformPasswordResetConfirmResult> => {
  const normalizedToken = token.trim();
  const t = await getMessagesFor(locale);

  if (!normalizedToken) {
    return {
      message: t("platform.auth.errors.reset_link_invalid"),
      ok: false,
      reason: "invalid",
    };
  }

  if (!newPassword.trim()) {
    return {
      message: t("platform.auth.errors.new_password_required"),
      ok: false,
      reason: "system",
    };
  }

  try {
    const response = await apiClient.auth.confirmPasswordReset(
      {
        newPassword,
        token: normalizedToken,
      },
      await buildClientAddressHeaders()
    );

    return {
      confirmed: response.confirmed,
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    const disposition = rpcErrorDisposition(error);
    // Checked before the link: the API refuses the password before it reads
    // the link, and leaves the link unspent for a second try.
    const passwordRefusal = passwordRefusalMessage(t, error, "new_password");

    if (passwordRefusal) {
      return { message: passwordRefusal, ok: false, reason: "password" };
    }

    // The link is unspent, and still sets the account up with a provider.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.passwordSignInDisabled)) {
      return {
        message: t("platform.auth.errors.password_sign_in_off"),
        ok: false,
        reason: "password",
      };
    }

    if (disposition === "precondition") {
      return {
        message: t("platform.auth.errors.reset_link_expired"),
        ok: false,
        reason: "expired",
      };
    }

    // An unknown token and a malformed one both mean "start over".
    if (disposition === "not-found" || disposition === "invalid-argument") {
      return {
        message: t("platform.auth.errors.reset_link_invalid"),
        ok: false,
        reason: "invalid",
      };
    }

    return {
      message: t("platform.auth.errors.reset_confirm_failed"),
      ok: false,
      reason: "system",
    };
  }
};
