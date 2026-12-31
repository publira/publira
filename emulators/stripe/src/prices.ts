import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON, readBody } from "@publira/emulator-shared/stand-in";

import { answerError, randomId, secretKeyOf } from "./api.ts";

/** A recurring Price of one fixed amount, the only kind a plan can bill. */
export interface Price {
  amount: number;
  currency: string;
  id: string;
  interval: string;
  intervalCount: number;
  /** The product it is a Price of, which heads its checkout page. */
  name: string;
}

/** The Prices each secret key made, by secret key and id. */
export const prices = new Map<string, Price>();

const priceObject = (price: Price) => ({
  active: true,
  billing_scheme: "per_unit",
  currency: price.currency,
  custom_unit_amount: null,
  id: price.id,
  livemode: false,
  object: "price",
  recurring: {
    interval: price.interval,
    interval_count: price.intervalCount,
    usage_type: "licensed",
  },
  type: "recurring",
  unit_amount: price.amount,
});

/**
 * A recurring Price billed `recurring[interval_count]` (1 when omitted)
 * `recurring[interval]`s, at `unit_amount` in `currency`, of the product
 * `product_data[name]` names. A Price that bills once is not made here: no
 * plan can name one.
 */
export const createPrice = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const amount = Number(form.get("unit_amount"));
  const currency = (form.get("currency") ?? "").toLowerCase();
  const interval = form.get("recurring[interval]") ?? "";
  const intervalCount = Number(form.get("recurring[interval_count]") ?? "1");

  if (
    !Number.isInteger(amount) ||
    amount < 0 ||
    !currency ||
    !["day", "week", "month", "year"].includes(interval) ||
    !Number.isInteger(intervalCount) ||
    intervalCount < 1
  ) {
    answerError(
      response,
      400,
      "A Price needs a unit_amount, a currency, and a recurring interval."
    );

    return;
  }

  const price: Price = {
    amount,
    currency,
    interval,
    intervalCount,
    id: randomId("price_test_"),
    name: form.get("product_data[name]") ?? "Subscription",
  };

  prices.set(`${secretKeyOf(request)}\n${price.id}`, price);
  answerJSON(response, 200, priceObject(price));
};

export const getPrice = (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const price = prices.get(`${secretKeyOf(request)}\n${id}`);

  if (!price) {
    answerError(response, 404, `No such price: '${id}'`, "resource_missing");

    return;
  }

  answerJSON(response, 200, priceObject(price));
};

/** The end of one period of `price` that starts at `start`, both in Unix seconds. */
export const periodAfter = (
  start: number,
  price: Price | undefined
): number => {
  const unit = price?.interval ?? "month";
  const count = price?.intervalCount ?? 1;

  return Math.floor(
    Temporal.Instant.fromEpochMilliseconds(start * 1000)
      .toZonedDateTimeISO("UTC")
      .add({ [`${unit}s`]: count }).epochMilliseconds / 1000
  );
};
