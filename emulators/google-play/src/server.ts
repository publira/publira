import { serve } from "@hono/node-server";
import { signingKeyFromEnv } from "@publira/emulator-shared/signing-key";
import { portFromEnv } from "@publira/emulator-shared/stand-in";

import { createApp } from "./app.ts";

const port = portFromEnv("PUBLIRA_E2E_GOOGLE_PLAY_PORT");

const app = createApp(
  `http://127.0.0.1:${port}`,
  signingKeyFromEnv("PUBLIRA_E2E_GOOGLE_PLAY_KEY_FILE")
);

serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
