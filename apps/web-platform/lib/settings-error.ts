import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import type { PlatformMessageKey } from "./locale";
import { getMessagesFor } from "./messages";

interface PlatformSettingsFailureOptions {
  fields?: readonly { field: string; key?: PlatformMessageKey }[];
  preconditionMessage?: string;
}

// The API's refusal text is English, so its stable details select console copy.
export const platformSettingsFailureMessage = async (
  cause: unknown,
  locale: Locale,
  fallback: string,
  options: PlatformSettingsFailureOptions = {}
): Promise<string> => {
  const t = await getMessagesFor(locale);
  const disposition = rpcErrorDisposition(cause);

  if (disposition === "invalid-argument") {
    let hasSettingsFieldViolation = false;

    for (const { field, key } of options.fields ?? []) {
      if (rpcErrorHasFieldViolation(cause, field)) {
        hasSettingsFieldViolation = true;

        if (key) {
          return t(key);
        }
      }
    }

    if (hasSettingsFieldViolation) {
      return t("errors.validation");
    }
  }

  if (
    disposition === "precondition" &&
    rpcErrorHasReason(cause, RPC_ERROR_REASON.defaultCurrencyLocked)
  ) {
    return t("platform.settings.default_currency_locked");
  }

  if (
    disposition === "precondition" &&
    rpcErrorHasReason(cause, RPC_ERROR_REASON.secretEncryptionUnavailable)
  ) {
    return t("platform.common.secret_encryption_unavailable");
  }

  const overrides = options.preconditionMessage
    ? { precondition: options.preconditionMessage }
    : {};

  return rpcErrorMessage(cause, fallback, { locale, overrides });
};
