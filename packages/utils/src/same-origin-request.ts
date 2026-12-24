import { headers } from "next/headers";
import { forbidden } from "next/navigation";

import { getRequestHost } from "./request-host";

const isHttpOrigin = (value: URL): boolean =>
  value.protocol === "http:" || value.protocol === "https:";

const sameHost = (left: string, right: string): boolean =>
  left.toLowerCase() === right.toLowerCase();

/**
 * Compares the host alone, so an `http:` Origin on the host is accepted. The
 * scheme the browser used is known only when the edge names it, and a host
 * served over HTTPS sends `Strict-Transport-Security`, which keeps a browser
 * that holds its session from loading an `http:` page on it at all.
 */
const isMatchingOrigin = (value: string, host: string): boolean => {
  try {
    const origin = new URL(value);

    return (
      isHttpOrigin(origin) &&
      origin.origin === value &&
      sameHost(origin.host, host)
    );
  } catch {
    return false;
  }
};

const isMatchingReferer = (value: string, host: string): boolean => {
  try {
    const referer = new URL(value);

    return isHttpOrigin(referer) && sameHost(referer.host, host);
  } catch {
    return false;
  }
};

/**
 * Whether the browser sent this request from the host it was sent to.
 *
 * The apps validate Origin/Referer instead of a double-submit token. Tenant
 * hosts are dynamic, so this compares the request's advertised origin with the
 * host the request was sent to, as `getRequestHost` reads it, rather than a
 * fixed deployment allowlist.
 *
 * The headers are a parameter rather than read here, because a Route Handler
 * already holds the request and answers a rejection with a status code, while
 * a Server Action reads the ambient request and answers with `forbidden()`.
 */
export const isSameOriginRequest = (
  requestHeaders: Pick<Headers, "get">
): boolean => {
  const host = getRequestHost(requestHeaders);

  if (!host) {
    return false;
  }

  const origin = requestHeaders.get("origin")?.trim();

  if (origin) {
    return isMatchingOrigin(origin, host);
  }

  const referer = requestHeaders.get("referer")?.trim();

  return referer !== undefined && isMatchingReferer(referer, host);
};

/** Reject a mutation unless {@link isSameOriginRequest} accepts its request. */
export const assertSameOrigin = async (): Promise<void> => {
  if (!isSameOriginRequest(await headers())) {
    forbidden();
  }
};
