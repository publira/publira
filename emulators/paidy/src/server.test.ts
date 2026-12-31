import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
  startStorefront,
} from "@publira/emulators-shared/testing";
import type { Answer, JSONObject } from "@publira/emulators-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_PAIDY_PORT"
);

const storefront = await startStorefront();

interface Payment {
  amount: number;
  captures: { amount: number; id: string }[];
  code?: string;
  id: string;
  refunds: { amount: number; metadata: Record<string, string> }[];
  status: string;
  test: boolean;
}

const VERSION = { "paidy-version": "2018-04-10" };

const secret = (key: string) => ({ authorization: `Bearer ${key}` });

/** Authorize a payment of 300 yen as the fake of Paidy Checkout does. */
const authorize = (publicKey: string): Promise<Answer<Payment>> =>
  callJSON<Payment>(`${origin}/checkout/authorize`, {
    json: {
      api_key: publicKey,
      payload: { amount: 300, currency: "JPY", order: { order_ref: "order" } },
    },
  });

const SIGNED_IN = { ...VERSION, ...secret("sk_test_a") };

/** Call the API on a payment, as the account `sk_test_a` by default. */
const onPayment = (
  id: string,
  action = "",
  json?: JSONObject,
  headers: Record<string, string> = SIGNED_IN
): Promise<Answer<Payment>> =>
  callJSON<Payment>(`${origin}/payments/${id}${action}`, {
    headers,
    ...(json && { json }),
  });

const captured = async () => {
  const { body } = await authorize("pk_test_a");
  const { body: payment } = await onPayment(body.id, "/captures", {});
  const [capture] = payment.captures;

  assert.ok(capture);

  return { captureId: capture.id, id: body.id };
};

describe("the Paidy emulator", () => {
  it("authorizes a payment of the payload, which the secret key reads", async () => {
    const { body: authorized } = await authorize("pk_test_a");

    assert.equal(authorized.status, "authorized");
    assert.equal(authorized.test, true);

    const { body, status } = await onPayment(authorized.id);

    assert.equal(status, 200);
    assert.deepEqual(body, authorized);
  });

  it("makes a live payment under a live key", async () => {
    const { body } = await authorize("pk_live_a");

    assert.equal(body.test, false);
  });

  it("keeps an account's payments from another account", async () => {
    const { body } = await authorize("pk_test_b");

    const { status } = await onPayment(body.id);

    assert.equal(status, 404);
  });

  it("refuses a call without its version or its secret key", async () => {
    const { body } = await authorize("pk_test_a");

    const unversioned = await onPayment(
      body.id,
      "",
      undefined,
      secret("sk_test_a")
    );

    assert.equal(unversioned.status, 400);
    assert.equal(unversioned.body.code, "version.unknown");

    const unauthenticated = await onPayment(body.id, "", undefined, VERSION);

    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.body.code, "authentication.failed");
  });

  it("captures a payment in full, once", async () => {
    const { body: authorized } = await authorize("pk_test_a");
    const { body } = await onPayment(authorized.id, "/captures", {});

    assert.equal(body.status, "closed");
    assert.deepEqual(
      body.captures.map(({ amount }) => amount),
      [300]
    );

    const again = await onPayment(authorized.id, "/captures", {});

    assert.equal(again.status, 403);
  });

  it("refunds an amount, then the rest, and nothing after it", async () => {
    const { captureId, id } = await captured();

    await onPayment(id, "/refunds", {
      amount: 100,
      capture_id: captureId,
      metadata: { refund_id: "first" },
    });

    const { body } = await onPayment(id, "/refunds", { capture_id: captureId });

    assert.deepEqual(
      body.refunds.map(({ amount, metadata }) => ({ amount, metadata })),
      [
        { amount: 100, metadata: { refund_id: "first" } },
        { amount: 200, metadata: {} },
      ]
    );

    const spent = await onPayment(id, "/refunds", { capture_id: captureId });

    assert.equal(spent.status, 403);
    assert.equal(spent.body.code, "service.forbidden");
  });

  it("refuses a refund of more than is left and of another capture", async () => {
    const { captureId, id } = await captured();

    const tooMuch = await onPayment(id, "/refunds", {
      amount: 301,
      capture_id: captureId,
    });

    assert.equal(tooMuch.status, 400);
    assert.equal(tooMuch.body.code, "payment.refund.amount");

    const elsewhere = await onPayment(id, "/refunds", { capture_id: "cap_x" });

    assert.equal(elsewhere.status, 400);
    assert.equal(elsewhere.body.code, "payment.refund.captureId");
  });

  it("notifies a payment's refund when it is asked to", async () => {
    const { captureId, id } = await captured();

    const notify = () =>
      callJSON<{ body: string; status: number }>(
        `${origin}/refund-notifications`,
        { headers: secret("sk_test_a"), json: { id, url: storefront.url } }
      );

    const early = await notify();

    assert.equal(early.status, 404);

    await onPayment(id, "/refunds", { capture_id: captureId });
    storefront.answers.push({ body: "refused", status: 503 });

    const { body } = await notify();

    assert.deepEqual(body, { body: "refused", status: 503 });

    const { timestamp, ...notification } = JSON.parse(
      storefront.notifications.at(-1)?.body ?? ""
    );

    assert.ok(Temporal.Instant.from(timestamp));
    assert.deepEqual(notification, {
      capture_id: captureId,
      event_type: "payment",
      order_ref: "order",
      payment_id: id,
      status: "refund_success",
    });
  });

  it("serves the fake of Paidy Checkout, and lets a storefront's page call it", async () => {
    const script = await callText(`${origin}/paidy.js`);

    assert.equal(script.headers.get("content-type"), "text/javascript");
    assert.match(script.body, /window\.Paidy = \{ configure \}/u);

    const preflight = await callText(`${origin}/checkout/authorize`, {
      method: "OPTIONS",
    });

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  });
});
