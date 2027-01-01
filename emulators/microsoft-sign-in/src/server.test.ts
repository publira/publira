import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import { testSignInProvider } from "@publira/emulator-shared/sign-in-testing";

describe("the Microsoft sign-in emulator", async () => {
  const { publishedKey } = await testSignInProvider(
    path.join(import.meta.dirname, "server.ts"),
    "PUBLIRA_E2E_MICROSOFT_SIGN_IN_KEY_FILE"
  );

  it("names the issuer its key signs for", async () => {
    const key = await publishedKey();

    assert.equal(
      key.issuer,
      "https://login.microsoftonline.com/{tenantid}/v2.0"
    );
  });
});
