import { X509Certificate, createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { serve } from "@hono/node-server";
import { portFromEnv } from "@publira/emulator-shared/stand-in";

import { createApp } from "./app.ts";

const port = portFromEnv("PUBLIRA_E2E_APP_STORE_PORT");
const directory = process.env.PUBLIRA_E2E_APP_STORE_DIR;

if (!directory) {
  throw new Error(
    "PUBLIRA_E2E_APP_STORE_DIR must name where the certificate chain is kept"
  );
}

const readPEM = (name: string): string =>
  readFileSync(path.join(directory, name), "utf-8");

const app = createApp({
  key: createPrivateKey(readPEM("leaf-key.pem")),
  x5c: ["leaf.pem", "intermediate.pem", "root.pem"].map((name) =>
    new X509Certificate(readPEM(name)).raw.toString("base64")
  ),
});

serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
