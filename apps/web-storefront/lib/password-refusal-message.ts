import type { Locale } from "@publira/i18n";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";

import type { PasswordRefusal } from "./auth";
import { getMessagesFor } from "./messages";
import type { SettingsNotice } from "./settings-notice";

/**
 * What a form says about a new password the API refused for its length, or
 * `fallback` when the password was not what it refused. It is the wording the
 * form's own schema uses, so the reader reads the same sentence whichever of
 * the two caught it.
 */
export const passwordRefusalMessage = async (
  locale: Locale,
  refusal: PasswordRefusal | undefined,
  fallback: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (refusal) {
    case "too_short": {
      return t("storefront.auth.fields.validation.password_too_short", {
        count: PASSWORD_MIN_LENGTH,
      });
    }

    case "too_long": {
      return t("storefront.auth.fields.validation.password_too_long");
    }

    default: {
      return fallback;
    }
  }
};

/**
 * {@link passwordRefusalMessage} for a refusal a settings screen reports after
 * a redirect, as the notice it words.
 */
export const passwordRefusalNotice = (
  refusal: PasswordRefusal | undefined,
  fallback: SettingsNotice
): SettingsNotice => {
  switch (refusal) {
    case "too_short": {
      return "password_too_short";
    }

    case "too_long": {
      return "password_too_long";
    }

    default: {
      return fallback;
    }
  }
};
