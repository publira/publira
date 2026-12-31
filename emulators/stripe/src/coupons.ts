import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON, readBody } from "@publira/emulator-shared/stand-in";

import {
  answerError,
  idempotent,
  randomId,
  replayKeyOf,
  secretKeyOf,
} from "./api.ts";

/** The fixed amount each coupon takes off, by secret key and coupon id. */
export const coupons = new Map<string, number>();

/**
 * A fixed-amount coupon, which is the only kind publira server makes: one for
 * each discounted checkout, applied to the session it is made for.
 */
export const createCoupon = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const secretKey = secretKeyOf(request);
  const replayKey = replayKeyOf(request, secretKey);

  if (idempotent.has(replayKey)) {
    answerJSON(response, 200, idempotent.get(replayKey));

    return;
  }

  const amountOff = Number(form.get("amount_off"));
  const currency = form.get("currency") ?? "";

  if (!Number.isInteger(amountOff) || amountOff <= 0 || !currency) {
    answerError(response, 400, "A coupon needs an amount_off and a currency.");

    return;
  }

  const id = randomId("coupon_test_");
  coupons.set(`${secretKey}\n${id}`, amountOff);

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
    idempotent.set(replayKey, created);
  }

  answerJSON(response, 200, created);
};
