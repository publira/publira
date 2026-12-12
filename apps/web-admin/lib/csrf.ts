import { getRequestHost } from "@publira/utils/request-host";
import { headers } from "next/headers";
import { forbidden } from "next/navigation";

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
 * Reject a mutation unless the browser sent it from this tenant's host.
 *
 * This app deliberately uses Origin/Referer validation instead of a
 * double-submit token. Tenant hosts are dynamic, so this compares the
 * request's advertised origin with the host the request was sent to, as
 * `getRequestHost` reads it, rather than a fixed deployment allowlist. A
 * Route Handler that changes something with the session cookie calls it too,
 * as the page upload does; the revalidation endpoint uses bearer
 * authentication instead, and the remaining handlers are GET-only.
 */
export const assertSameOrigin = async (): Promise<void> => {
  const requestHeaders = await headers();
  const host = getRequestHost(requestHeaders);
  const origin = requestHeaders.get("origin")?.trim();

  if (!host) {
    forbidden();
  }

  if (origin) {
    if (!isMatchingOrigin(origin, host)) {
      forbidden();
    }

    return;
  }

  const referer = requestHeaders.get("referer")?.trim();

  if (!referer || !isMatchingReferer(referer, host)) {
    forbidden();
  }
};
