import { getTenantDomainCandidates } from "@publira/utils/request-host";
import {
  decryptSessionPayload,
  isSessionExpired,
  resolveAuthSecret,
} from "@publira/web-session";
import { readHostCookie } from "@publira/web-session/cookie-name";
import { cacheLife, cacheTag, io } from "next/cache";
import { cookies, headers } from "next/headers";

import { apiClient } from "./api-client";
import {
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
  publicSessionAudience,
} from "./auth-shared";
import { createTenantResolver, SUSPENDED_TENANT } from "./tenant-resolution";

const resolveTenantByDomain = createTenantResolver(apiClient);

/**
 * The tenant the request's host resolves to, or `""` when it resolves to none
 * the site serves.
 *
 * The session is checked against the host rather than the `[tenant_id]`
 * segment or a form field: a Server Action and a Route Handler cannot read the
 * segment, and a form field is whatever the client sent. A lookup that fails
 * is no tenant and so no session, rather than a throw from inside the cache
 * scope.
 */
const resolveHostTenantId = async (): Promise<string> => {
  try {
    const tenant = await resolveTenantByDomain(
      getTenantDomainCandidates(await headers())
    );

    return tenant === null || tenant === SUSPENDED_TENANT
      ? ""
      : tenant.tenantId;
  } catch {
    return "";
  }
};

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

  const tenantId = await resolveHostTenantId();

  if (!tenantId) {
    return "";
  }

  const payload = await decryptSessionPayload(
    raw,
    resolveAuthSecret(),
    publicSessionAudience(tenantId)
  );

  if (payload) {
    if (isSessionExpired(payload.expiresAt)) {
      return "";
    }

    return payload.accessToken.trim();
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
