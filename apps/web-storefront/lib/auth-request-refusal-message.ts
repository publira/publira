import type { Locale } from "@publira/i18n";

import type { AuthRequestRefusal } from "./auth";
import { getMessagesFor } from "./messages";

/**
 * What a signed-out form says about a request the API did not take.
 * `rejected` gets `rejectedMessage`, the screen's own copy asking the reader to
 * change what they entered or to request a new link. A request held off or not
 * delivered gets the shared copy sign-in uses: what was entered may be right,
 * and sending it again only after a wait is what the reader has to do.
 */
export const authRequestRefusalMessage = async (
  locale: Locale,
  refusal: AuthRequestRefusal,
  rejectedMessage: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  switch (refusal) {
    case "rate-limited": {
      return t("errors.rpc.rate_limited");
    }

    case "unavailable": {
      return t("errors.rpc.unavailable");
    }

    default: {
      return rejectedMessage;
    }
  }
};
