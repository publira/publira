import { tenantUrlScheme } from "@publira/cookie-name/tenant-url-scheme";

import { normalizeHost } from "./normalize-host";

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
