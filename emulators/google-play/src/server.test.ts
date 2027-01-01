import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  callJSON,
  callText,
  signJWT,
  startEmulator,
} from "@publira/emulator-shared/testing";

const directory = await mkdtemp(path.join(tmpdir(), "google-play-"));

after(() => rm(directory, { recursive: true }));

const start = (): Promise<string> =>
  startEmulator(
    path.join(import.meta.dirname, "server.ts"),
    "PUBLIRA_E2E_GOOGLE_PLAY_PORT",
    { PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE: path.join(directory, "key.pem") }
  );

const origin = await start();

describe("the Google Play process", () => {
  it("takes an assertion for the token endpoint at its own origin", async () => {
    const { body: account } = await callJSON<{
      client_email: string;
      private_key: string;
    }>(`${origin}/service-accounts`, {
      json: { packageName: "com.example.play" },
    });

    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

    const { status } = await callText(`${origin}/token`, {
      form: {
        assertion: signJWT(
          { alg: "RS256" },
          { aud: `${origin}/token`, exp: now + 60, iss: account.client_email },
          account.private_key
        ),
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      },
    });

    assert.equal(status, 200);
  });

  it("keeps the key of its push tokens across a restart", async () => {
    const certs = await callText(`${origin}/certs`);
    const restarted = await callText(`${await start()}/certs`);

    assert.equal(restarted.body, certs.body);
  });
});
