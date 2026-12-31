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
  "PUBLIRA_E2E_PAYJP_PORT"
);

const storefront = await startStorefront();

interface Session {
  amount_total: number;
  id: string;
  livemode: boolean;
  metadata: Record<string, string>;
  payment_flow_id: string | null;
  status: string;
  url: string;
}

const lineItem = (name: string, amount: number) => ({
  price_data: { product_data: { name }, unit_amount: amount },
  quantity: 1,
});

const REQUEST = {
  cancel_url: "http://tenant.localhost/canceled",
  line_items: [lineItem("Episode 1", 300)],
  metadata: { purchase_id: "purchase" },
  success_url: "http://tenant.localhost/paid",
};

const under = (secretKey: string) => ({ authorization: `Bearer ${secretKey}` });

const createSession = (
  secretKey: string,
  json: JSONObject = REQUEST,
  headers: Record<string, string> = {}
): Promise<Answer<Session>> =>
  callJSON<Session>(`${origin}/v2/checkout/sessions`, {
    headers: { ...under(secretKey), ...headers },
    json,
  });

const registerWebhook = async (secretKey: string): Promise<string> => {
  const { body } = await callJSON<{ token: string }>(`${origin}/webhooks`, {
    headers: under(secretKey),
    json: { url: storefront.url },
  });

  return body.token;
};

describe("the PAY.JP emulator", () => {
  it("prices a session by its line items and takes a live key's as live", async () => {
    const { body } = await createSession("sk_live_prices", {
      ...REQUEST,
      line_items: [lineItem("Episode <1>", 300), lineItem("Tip", 500)],
    });

    assert.equal(body.amount_total, 800);
    assert.equal(body.livemode, true);
    assert.equal(body.status, "open");
    assert.deepEqual(body.metadata, REQUEST.metadata);

    const checkout = await callText(body.url);

    assert.match(checkout.body, /<h1>2 items<\/h1>/u);
    assert.match(checkout.body, /<li>Episode &lt;1&gt; ¥300<\/li>/u);
    assert.match(checkout.body, /<p>¥800<\/p>/u);
  });

  it("answers a repeated idempotency key with the session it first made", async () => {
    const headers = { "idempotency-key": "checkout" };
    const first = await createSession("sk_test_replay", REQUEST, headers);
    const again = await createSession("sk_test_replay", REQUEST, headers);
    const other = await createSession("sk_test_other", REQUEST, headers);

    assert.equal(again.body.id, first.body.id);
    assert.notEqual(other.body.id, first.body.id);
  });

  it("delivers a payment with the account's token, then returns the reader", async () => {
    const token = await registerWebhook("sk_test_pay");
    const { body: session } = await createSession("sk_test_pay");
    const paid = await callText(session.url, { method: "POST" });

    assert.equal(paid.status, 303);
    assert.equal(paid.headers.get("location"), REQUEST.success_url);

    const delivered = storefront.notifications.at(-1);
    const event = JSON.parse(delivered?.body ?? "");

    assert.equal(delivered?.headers["x-payjp-webhook-token"], token);
    assert.equal(event.type, "checkout.session.completed");
    assert.equal(event.data.id, session.id);

    const { body: completed } = await callJSON<Session>(
      `${origin}/v2/checkout/sessions/${session.id}`,
      { headers: under("sk_test_pay") }
    );

    assert.equal(completed.status, "complete");

    const { body: flow } = await callJSON<{ amount: number; status: string }>(
      `${origin}/v2/payment_flows/${completed.payment_flow_id}`,
      { headers: under("sk_test_pay") }
    );

    assert.equal(flow.amount, 300);
    assert.equal(flow.status, "succeeded");

    const { status } = await callText(session.url);

    assert.equal(status, 410);
  });

  it("stops the reader on what the storefront refused a delivery with", async () => {
    await registerWebhook("sk_test_refused");

    const { body: session } = await createSession("sk_test_refused");

    storefront.answers.push({ body: "bad token", status: 401 });

    const paid = await callText(session.url, { method: "POST" });

    assert.equal(paid.status, 502);
    assert.match(paid.body, /answered 401\.<\/p>\n<pre>bad token<\/pre>/u);
  });

  it("refuses a call without a secret key, and another account's session", async () => {
    const { body: session } = await createSession("sk_test_owner");
    const url = `${origin}/v2/checkout/sessions/${session.id}`;

    const keyless = await callText(url);

    const stranger = await callText(url, {
      headers: under("sk_test_stranger"),
    });

    assert.equal(keyless.status, 401);
    assert.equal(stranger.status, 404);
  });

  it("refuses a session that sells nothing", async () => {
    const { status } = await createSession("sk_test_empty", {
      ...REQUEST,
      line_items: [],
    });

    assert.equal(status, 400);
  });
});
