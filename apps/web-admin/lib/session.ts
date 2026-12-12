import {
  decryptSessionPayload,
  isSessionExpired,
  resolveAuthSecret,
} from "@publira/web-session";
import { readHostCookie } from "@publira/web-session/cookie-name";
import { cacheLife, cacheTag, io } from "next/cache";
import { cookies } from "next/headers";

import {
  ADMIN_SESSION_CACHE_TAG,
  ADMIN_SESSION_COOKIE_NAME,
} from "./admin-auth-shared";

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
  cacheTag(ADMIN_SESSION_CACHE_TAG);

  const cookieStore = await cookies();

  const raw =
    readHostCookie(cookieStore, ADMIN_SESSION_COOKIE_NAME)?.trim() ?? "";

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

  // Transitional fallback: raw JWT stored without JWE.
  if (looksLikeJwt(raw)) {
    return raw;
  }

  return "";
};

/**
 * Returns the API access token from the encrypted browser session cookie.
 *
 * `await io()` marks the caller as I/O so the following gRPC call is excluded
 * from the static shell. Without it the transport's internal `Date.now()`
 * (`@connectrpc/connect-node` HTTP/2 session manager) is reported as an
 * unstable value during prerender. Inside a `"use cache"` scope it is a no-op.
 * @see https://nextjs.org/docs/app/api-reference/functions/io
 */
export const getAccessToken = async (): Promise<string> => {
  await io();

  return await getAccessTokenFromCookie();
};
