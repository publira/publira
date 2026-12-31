/** The customer portal, whose page links back to the site. */
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  answer,
  answerJSON,
  escapeHTML,
  page,
  readBody,
} from "@publira/emulator-shared/stand-in";

import { answerError, origin, randomId } from "./api.ts";

/** A session of the customer portal, which returns the reader to `returnURL`. */
interface BillingPortalSession {
  customer: string;
  id: string;
  returnURL: string;
}

const portals = new Map<string, BillingPortalSession>();

export const createBillingPortalSession = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));

  const portal: BillingPortalSession = {
    customer: form.get("customer") ?? "",
    id: randomId("bps_test_"),
    returnURL: form.get("return_url") ?? "",
  };

  if (!portal.customer || !URL.canParse(portal.returnURL)) {
    answerError(response, 400, "A customer and a return URL are required.");

    return;
  }

  portals.set(portal.id, portal);
  answerJSON(response, 200, {
    customer: portal.customer,
    id: portal.id,
    livemode: false,
    object: "billing_portal.session",
    return_url: portal.returnURL,
    url: `${origin}/billing/${portal.id}`,
  });
};

/** The page a portal session's `url` names, which leads back to the site. */
const billingPortalPage = (portal: BillingPortalSession): string =>
  page(
    "Billing",
    `<h1>Billing</h1>
<a href="${escapeHTML(portal.returnURL)}">Return to the site</a>`
  );

/** The page a portal session's `url` names, shown with GET. */
export const showBillingPortal = (
  id: string,
  _request: IncomingMessage,
  response: ServerResponse
): void => {
  const portal = portals.get(id);

  if (!portal) {
    answer(response, 404, "text/plain", "no such billing portal session");

    return;
  }

  answer(response, 200, "text/html; charset=utf-8", billingPortalPage(portal));
};
