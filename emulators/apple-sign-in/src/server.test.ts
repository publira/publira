import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import { testSignInProvider } from "@publira/emulator-shared/sign-in-testing";

describe("the Apple sign-in emulator", async () => {
  const { publishedKey } = await testSignInProvider(
    path.join(import.meta.dirname, "server.ts"),
    "PUBLIRA_E2E_APPLE_SIGN_IN_KEY_FILE"
  );

  it("names no issuer on its key", async () => {
    const key = await publishedKey();

    assert.equal(key.issuer, undefined);
  });
});
