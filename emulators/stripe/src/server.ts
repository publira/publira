import { serve } from "@hono/node-server";
import { portFromEnv } from "@publira/emulator-shared/stand-in";

import { createApp } from "./app.ts";

const port = portFromEnv("PUBLIRA_E2E_STRIPE_PORT");
const app = createApp(`http://127.0.0.1:${port}`);

serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
