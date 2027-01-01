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
  "PUBLIRA_E2E_PAYJP_PORT"
);

describe("the PAY.JP process", () => {
  it("serves the page of a session made over HTTP, and sends the reader on from it", async () => {
    const { body: session } = await callJSON<{ id: string; url: string }>(
      `${origin}/v2/checkout/sessions`,
      {
        headers: { authorization: "Bearer sk_test_http" },
        json: {
          cancel_url: "http://tenant.localhost/canceled",
          line_items: [
            {
              price_data: {
                product_data: { name: "Episode 1 & more" },
                unit_amount: 300,
              },
            },
          ],
          success_url: "http://tenant.localhost/paid",
        },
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
