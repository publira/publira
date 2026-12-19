import { PATH_LOCALE_LANG_SCRIPT } from "@publira/i18n";
import { contentSecurityPolicy } from "@publira/utils/content-security-policy";

import { GOOGLE_TAG_ORIGIN } from "./google-tag-scripts";
import { PAIDY_CHECKOUT_SCRIPT_URL } from "./paidy-checkout-script";
import { THEME_PREFERENCE_SCRIPT } from "./theme-preference";

export const storefrontContentSecurityPolicy = (
  serverContainerOrigin?: string
): string =>
  contentSecurityPolicy({
    inlineScripts: [PATH_LOCALE_LANG_SCRIPT, THEME_PREFERENCE_SCRIPT],
    scriptSources: [
      GOOGLE_TAG_ORIGIN,
      // Tag Assistant preview and Google Ads tags can load their own scripts.
      "https://tagmanager.google.com",
      "https://www.googleadservices.com",
      "https://www.google.com",
      PAIDY_CHECKOUT_SCRIPT_URL,
      ...(serverContainerOrigin ? [serverContainerOrigin] : []),
    ],
  });
