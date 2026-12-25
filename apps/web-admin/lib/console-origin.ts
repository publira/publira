import { getRequestHost } from "@publira/utils/request-host";
import { tenantOrigin } from "@publira/utils/tenant-origin";
import { headers } from "next/headers";

/**
 * The origin operators open this console on, for the address a provider sends
 * them back to: the host of this request, under the scheme the install is
 * opened on. `null` when the request names no host.
 *
 * A forged `Host` gains nothing here: a provider sends an answer only to an
 * address that was registered with it.
 */
export const getConsoleOrigin = async (): Promise<string | null> => {
  const requestHeaders = await headers();

  return tenantOrigin(getRequestHost(requestHeaders) ?? "");
};
