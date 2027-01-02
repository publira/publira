import {
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";

import { getMessagesFor } from "./messages";

/**
 * What a form says about a new password the API refused, when the password in
 * `field` is what it refused, and `undefined` otherwise. A length is worded as
 * the form's own schema words it, so the operator reads the same sentence
 * whichever of the two caught it; only the API knows which passwords are common.
 */
export const passwordRefusalMessage = async (
  cause: unknown,
  field: string,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.passwordTooShort
    )
  ) {
    return t("platform.auth.fields.validation.password_too_short", {
      count: PASSWORD_MIN_LENGTH,
    });
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.passwordTooLong
    )
  ) {
    return t("platform.auth.fields.validation.password_too_long");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.passwordTooCommon
    )
  ) {
    return t("platform.auth.fields.validation.password_too_common");
  }

  return undefined;
};
