/**
 * The payments an account took: those the checkout page and the renewals
 * paid, and those a spec registered with `POST /payment-intents` for the
 * payment ID a scenario seeds, which Stripe's own API has no call for.
 */
import { Hono } from "hono";

import { answerError, nowSeconds } from "./api.ts";
import type { StripeEnv } from "./api.ts";

/** A payment intent paid in full, and what has been refunded of it since. */
export interface PaymentIntent {
  amount: number;
  /** Unix seconds; when it was paid, which dates its balance transaction. */
  created: number;
  currency: string;
  id: string;
  /**
   * Whether it stands for a live payment. Every payment the stand-in takes is
   * a test one, as a test key's are; a spec registers a live one for a
   * purchase a scenario seeded live, so that the two meet in a
   * reconciliation, which matches test payments with test purchases only.
   */
  livemode: boolean;
  refunded: number;
}

/** The one charge a payment intent paid in full was settled by. */
export const chargeObject = (intent: PaymentIntent) => ({
  amount: intent.amount,
  amount_refunded: intent.refunded,
  created: intent.created,
  currency: intent.currency,
  id: `ch_${intent.id}`,
  livemode: intent.livemode,
  object: "charge",
  payment_intent: intent.id,
  refunded: intent.refunded >= intent.amount,
  status: "succeeded",
});

/** A payment intent with its latest charge expanded, as the provider asks. */
const paymentIntentObject = (intent: PaymentIntent) => ({
  amount: intent.amount,
  currency: intent.currency,
  id: intent.id,
  latest_charge: chargeObject(intent),
  livemode: intent.livemode,
  object: "payment_intent",
  status: "succeeded",
});

/** The body of `POST /payment-intents`, as `e2e/src/stripe.ts` sends it. */
interface PaymentIntentRequest {
  amount: number;
  /** An RFC 3339 instant; now when it is left out. */
  created?: string;
  currency: string;
  id: string;
  livemode?: boolean;
}

const isPaymentIntentRequest = (body: unknown): body is PaymentIntentRequest =>
  typeof body === "object" &&
  body !== null &&
  "id" in body &&
  typeof body.id === "string" &&
  body.id !== "" &&
  "amount" in body &&
  typeof body.amount === "number" &&
  Number.isInteger(body.amount) &&
  body.amount > 0 &&
  "currency" in body &&
  typeof body.currency === "string" &&
  body.currency !== "" &&
  (!("created" in body) || typeof body.created === "string") &&
  (!("livemode" in body) || typeof body.livemode === "boolean");

export const paymentIntentRoutes = new Hono<StripeEnv>()
  /**
   * Make `id` a payment intent the secret key was paid `amount` on at
   * `created`, with nothing refunded of it, as the payment a scenario seeds for
   * a purchase stands for. It replaces whatever the secret key held under the
   * id.
   */
  .post("/payment-intents", async (c) => {
    const { secretKey, state } = c.var;
    const body: unknown = await c.req.json();

    if (!isPaymentIntentRequest(body)) {
      return answerError(
        c,
        400,
        "A payment intent needs an id, an amount, and a currency."
      );
    }

    const { amount, created, currency, id, livemode } = body;

    const intent: PaymentIntent = {
      amount,
      id,
      created: created
        ? Math.floor(Temporal.Instant.from(created).epochMilliseconds / 1000)
        : nowSeconds(),
      currency: currency.toLowerCase(),
      livemode: livemode ?? false,
      refunded: 0,
    };

    state.paymentIntents.set(`${secretKey}\n${id}`, intent);

    return c.json(paymentIntentObject(intent));
  })
  .get("/v1/payment_intents/:id", (c) => {
    const { secretKey, state } = c.var;
    const id = c.req.param("id");
    const intent = state.paymentIntents.get(`${secretKey}\n${id}`);

    return intent
      ? c.json(paymentIntentObject(intent))
      : answerError(
          c,
          404,
          `No such payment_intent: '${id}'`,
          "resource_missing"
        );
  })
  /**
   * The balance transactions of `type` the secret key's payments left in the
   * period `created[gte]` and `created[lt]` bound, each with its charge
   * expanded, in one page. Every payment the stand-in holds was paid by card,
   * so each left a `charge` and none a `payment`.
   */
  .get("/v1/balance_transactions", (c) => {
    const { secretKey, state } = c.var;
    const prefix = `${secretKey}\n`;
    const from = Number(c.req.query("created[gte]") ?? "0");

    const to = Number(
      c.req.query("created[lt]") ?? `${Number.MAX_SAFE_INTEGER}`
    );

    const data =
      c.req.query("type") === "charge"
        ? [...state.paymentIntents].flatMap(([key, intent]) =>
            key.startsWith(prefix) &&
            intent.created >= from &&
            intent.created < to
              ? [
                  {
                    amount: intent.amount,
                    created: intent.created,
                    currency: intent.currency,
                    id: `txn_${intent.id}`,
                    object: "balance_transaction",
                    source: chargeObject(intent),
                    type: "charge",
                  },
                ]
              : []
          )
        : [];

    return c.json({
      data,
      has_more: false,
      object: "list",
      url: "/v1/balance_transactions",
    });
  });
