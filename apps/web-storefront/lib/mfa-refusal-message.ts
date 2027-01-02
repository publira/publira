import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { getMessagesFor } from "./messages";
import type { MfaChangeOutcome } from "./mfa";
import type { MfaCodeRefusal } from "./mfa-shared";
import { rpcNotice } from "./rpc-notice";
import type { SettingsNotice } from "./settings-notice";

/**
 * Which codes a field takes: one from the authenticator app alone, where the
 * point is proving the authenticator; a recovery code alone, on the code
 * step's recovery form; or either, where the point is proving the account.
 */
export type MfaCodeAccepts =
  | "authenticator"
  | "authenticator_or_recovery"
  | "recovery";

const invalidCodeMessage = async (
  locale: Locale,
  accepts: MfaCodeAccepts
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (accepts) {
    case "authenticator": {
      return t("storefront.auth.two_step.errors.invalid_code");
    }

    case "authenticator_or_recovery": {
      return t("storefront.auth.two_step.errors.invalid_code_or_recovery_code");
    }

    case "recovery": {
      return t("storefront.auth.two_step.errors.invalid_recovery_code");
    }

    default: {
      return accepts satisfies never;
    }
  }
};

/**
 * The wording of a code the API refused, for the kind of code the field asked
 * for: the code step and the forms under **Security** all say the same.
 */
export const mfaRefusalMessage = async (
  locale: Locale,
  refusal: MfaCodeRefusal,
  accepts: MfaCodeAccepts
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (refusal) {
    case "locked": {
      return t("storefront.auth.two_step.errors.locked");
    }

    case "rate_limited": {
      return t("errors.rpc.rate_limited");
    }

    case "invalid_code": {
      return await invalidCodeMessage(locale, accepts);
    }

    default: {
      return refusal satisfies never;
    }
  }
};

/**
 * The wording of a refused attempt to turn multi-factor authentication off. A wrong
 * password is `invalid_argument` on `password`. A fresh sign-in is spent
 * before the code is checked, so a refused one asks for another; the code
 * field takes a recovery code too, so a wrong code is worded for either.
 */
export const mfaDisableRefusalMessage = async (
  locale: Locale,
  refusal: Extract<MfaChangeOutcome, { ok: false }>,
  confirmedWith: "fresh_sign_in" | "password"
): Promise<string> => {
  if ("code" in refusal) {
    return await mfaRefusalMessage(
      locale,
      refusal.code,
      "authenticator_or_recovery"
    );
  }

  const t = await getMessagesFor(locale);

  if (
    confirmedWith === "password" &&
    rpcErrorDisposition(refusal.error) === "invalid-argument" &&
    rpcErrorHasFieldViolation(refusal.error, "password")
  ) {
    return t("storefront.settings.errors.mfa_disable_wrong_password");
  }

  if (
    rpcErrorHasReason(refusal.error, RPC_ERROR_REASON.mfaLastRequiredFactor)
  ) {
    return t("storefront.settings.errors.mfa_disable_in_console");
  }

  return rpcErrorMessage(
    refusal.error,
    t("storefront.settings.mfa_disable_failed"),
    {
      locale,
      overrides:
        confirmedWith === "password"
          ? undefined
          : {
              "invalid-argument": t(
                "storefront.settings.errors.mfa_disable_unconfirmed"
              ),
            },
    }
  );
};

/**
 * {@link mfaDisableRefusalMessage} for a refusal of the fresh sign-in, which
 * the security settings report after the provider's redirect, as the notice
 * they word.
 */
export const mfaDisableWithSignInRefusalNotice = (
  refusal: Extract<MfaChangeOutcome, { ok: false }>
): SettingsNotice => {
  if ("code" in refusal) {
    switch (refusal.code) {
      case "locked": {
        return "mfa_locked";
      }

      case "rate_limited": {
        return "rate_limited";
      }

      case "invalid_code": {
        return "mfa_invalid_code";
      }

      default: {
        return refusal.code satisfies never;
      }
    }
  }

  if (
    rpcErrorHasReason(refusal.error, RPC_ERROR_REASON.mfaLastRequiredFactor)
  ) {
    return "mfa_disable_in_console";
  }

  return rpcNotice(refusal.error, "mfa_disable_failed", {
    "invalid-argument": "mfa_disable_unconfirmed",
  });
};
