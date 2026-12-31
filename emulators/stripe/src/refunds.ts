/**
 * Refunds of the payment intents an account was paid. One is reported only
 * when a spec asks with `POST /refund-events`: Stripe reports a refund some
 * time after it accepted it, and a spec decides where that time falls.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON, readBody } from "@publira/emulator-shared/stand-in";

import {
  answerError,
  idempotent,
  origin,
  randomId,
  replayKeyOf,
  secretKeyOf,
} from "./api.ts";
import { chargeObject, paymentIntents } from "./payment-intents.ts";
import { deliverEvent } from "./webhooks.ts";

/** A refund made from a payment intent, as `POST /v1/refunds` answers it. */
interface Refund {
  amount: number;
  charge: string;
  currency: string;
  id: string;
  metadata: Record<string, string>;
  object: "refund";
  payment_intent: string;
  status: "succeeded";
}

/**
 * The refunds made from each secret key's payment intents, newest first, by
 * secret key and payment intent id, which `GET /v1/refunds` lists.
 */
const refunds = new Map<string, Refund[]>();

/**
 * Refund what is left of a payment intent, or the `amount` asked for. A
 * request repeating an idempotency key is answered with the refund the key
 * first made and refunds nothing more, and one on a payment intent refunded
 * in full is refused with the code the provider reads as "nothing left".
 */
export const createRefund = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const secretKey = secretKeyOf(request);
  const id = form.get("payment_intent") ?? "";
  const replayKey = replayKeyOf(request, secretKey);

  const replayed = idempotent.get(replayKey);

  if (replayed !== undefined) {
    if (replayed.payment_intent !== id) {
      answerError(
        response,
        400,
        "Keys for idempotent requests can only be used with the same parameters they were first used with.",
        "",
        "idempotency_error"
      );

      return;
    }

    answerJSON(response, 200, replayed);

    return;
  }

  const intent = paymentIntents.get(`${secretKey}\n${id}`);

  if (!intent) {
    answerError(
      response,
      404,
      `No such payment_intent: '${id}'`,
      "resource_missing"
    );

    return;
  }

  const left = intent.amount - intent.refunded;

  if (left <= 0) {
    answerError(
      response,
      400,
      "Charge has already been refunded.",
      "charge_already_refunded"
    );

    return;
  }

  const amount = form.has("amount") ? Number(form.get("amount")) : left;

  if (!Number.isInteger(amount) || amount <= 0 || amount > left) {
    answerError(
      response,
      400,
      "Refund amount is greater than unrefunded amount on charge.",
      "amount_too_large"
    );

    return;
  }

  intent.refunded += amount;

  const metadata: Record<string, string> = {};

  for (const [name, value] of form) {
    const key = /^metadata\[(?<key>[^\]]+)\]$/u.exec(name)?.groups?.key;

    if (key) {
      metadata[key] = value;
    }
  }

  const created: Refund = {
    amount,
    metadata,
    charge: `ch_${intent.id}`,
    currency: intent.currency,
    id: randomId("re_test_"),
    object: "refund",
    payment_intent: intent.id,
    status: "succeeded",
  };

  const made = `${secretKey}\n${intent.id}`;
  refunds.set(made, [created, ...(refunds.get(made) ?? [])]);

  if (replayKey) {
    idempotent.set(replayKey, created);
  }

  answerJSON(response, 200, created);
};

/**
 * The refunds made from the payment intent `payment_intent` names, newest
 * first, in one page: publira server looks a refund up by the metadata it
 * made it with before it asks for an amount again.
 */
export const listRefunds = (
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const { searchParams } = new URL(request.url ?? "/", origin);
  const id = searchParams.get("payment_intent") ?? "";

  answerJSON(response, 200, {
    data: refunds.get(`${secretKeyOf(request)}\n${id}`) ?? [],
    has_more: false,
    object: "list",
    url: "/v1/refunds",
  });
};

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

/**
 * Report what has been refunded of the payment intent `id` names so far: sign
 * `charge.refunded` about its charge and deliver it to the secret key's
 * endpoints. An endpoint that refuses it is answered as a 502 with what it
 * said, so a spec fails on the delivery rather than on a refund that never
 * shows.
 */
export const reportRefunds = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body: unknown = JSON.parse(await readBody(request));
  const secretKey = secretKeyOf(request);

  if (!isRefundEventRequest(body)) {
    answerError(response, 400, "A refund event needs a payment intent id.");

    return;
  }

  const intent = paymentIntents.get(`${secretKey}\n${body.id}`);

  if (!intent || intent.refunded <= 0) {
    answerError(
      response,
      404,
      `No refund of payment_intent: '${body.id}'`,
      "resource_missing"
    );

    return;
  }

  const deliveries = await deliverEvent(
    secretKey,
    "charge.refunded",
    chargeObject(intent)
  );

  const refused = deliveries.find(
    ({ status }) => status < 200 || status >= 300
  );

  if (refused) {
    answerError(
      response,
      502,
      `${refused.url} answered ${refused.status}: ${refused.body}`
    );

    return;
  }

  answerJSON(response, 200, { delivered: deliveries.length });
};
