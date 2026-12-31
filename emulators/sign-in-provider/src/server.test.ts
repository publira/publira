import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
} from "@publira/emulators-shared/testing";

const directory = await mkdtemp(path.join(tmpdir(), "sign-in-provider-"));

after(() => rm(directory, { recursive: true }));

const start = (): Promise<string> =>
  startEmulator(
    path.join(import.meta.dirname, "server.ts"),
    "PUBLIRA_E2E_SIGN_IN_PROVIDER_PORT",
    { PUBLIRA_E2E_SIGN_IN_PROVIDER_KEY_FILE: path.join(directory, "key.pem") }
  );

const origin = await start();

interface KeySet {
  keys: (JsonWebKey & { alg: string; issuer?: string; kid: string })[];
}

const keyOf = async (pathname: string, from = origin) => {
  const { body } = await callJSON<KeySet>(`${from}${pathname}`);
  const [key] = body.keys;

  assert.ok(key);

  return key;
};

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString());

/** The header and claims of `token`, once its signature verified under `key`. */
const verified = (token: string, key: JsonWebKey) => {
  const [header = "", claims = "", signature = ""] = token.split(".");

  assert.ok(
    verify(
      "RSA-SHA256",
      Buffer.from(`${header}.${claims}`),
      createPublicKey({ format: "jwk", key }),
      Buffer.from(signature, "base64url")
    )
  );

  return { claims: decode(claims), header: decode(header) };
};

describe("the sign-in provider emulator", () => {
  it("signs an ID token its key set verifies", async () => {
    const key = await keyOf("/keys");

    const { body: token, status } = await callText(`${origin}/id-tokens`, {
      json: { aud: "client", sub: "reader" },
    });

    assert.equal(status, 200);

    const { claims, header } = verified(token, key);

    assert.deepEqual(header, { alg: "RS256", kid: key.kid, typ: "JWT" });
    assert.equal(claims.aud, "client");
    assert.equal(claims.sub, "reader");
    assert.equal(claims.exp - claims.iat, 600);
  });

  it("keeps an expiry the claims name", async () => {
    const { body: token } = await callText(`${origin}/id-tokens`, {
      json: { exp: 1 },
    });

    assert.equal(verified(token, await keyOf("/keys")).claims.exp, 1);
  });

  it("names the issuer on Microsoft's key and on no other", async () => {
    const key = await keyOf("/keys");

    assert.equal(key.issuer, undefined);
    assert.deepEqual(await keyOf("/keys/microsoft"), {
      ...key,
      issuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
    });
  });

  it("keeps its key across a restart", async () => {
    assert.deepEqual(await keyOf("/keys", await start()), await keyOf("/keys"));
  });

  it("refuses claims that are no JSON object", async () => {
    const { status } = await callText(`${origin}/id-tokens`, { json: [] });

    assert.equal(status, 400);
  });

  it("lists a disposable domain a line", async () => {
    const { body } = await callText(`${origin}/disposable-email-domains`);

    assert.equal(body, "throwaway.example\n");
  });
});
