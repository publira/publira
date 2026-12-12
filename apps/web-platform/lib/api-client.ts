import {
  createForwardedInterceptor,
  forwardedHeadersOf,
  serviceCallContextValues,
} from "@publira/api-client/forwarded";
import { createPlatformApiClient } from "@publira/api-client/platform/client";
import {
  buildBearerHeaders,
  decryptSessionPayload,
  isSessionExpired,
  resolveAuthSecret,
} from "@publira/web-session";
import { readHostCookie } from "@publira/web-session/cookie-name";
import { cacheLife, cacheTag, io } from "next/cache";
import { cookies, headers } from "next/headers";

import {
  PLATFORM_SESSION_CACHE_TAG,
  PLATFORM_SESSION_COOKIE_NAME,
} from "./auth-shared";
import { resolvePlatformServiceToken } from "./platform-service-token";

// gRPC transport is used for internal Next.js → Go API communication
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

export const buildSessionHeaders = (accessToken: string) =>
  buildBearerHeaders(accessToken);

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
export const buildStepUpHeaders = (accessToken: string, stepUpToken: string) =>
  stepUpToken
    ? {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          [STEP_UP_HEADER_NAME]: stepUpToken,
        },
      }
    : buildSessionHeaders(accessToken);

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
 * is therefore cached once for all of them in a `"use cache"` scope. The API
 * refuses this credential on everything else.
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
 * The `cacheLife` profile of every read signed with {@link withServiceHeaders}.
 *
 * None of what those reads answer changes only through this console's
 * Actions, which clear its tags: `publiractl` writes the platform's settings,
 * policies, tenants, and members straight to Postgres, tenant admins change
 * their members from their own console, end users sign up on the storefront,
 * and an invitation expires with time. `publira server` revalidates no
 * platform tag for any of them, so each entry is refetched once it is a minute
 * old rather than kept for the default quarter of an hour.
 */
export const SHARED_READ_CACHE_LIFE = "minutes";

const looksLikeJwt = (value: string): boolean => value.split(".").length === 3;

/**
 * The access token in the session cookie, deduplicated within a request.
 *
 * `stale: Infinity` keeps this read from lowering the client cache time of the
 * routes that await it; how long a route stays fresh is for the reads that
 * hold its data to decide.
 */
const getAccessTokenFromCookie = async (): Promise<string> => {
  "use cache: private";
  cacheLife({ stale: Number.POSITIVE_INFINITY });
  cacheTag(PLATFORM_SESSION_CACHE_TAG);

  const cookieStore = await cookies();

  const raw =
    readHostCookie(cookieStore, PLATFORM_SESSION_COOKIE_NAME)?.trim() ?? "";

  if (!raw) {
    return "";
  }

  const payload = await decryptSessionPayload(raw, resolveAuthSecret());

  if (payload) {
    if (isSessionExpired(payload.expiresAt)) {
      return "";
    }

    return payload.accessToken.trim();
  }

  if (looksLikeJwt(raw)) {
    return raw;
  }

  return "";
};

/**
 * Session token for per-user (uncached) RPC.
 *
 * `await io()` marks the caller as I/O so the following gRPC call is excluded
 * from the static shell. Without it the transport's internal `Date.now()`
 * (`@connectrpc/connect-node` HTTP/2 session manager) is reported as an
 * unstable value during prerender. Inside a `"use cache"` scope it is a no-op.
 * @see https://nextjs.org/docs/app/api-reference/functions/io
 */
export const resolveAccessToken = async (accessToken = ""): Promise<string> => {
  await io();

  const token = accessToken.trim();

  if (token) {
    return token;
  }

  return await getAccessTokenFromCookie();
};
