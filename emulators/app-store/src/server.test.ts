import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  callJSON,
  startEmulator,
  verifiedJWS,
} from "@publira/emulator-shared/testing";

const directory = await mkdtemp(path.join(tmpdir(), "app-store-"));

after(() => rm(directory, { recursive: true }));

const file = (name: string): string => path.join(directory, name);

// One self-signed certificate stands in for the whole chain, which the
// emulator only carries: publira server is what verifies its shape.
execFileSync(
  // oxlint-disable-next-line sonarjs/no-os-command-from-path
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-nodes",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-subj",
    "/CN=app-store",
    "-keyout",
    file("leaf-key.pem"),
    "-out",
    file("leaf.pem"),
  ],
  { stdio: "ignore" }
);

await copyFile(file("leaf.pem"), file("intermediate.pem"));

await copyFile(file("leaf.pem"), file("root.pem"));

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_APP_STORE_PORT",
  { PUBLIRA_E2E_APP_STORE_DIR: directory }
);

describe("the App Store process", () => {
  it("signs under the leaf of the chain the directory holds", async () => {
    const { body } = await callJSON<{
      signedTransaction: string;
      transactionId: string;
    }>(`${origin}/transactions`, {
      json: {
        appAccountToken: "intent",
        bundleId: "com.example.app",
        productId: "episode_300",
      },
    });

    const { payload } = verifiedJWS(body.signedTransaction, ({ x5c = [] }) => {
      assert.equal(x5c.length, 3);

      return new X509Certificate(Buffer.from(x5c[0] ?? "", "base64")).publicKey;
    });

    assert.equal(payload.transactionId, body.transactionId);
  });
});
