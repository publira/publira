import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

import { createSignInApp } from "./sign-in.ts";
import { signingKeyOf } from "./signing-key.ts";
import { callsThrough, verifiedJWS } from "./testing.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const origin = "http://sign-in.test";

const { callText } = callsThrough(
  createSignInApp(signingKeyOf(privateKey)).request
);

describe("createSignInApp", () => {
  it("keeps an expiry the claims name", async () => {
    const { body: token } = await callText(`${origin}/id-tokens`, {
      json: { exp: 1 },
    });

    const { payload } = verifiedJWS(token, () => createPublicKey(privateKey));

    assert.equal(payload.exp, 1);
  });

  it("refuses claims that are no JSON object", async () => {
    const { status } = await callText(`${origin}/id-tokens`, { json: [] });

    assert.equal(status, 400);
  });
});
