/** The customer portal, whose page links back to the site. */
import { page } from "@publira/emulator-shared/stand-in";
import { Hono } from "hono";
import { html } from "hono/html";

import { answerError, formOf, randomId } from "./api.ts";
import type { StripeEnv } from "./api.ts";

/** A session of the customer portal, which returns the reader to `returnURL`. */
export interface BillingPortalSession {
  customer: string;
  id: string;
  returnURL: string;
}

export const billingPortalRoutes = new Hono<StripeEnv>()
  .post("/v1/billing_portal/sessions", async (c) => {
    const { state } = c.var;
    const form = await formOf(c.req);

    const portal: BillingPortalSession = {
      customer: form.get("customer") ?? "",
      id: randomId("bps_test_"),
      returnURL: form.get("return_url") ?? "",
    };

    if (!portal.customer || !URL.canParse(portal.returnURL)) {
      return answerError(c, 400, "A customer and a return URL are required.");
    }

    state.portals.set(portal.id, portal);

    return c.json({
      customer: portal.customer,
      id: portal.id,
      livemode: false,
      object: "billing_portal.session",
      return_url: portal.returnURL,
      url: `${state.origin}/billing/${portal.id}`,
    });
  })
  /** The page a portal session's `url` names, which leads back to the site. */
  .get("/billing/:id", (c) => {
    const portal = c.var.state.portals.get(c.req.param("id"));

    return portal
      ? c.html(
          page(
            "Billing",
            html`<h1>Billing</h1>
              <a href="${portal.returnURL}">Return to the site</a>`
          )
        )
      : c.text("no such billing portal session", 404);
  });
