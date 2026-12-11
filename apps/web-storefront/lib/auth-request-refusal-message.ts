import type { AuthRequestRefusal } from "./auth";
import type { StorefrontMessageAccessor } from "./messages";

/**
 * What a signed-out form says about a request the API did not take.
 * `rejected` gets `rejectedMessage`, the screen's own copy asking the reader to
 * change what they entered or to request a new link. A request held off or not
 * delivered gets the shared copy sign-in uses: what was entered may be right,
 * and sending it again only after a wait is what the reader has to do.
 */
export const authRequestRefusalMessage = (
  t: StorefrontMessageAccessor,
  refusal: AuthRequestRefusal,
  rejectedMessage: string
): string => {
  switch (refusal) {
    case "rate-limited": {
      return t("errors.rpc.rate-limited");
    }

    case "unavailable": {
      return t("errors.rpc.unavailable");
    }

    default: {
      return rejectedMessage;
    }
  }
};
