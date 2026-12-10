/**
 * Server startup hooks. Registers OpenTelemetry and appends the address each
 * request arrives from to its forwarded headers before handling requests.
 * Client-side counterpart: instrumentation-client.ts
 */
import { registerTracing } from "@publira/tracing";

export const register = async () => {
  registerTracing("publira-web-platform");

  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { appendPeerAddressOnEveryRequest } =
      await import("@publira/api-client/forwarded-hop");

    appendPeerAddressOnEveryRequest();

    // Fail the startup, as publira server does, on a secret given both as a
    // variable and as a file, or as a file that cannot be read: Next.js then
    // answers every request, /livez included, with 500, rather than serving
    // until the first request that reads it.
    const { readSecretEnv } = await import("@publira/secret-env");

    for (const name of ["PUBLIRA_AUTH_SECRET", "PUBLIRA_REVALIDATE_TOKEN"]) {
      readSecretEnv(name);
    }

    // The token is required as well, since every console screen reads
    // the platform's data with this token. Next.js does not call
    // `register` during `next build`, which runs without it.
    const { resolvePlatformServiceToken } =
      await import("./lib/platform-service-token");

    resolvePlatformServiceToken();
  }
};
