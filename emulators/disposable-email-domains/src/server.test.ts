import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import { callText, startEmulator } from "@publira/emulator-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT"
);

describe("the disposable email domain list emulator", () => {
  it("lists a domain a line", async () => {
    const { body, status } = await callText(
      `${origin}/disposable-email-domains`
    );

    assert.equal(status, 200);
    assert.equal(body, "throwaway.example\n");
  });
});
