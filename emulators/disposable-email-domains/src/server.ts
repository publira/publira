import { serve } from "@hono/node-server";
import { portFromEnv } from "@publira/emulator-shared/stand-in";

import { createApp } from "./app.ts";

const port = portFromEnv("PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT");
const app = createApp();

serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
