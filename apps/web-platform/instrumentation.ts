/**
 * Server startup hooks. Registers OpenTelemetry and appends the address each
 * request arrives from to its forwarded headers before handling requests.
 * Client-side counterpart: instrumentation-client.ts
 */
import { registerTracing } from "@publira/tracing";

import { resolvePlatformServiceToken } from "./lib/platform-service-token";

export const register = async () => {
  registerTracing("publira-web-platform");

  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { appendPeerAddressOnEveryRequest } =
      await import("@publira/api-client/forwarded-hop");

    appendPeerAddressOnEveryRequest();
  }

  // Refuse to start rather than fail on the first shared read: every console
  // screen reads the platform's data with this token. Next.js does not call
  // `register` during `next build`, which runs without it.
  resolvePlatformServiceToken();
};
