import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
} from "@publira/emulator-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_STRIPE_PORT"
);

describe("the Stripe process", () => {
  it("serves the page of a session made over HTTP, and sends the reader on from it", async () => {
    const { body: session } = await callJSON<{ id: string; url: string }>(
      `${origin}/v1/checkout/sessions`,
      {
        form: {
          "line_items[0][price_data][currency]": "jpy",
          "line_items[0][price_data][product_data][name]": "Episode 1 & more",
          "line_items[0][price_data][unit_amount]": "300",
          success_url: "http://tenant.localhost/paid",
        },
        headers: { authorization: "Bearer sk_test_http" },
      }
    );

    assert.equal(session.url, `${origin}/checkout/${session.id}`);

    const shown = await callText(session.url);

    assert.match(shown.headers.get("content-type") ?? "", /^text\/html;/u);
    assert.match(shown.body, /<h1>Episode 1 &amp; more<\/h1>/u);

    const paid = await callText(session.url, { method: "POST" });

    assert.equal(paid.status, 303);
    assert.equal(paid.headers.get("location"), "http://tenant.localhost/paid");
  });
});
