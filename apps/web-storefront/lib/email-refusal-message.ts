import type { Locale } from "@publira/i18n";

import type { EmailRefusal } from "./auth";
import { getMessagesFor } from "./messages";
import type { SettingsNotice } from "./settings-notice";

/**
 * What a form says about an address the tenant refuses, or `fallback` when the
 * address was not what the API refused. Sign-up and the email change word it
 * alike: either way the reader is asked for another address.
 */
export const emailRefusalMessage = async (
  locale: Locale,
  refusal: EmailRefusal | undefined,
  fallback: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (refusal) {
    case "disposable_domain": {
      return t("storefront.auth.errors.email_disposable_domain");
    }

    case "refused": {
      return t("storefront.auth.errors.email_refused");
    }

    default: {
      return fallback;
    }
  }
};

/**
 * {@link emailRefusalMessage} for a refusal a settings screen reports after a
 * redirect, as the notice it words.
 */
export const emailRefusalNotice = (
  refusal: EmailRefusal | undefined,
  fallback: SettingsNotice
): SettingsNotice => {
  switch (refusal) {
    case "disposable_domain": {
      return "email_disposable_domain";
    }

    case "refused": {
      return "email_refused";
    }

    default: {
      return fallback;
    }
  }
};
