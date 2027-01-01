/**
 * Stands in for Stripe during an E2E run: the API calls publira server and the
 * worker make, the pages a reader pays and manages a subscription on, and the
 * signed events that report what happened. publira server reaches the API
 * through `PUBLIRA_STRIPE_API_URL`, which `e2e/scripts/lib.sh` points here.
 *
 * Everything is kept in memory and by secret key, as each Stripe account keeps
 * its own, so a suite that starts over on a stack that already ran it uses a
 * secret key of its own: the old one still answers its idempotency keys with
 * the sessions the suite paid before.
 */
import { standIn } from "@publira/emulator-shared/stand-in";

import { underSecretKey } from "./api.ts";
import type { StripeEnv } from "./api.ts";
import { billingPortalRoutes } from "./billing-portal.ts";
import { checkoutSessionRoutes } from "./checkout-sessions.ts";
import { couponRoutes } from "./coupons.ts";
import { invoiceRoutes } from "./invoices.ts";
import { paymentIntentRoutes } from "./payment-intents.ts";
import { priceRoutes } from "./prices.ts";
import { refundRoutes } from "./refunds.ts";
import { createState } from "./state.ts";
import { subscriptionChangeRoutes } from "./subscription-changes.ts";
import { subscriptionRoutes } from "./subscriptions.ts";
import { webhookRoutes } from "./webhooks.ts";

/**
 * A stand-in that is reached at `origin` and holds nothing yet.
 *
 * Every call but the pages is made under a secret key: Stripe's own under
 * `/v1/`, and the registration of a payment intent, the report of its refunds,
 * and the change of a subscription, which a spec makes on behalf of an account
 * as Stripe's dashboard and Stripe itself would.
 */
export const createApp = (origin: string) => {
  const state = createState(origin);

  return standIn<StripeEnv>()
    .use(async (c, next) => {
      c.set("state", state);

      return await next();
    })
    .use("/v1/*", underSecretKey)
    .on(
      "POST",
      ["/payment-intents", "/refund-events", "/subscription-changes"],
      underSecretKey
    )
    .route("/", billingPortalRoutes)
    .route("/", checkoutSessionRoutes)
    .route("/", couponRoutes)
    .route("/", invoiceRoutes)
    .route("/", paymentIntentRoutes)
    .route("/", priceRoutes)
    .route("/", refundRoutes)
    .route("/", subscriptionChangeRoutes)
    .route("/", subscriptionRoutes)
    .route("/", webhookRoutes);
};
