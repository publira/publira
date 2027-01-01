/**
 * Refunds of the payment intents an account was paid. One is reported only
 * when a spec asks with `POST /refund-events`: Stripe reports a refund some
 * time after it accepted it, and a spec decides where that time falls.
 */
import { isRefused } from "@publira/emulator-shared/stand-in";
import { Hono } from "hono";

import { answerError, formOf, hashOf, randomId, replayKeyOf } from "./api.ts";
import type { StripeEnv } from "./api.ts";
import { chargeObject } from "./payment-intents.ts";
import { deliverEvent } from "./webhooks.ts";

/** A refund made from a payment intent, as `POST /v1/refunds` answers it. */
export interface Refund {
  amount: number;
  charge: string;
  currency: string;
  id: string;
  metadata: Record<string, string>;
  object: "refund";
  payment_intent: string;
  status: "succeeded";
}

/** The body of `POST /refund-events`, as `e2e/src/stripe.ts` sends it. */
interface RefundEventRequest {
  id: string;
}

const isRefundEventRequest = (body: unknown): body is RefundEventRequest =>
  typeof body === "object" &&
  body !== null &&
  "id" in body &&
  typeof body.id === "string" &&
  body.id !== "";

export const refundRoutes = new Hono<StripeEnv>()
  /**
   * Refund what is left of a payment intent, or the `amount` asked for. A
   * request repeating an idempotency key is answered with the refund the key
   * first made and refunds nothing more, and one on a payment intent refunded
   * in full is refused with the code the provider reads as "nothing left".
   */
  .post("/v1/refunds", async (c) => {
    const { secretKey, state } = c.var;
    const form = await formOf(c.req);
    const id = form.get("payment_intent") ?? "";
    const replayKey = replayKeyOf(c.req, secretKey);
    const replayed = state.idempotent.get(replayKey);

    if (replayed) {
      return replayed.payment_intent === id
        ? c.json(replayed)
        : answerError(
            c,
            400,
            "Keys for idempotent requests can only be used with the same parameters they were first used with.",
            "",
            "idempotency_error"
          );
    }

    const intent = state.paymentIntents.get(`${secretKey}\n${id}`);

    if (!intent) {
      return answerError(
        c,
        404,
        `No such payment_intent: '${id}'`,
        "resource_missing"
      );
    }

    const left = intent.amount - intent.refunded;

    if (left <= 0) {
      return answerError(
        c,
        400,
        "Charge has already been refunded.",
        "charge_already_refunded"
      );
    }

    const amount = form.has("amount") ? Number(form.get("amount")) : left;

    if (!Number.isInteger(amount) || amount <= 0 || amount > left) {
      return answerError(
        c,
        400,
        "Refund amount is greater than unrefunded amount on charge.",
        "amount_too_large"
      );
    }

    intent.refunded += amount;

    const created: Refund = {
      amount,
      charge: `ch_${intent.id}`,
      currency: intent.currency,
      id: randomId("re_test_"),
      metadata: hashOf(form, "metadata"),
      object: "refund",
      payment_intent: intent.id,
      status: "succeeded",
    };

    const made = `${secretKey}\n${intent.id}`;
    state.refunds.set(made, [created, ...(state.refunds.get(made) ?? [])]);

    if (replayKey) {
      state.idempotent.set(replayKey, created);
    }

    return c.json(created);
  })
  /**
   * The refunds made from the payment intent `payment_intent` names, newest
   * first, in one page: publira server looks a refund up by the metadata it
   * made it with before it asks for an amount again.
   */
  .get("/v1/refunds", (c) => {
    const { secretKey, state } = c.var;
    const id = c.req.query("payment_intent") ?? "";

    return c.json({
      data: state.refunds.get(`${secretKey}\n${id}`) ?? [],
      has_more: false,
      object: "list",
      url: "/v1/refunds",
    });
  })
  /**
   * Report what has been refunded of the payment intent `id` names so far:
   * sign `charge.refunded` about its charge and deliver it to the secret key's
   * endpoints. An endpoint that refuses it is answered as a 502 with what it
   * said, so a spec fails on the delivery rather than on a refund that never
   * shows.
   */
  .post("/refund-events", async (c) => {
    const { secretKey, state } = c.var;
    const body: unknown = await c.req.json();

    if (!isRefundEventRequest(body)) {
      return answerError(c, 400, "A refund event needs a payment intent id.");
    }

    const intent = state.paymentIntents.get(`${secretKey}\n${body.id}`);

    if (!intent || intent.refunded <= 0) {
      return answerError(
        c,
        404,
        `No refund of payment_intent: '${body.id}'`,
        "resource_missing"
      );
    }

    const deliveries = await deliverEvent(
      state,
      secretKey,
      "charge.refunded",
      chargeObject(intent)
    );

    const refused = deliveries.find(isRefused);

    return refused
      ? answerError(
          c,
          502,
          `${refused.url} answered ${refused.status}: ${refused.body}`
        )
      : c.json({ delivered: deliveries.length });
  });
