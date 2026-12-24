import { Code, ConnectError } from "@publira/api-client/errors";
import {
  createForwardedInterceptor,
  forwardedHeadersOf,
  serviceCallContextValues,
} from "@publira/api-client/forwarded";
import { createPlatformApiClient } from "@publira/api-client/platform/client";
import { buildBearerHeaders } from "@publira/web-session";
import { headers } from "next/headers";

import { resolvePlatformServiceToken } from "./service-token";

const grpcBaseUrl = process.env.PUBLIRA_GRPC_URL ?? "http://localhost:8000/rpc";

const readForwardedHeaders = async () => {
  const requestHeaders = await headers();

  return forwardedHeadersOf(requestHeaders);
};

export const apiClient = createPlatformApiClient({
  baseUrl: grpcBaseUrl,
  interceptors: [createForwardedInterceptor(readForwardedHeaders)],
  transport: "grpc",
});

/**
 * Call options for a sessionless call the API holds against the client's
 * address, such as sign-in or a password reset. Only a call with a session gets the
 * address from the interceptor.
 */
export const buildClientAddressHeaders = async () => {
  const forwarded = await readForwardedHeaders();

  return { headers: forwarded };
};

/**
 * Call options for an RPC the operator's session authorizes. Without a token
 * it throws the `unauthenticated` the API would answer, so the call is never
 * sent and `withPlatformSessionReauth` handles it like a session the API
 * rejects.
 */
export const buildSessionHeaders = (accessToken: string) => {
  if (!accessToken) {
    throw new ConnectError("no session", Code.Unauthenticated);
  }

  return buildBearerHeaders(accessToken);
};

/**
 * The header the platform API reads a step-up token from, beside the session's
 * `Authorization` header.
 */
const STEP_UP_HEADER_NAME = "Publira-Step-Up";

/**
 * Call options for one of the RPCs that ask for a recent re-authentication:
 * the session, and the step-up token `Reauthenticate` answered on it. An
 * empty token sends the session alone, which those RPCs refuse with the reason
 * `REAUTHENTICATION_REQUIRED`.
 */
export const buildStepUpHeaders = (
  accessToken: string,
  stepUpToken: string
) => {
  const session = buildSessionHeaders(accessToken);

  return stepUpToken
    ? { headers: { ...session.headers, [STEP_UP_HEADER_NAME]: stepUpToken } }
    : session;
};

type CallOptions = NonNullable<Parameters<(typeof apiClient.auth)["getMe"]>[1]>;

/**
 * Call options for creating the first operator, which the API takes only from
 * the console's own server: the platform service token rides beside the client's
 * address, which the setup is still held against.
 */
export const buildInitialSetupHeaders = async () => {
  const forwarded = await readForwardedHeaders();

  return {
    headers: {
      ...forwarded,
      Authorization: `Bearer ${resolvePlatformServiceToken()}`,
    },
  };
};

/**
 * Call options for a read the console makes as itself: one of the platform
 * API's platform-level reads, whose answer is the same for every operator and
 * can therefore be cached once for all of them in a `"use cache"` scope. The
 * API refuses this credential on everything else.
 *
 * It says nothing about who is looking, so the exported read awaits
 * `verifyPlatformSession` before the cached function it signs. The context
 * value keeps the forwarded headers interceptor from reading `headers()`, which a
 * shared cache scope may not do.
 */
export const withServiceHeaders = (): CallOptions => ({
  contextValues: serviceCallContextValues(),
  headers: { Authorization: `Bearer ${resolvePlatformServiceToken()}` },
});

/**
 * The `cacheLife` profile of every cached read signed with
 * {@link withServiceHeaders}.
 *
 * None of what those reads answer changes only through this console's
 * Actions, which clear its tags: `publiractl` writes the platform's settings,
 * policies, and tenants straight to Postgres, and end users sign up on the
 * storefront. `publira server` revalidates no platform tag for any of them, so
 * each entry is refetched once it is a minute old rather than kept for the
 * default quarter of an hour.
 */
export const SHARED_READ_CACHE_LIFE = "minutes";
