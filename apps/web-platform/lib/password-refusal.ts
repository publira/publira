import {
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";

import { getMessagesFor } from "./messages";

/**
 * What a form says about a new password the API refused for its length, when
 * the password in `field` is what it refused, and `undefined` otherwise. It is
 * the wording the form's own schema uses, so the operator reads the same
 * sentence whichever of the two caught it.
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

  return undefined;
};
