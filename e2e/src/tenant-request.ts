import type { APIRequestContext, APIResponse } from "@playwright/test";

import { WEB_STOREFRONT_BASE_URL } from "./urls";

/**
 * `GET` a scenario tenant's URL through the Node-side `request` fixture.
 *
 * The fixture asks the operating system for a host's address, and not every one
 * answers for `*.localhost`, which only the browser resolves by itself. The
 * request goes to the edge at `localhost` instead, and names the tenant in its
 * `Host` header, which is what the edge and web-storefront read.
 */
export const requestTenantUrl = async (
  request: APIRequestContext,
  url: string | URL,
  headers: Record<string, string> = {}
): Promise<APIResponse> => {
  const { host, pathname, search } = new URL(url);

  return await request.get(
    new URL(`${pathname}${search}`, WEB_STOREFRONT_BASE_URL).toString(),
    { headers: { ...headers, Host: host } }
  );
};
