import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import path from "node:path";
import { before, describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
  startStorefront,
} from "@publira/emulators-shared/testing";
import type { Answer, JSONObject } from "@publira/emulators-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_PAYPAY_PORT"
);

const storefront = await startStorefront();

interface PayPayAnswer {
  data: {
    amount: { amount: number };
    codeId: string;
    status: string;
    url: string;
  } | null;
  resultInfo: { code: string };
}

const MERCHANT = { apiKey: "key", apiSecret: "secret", merchantId: "merchant" };

const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

/** Call the API, signed as PayPay's documentation has a merchant sign. */
const call = (
  pathname: string,
  json?: JSONObject,
  {
    apiSecret = MERCHANT.apiSecret,
    epoch = nowSeconds(),
    merchantId = MERCHANT.merchantId,
  } = {}
): Promise<Answer<PayPayAnswer>> => {
  const contentType = json ? "application/json" : "empty";

  // PayPay's signature takes the MD5 of the body.
  // oxlint-disable-next-line sonarjs/hashing
  const digest = createHash("md5").update(contentType);

  const hash = json
    ? digest.update(JSON.stringify(json)).digest("base64")
    : "empty";

  const signature = createHmac("sha256", apiSecret)
    .update(
      [pathname, json ? "POST" : "GET", "nonce", epoch, contentType, hash].join(
        "\n"
      )
    )
    .digest("base64");

  return callJSON<PayPayAnswer>(`${origin}${pathname}`, {
    headers: {
      authorization: `hmac OPA-Auth:${MERCHANT.apiKey}:${signature}:nonce:${epoch}:${hash}`,
      "x-assume-merchant": merchantId,
    },
    ...(json && { json }),
  });
};

const codeRequest = (merchantPaymentId: string) => ({
  merchantPaymentId,
  amount: { amount: 300, currency: "JPY" },
  codeType: "ORDER_QR",
  orderDescription: "Episode <1>",
  redirectUrl: "http://tenant.localhost/paid",
});

const createCode = async (merchantPaymentId: string) => {
  const { body, status } = await call(
    "/v2/codes",
    codeRequest(merchantPaymentId)
  );

  assert.equal(status, 201);
  assert.ok(body.data);

  return body.data;
};

describe("the PayPay emulator", () => {
  before(async () => {
    await callText(`${origin}/merchants`, {
      json: { ...MERCHANT, webhookURL: storefront.url },
    });
  });

  it("answers a signed request for a code, and its page", async () => {
    const code = await createCode("order-page");
    const { body, status } = await callText(code.url);

    assert.equal(code.amount.amount, 300);
    assert.equal(status, 200);
    assert.match(body, /<h1>Episode &lt;1&gt;<\/h1>\n<p>¥300<\/p>/u);
  });

  it("refuses a request signed with another secret, for another merchant, or long ago", async () => {
    const refused = await Promise.all(
      [
        { apiSecret: "other" },
        { merchantId: "other" },
        { epoch: nowSeconds() - 121 },
      ].map((forged) => call("/v2/codes", codeRequest("order-forged"), forged))
    );

    assert.deepEqual(
      refused.map(({ body, status }) => [status, body.resultInfo.code]),
      [
        [401, "UNAUTHORIZED"],
        [401, "UNAUTHORIZED"],
        [401, "UNAUTHORIZED"],
      ]
    );
  });

  it("refuses a code whose amount is not in yen", async () => {
    const { body, status } = await call("/v2/codes", {
      ...codeRequest("order-dollars"),
      amount: { amount: 300, currency: "USD" },
    });

    assert.equal(status, 400);
    assert.equal(body.resultInfo.code, "INVALID_PARAMS");
  });

  it("answers a code asked for again with the one it first made", async () => {
    const first = await createCode("order-again");
    const again = await createCode("order-again");

    assert.equal(again.codeId, first.codeId);
  });

  it("completes a payment, notifies the merchant, and returns the reader", async () => {
    const code = await createCode("order-paid");
    const pending = await call("/v2/codes/payments/order-paid");

    assert.equal(pending.body.data?.status, "CREATED");

    const paid = await callText(code.url, { method: "POST" });

    assert.equal(paid.status, 303);
    assert.equal(
      paid.headers.get("location"),
      codeRequest("order-paid").redirectUrl
    );

    const notification = JSON.parse(
      storefront.notifications.at(-1)?.body ?? ""
    );

    assert.equal(notification.merchant_order_id, "order-paid");
    assert.equal(notification.order_amount, "300");
    assert.equal(notification.state, "COMPLETED");

    const completed = await call("/v2/codes/payments/order-paid");

    assert.equal(completed.body.data?.status, "COMPLETED");

    const { status } = await callText(code.url);

    assert.equal(status, 410);
  });

  it("stops the reader on what the storefront refused a notification with", async () => {
    const code = await createCode("order-refused");

    storefront.answers.push({ body: "unknown order", status: 404 });

    const paid = await callText(code.url, { method: "POST" });

    assert.equal(paid.status, 502);
    assert.match(paid.body, /answered 404\.<\/p>\n<pre>unknown order<\/pre>/u);
  });

  it("answers no payment for an order it never made a code for", async () => {
    const { body, status } = await call("/v2/codes/payments/order-unknown");

    assert.equal(status, 400);
    assert.equal(body.resultInfo.code, "DYNAMIC_QR_PAYMENT_NOT_FOUND");
  });
});
