import { Hono } from "hono";

import { answerError, formOf, randomId, replayKeyOf } from "./api.ts";
import type { StripeEnv } from "./api.ts";

export const couponRoutes = new Hono<StripeEnv>()
  /**
   * A fixed-amount coupon, which is the only kind publira server makes: one
   * for each discounted checkout, applied to the session it is made for.
   */
  .post("/v1/coupons", async (c) => {
    const { secretKey, state } = c.var;
    const form = await formOf(c.req);
    const replayKey = replayKeyOf(c.req, secretKey);
    const replayed = state.idempotent.get(replayKey);

    if (replayed) {
      return c.json(replayed);
    }

    const amountOff = Number(form.get("amount_off"));
    const currency = form.get("currency") ?? "";

    if (!Number.isInteger(amountOff) || amountOff <= 0 || !currency) {
      return answerError(
        c,
        400,
        "A coupon needs an amount_off and a currency."
      );
    }

    const id = randomId("coupon_test_");
    state.coupons.set(`${secretKey}\n${id}`, amountOff);

    const created = {
      currency,
      id,
      amount_off: amountOff,
      duration: form.get("duration") ?? "once",
      livemode: false,
      max_redemptions: Number(form.get("max_redemptions")) || null,
      name: form.get("name"),
      object: "coupon",
      percent_off: null,
      valid: true,
    };

    if (replayKey) {
      state.idempotent.set(replayKey, created);
    }

    return c.json(created);
  });
