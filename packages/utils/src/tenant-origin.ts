import { tenantUrlScheme } from "@publira/web-session/tenant-url-scheme";

const normalizeHost = (domain: string): string => {
  let host = domain.trim();

  if (host.startsWith("https://")) {
    host = host.slice("https://".length);
  } else if (host.startsWith("http://")) {
    host = host.slice("http://".length);
  }

  if (host.endsWith("/")) {
    host = host.slice(0, -1);
  }

  return host;
};

/**
 * The origin of `domain`. The scheme is `PUBLIRA_TENANT_URL_SCHEME`, `https`
 * when unset. `null` when `domain` names no host.
 */
export const tenantOrigin = (domain: string): string | null => {
  const host = normalizeHost(domain);

  if (host === "") {
    return null;
  }

  return `${tenantUrlScheme()}://${host}`;
};
