import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import path from "node:path";
import { describe, it } from "node:test";

import { callText, startEmulator } from "@publira/emulator-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_PAYPAY_PORT"
);

describe("the PayPay process", () => {
  it("takes the signature over the body as it was sent, and serves the code's page", async () => {
    await callText(`${origin}/merchants`, {
      json: {
        apiKey: "key",
        apiSecret: "secret",
        merchantId: "merchant",
        webhookURL: "http://tenant.localhost/webhooks",
      },
    });

    // Spaced as no serializer here spaces it, so that only the bytes sent
    // have the digest.
    const body = `{ "merchantPaymentId" : "order", "codeType" : "ORDER_QR",
      "amount" : { "amount" : 300, "currency" : "JPY" },
      "orderDescription" : "Episode 1", "redirectUrl" : "http://tenant.localhost/paid" }`;

    const contentType = "application/json";
    const epoch = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

    // PayPay's signature takes the MD5 of the body.
    // oxlint-disable-next-line sonarjs/hashing
    const hash = createHash("md5")
      .update(contentType)
      .update(body)
      .digest("base64");

    const signature = createHmac("sha256", "secret")
      .update(
        ["/v2/codes", "POST", "nonce", epoch, contentType, hash].join("\n")
      )
      .digest("base64");

    const response = await fetch(`${origin}/v2/codes`, {
      body,
      headers: {
        authorization: `hmac OPA-Auth:key:${signature}:nonce:${epoch}:${hash}`,
        "content-type": contentType,
        "x-assume-merchant": "merchant",
      },
      method: "POST",
    });

    assert.equal(response.status, 201);

    // SAFETY: the code the emulator answers a signed request with.
    const { data } = (await response.json()) as {
      data: { codeId: string; url: string };
    };

    assert.equal(data.url, `${origin}/codes/${data.codeId}`);

    const page = await callText(data.url);

    assert.match(page.body, /<h1>Episode 1<\/h1>/u);
  });
});
