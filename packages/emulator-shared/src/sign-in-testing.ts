/**
 * The tests every sign-in provider's emulator has to pass, whichever provider
 * it stands in for.
 */
import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, it } from "node:test";

import { callJSON, callText, startEmulator, verifiedJWS } from "./testing.ts";

/** The one key of an emulator's key set. */
export interface SignInKey extends JsonWebKey {
  issuer?: string;
  kid: string;
}

const publishedKeyOf = async (origin: string): Promise<SignInKey> => {
  const { body } = await callJSON<{ keys: SignInKey[] }>(`${origin}/keys`);
  const [key] = body.keys;

  assert.ok(key);
  assert.equal(body.keys.length, 1);

  return key;
};

/**
 * Start the emulator whose process is the file `entry` and whose variables
 * begin with `prefix`, register the tests it shares with the others, and
 * answer how to read its key for the test of what is its own.
 */
export const testSignInProvider = async (
  entry: string,
  prefix: string
): Promise<{ publishedKey: () => Promise<SignInKey> }> => {
  const directory = await mkdtemp(path.join(tmpdir(), "sign-in-"));

  after(() => rm(directory, { recursive: true }));

  const start = (): Promise<string> =>
    startEmulator(entry, `${prefix}_PORT`, {
      [`${prefix}_KEY_FILE`]: path.join(directory, "key.pem"),
    });

  const origin = await start();

  const publishedKey = (): Promise<SignInKey> => publishedKeyOf(origin);

  it("signs an ID token its key set verifies", async () => {
    const [key, { body: token, status }] = await Promise.all([
      publishedKey(),
      callText(`${origin}/id-tokens`, {
        json: { aud: "client", sub: "reader" },
      }),
    ]);

    assert.equal(status, 200);

    const { header, payload } = verifiedJWS(token, () =>
      createPublicKey({ format: "jwk", key })
    );

    assert.deepEqual(header, { alg: "RS256", kid: key.kid, typ: "JWT" });
    assert.equal(payload.aud, "client");
    assert.equal(payload.sub, "reader");
    assert.equal(payload.exp - payload.iat, 600);
  });

  it("keeps an expiry the claims name", async () => {
    const [key, { body: token }] = await Promise.all([
      publishedKey(),
      callText(`${origin}/id-tokens`, { json: { exp: 1 } }),
    ]);

    const { payload } = verifiedJWS(token, () =>
      createPublicKey({ format: "jwk", key })
    );

    assert.equal(payload.exp, 1);
  });

  it("keeps its key across a restart", async () => {
    assert.deepEqual(await publishedKeyOf(await start()), await publishedKey());
  });

  it("refuses claims that are no JSON object", async () => {
    const { status } = await callText(`${origin}/id-tokens`, { json: [] });

    assert.equal(status, 400);
  });

  return { publishedKey };
};
