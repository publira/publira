import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import { callText, startEmulator } from "@publira/emulator-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_PAIDY_PORT"
);

describe("the Paidy process", () => {
  it("serves a fake that calls the process itself", async () => {
    const { body, headers, status } = await callText(`${origin}/paidy.js`);

    assert.equal(status, 200);
    assert.equal(headers.get("content-type"), "text/javascript");
    assert.ok(body.includes(`const stand = "${origin}";`));
    assert.match(body, /window\.Paidy = \{ configure \}/u);
  });

  it("lets a storefront page's script authorize a payment", async () => {
    const { headers, status } = await callText(`${origin}/checkout/authorize`, {
      headers: {
        "access-control-request-headers": "content-type",
        "access-control-request-method": "POST",
        origin: "http://tenant.localhost",
      },
      method: "OPTIONS",
    });

    assert.equal(status, 204);
    assert.equal(headers.get("access-control-allow-headers"), "content-type");
    assert.equal(headers.get("access-control-allow-methods"), "POST");
    assert.equal(headers.get("access-control-allow-origin"), "*");
  });
});
