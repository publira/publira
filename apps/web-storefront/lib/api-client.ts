import {
  createForwardedInterceptor,
  forwardedHeadersOf,
} from "@publira/api-client/forwarded";
import { createPublicApiClient } from "@publira/api-client/public/client";
import type { WebSessionPayload } from "@publira/web-session";
import {
  buildBearerHeaders,
  decryptSessionPayload,
  encryptSessionPayload,
  isSessionExpired,
  resolveAuthSecret,
} from "@publira/web-session";
import { readHostCookie } from "@publira/web-session/cookie-name";
import { cacheLife, cacheTag, io } from "next/cache";
import { cookies, headers } from "next/headers";

import {
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
} from "./auth-shared";

const DEFAULT_GRPC_URL = "http://localhost:8000/rpc";

const readForwardedHeaders = async () => {
  const requestHeaders = await headers();

  return forwardedHeadersOf(requestHeaders);
};

export const apiClient = createPublicApiClient({
  baseUrl: process.env.PUBLIRA_GRPC_URL ?? DEFAULT_GRPC_URL,
  interceptors: [createForwardedInterceptor(readForwardedHeaders)],
  transport: "grpc",
});

/**
 * Call options for every call sent for one person without a session, outside
 * a shared `"use cache"` scope: sign-in, sign-up, a password reset, a link's
 * token, a guest's contact message, a signed-out checkout. Without them the
 * API takes the call for the app's own, made for every reader at once, and
 * holds no one client to it; only a call with a session gets the address from
 * the interceptor.
 */
export const buildClientAddressHeaders = async () => {
  const forwarded = await readForwardedHeaders();

  return { headers: forwarded };
};

export const buildSessionHeaders = (accessToken: string) =>
  buildBearerHeaders(accessToken);

export const sealSessionCookieValue = (
  payload: WebSessionPayload
): Promise<string> => encryptSessionPayload(payload, resolveAuthSecret());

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
  cacheTag(getPublicSessionCacheTag(PUBLIC_SESSION_COOKIE_NAME));

  const cookieStore = await cookies();

  const raw =
    readHostCookie(cookieStore, PUBLIC_SESSION_COOKIE_NAME)?.trim() ?? "";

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
