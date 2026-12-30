import type { APIRequestContext, APIResponse, Page } from "@playwright/test";

import { WEB_STOREFRONT_BASE_URL } from "./urls";

type RequestOptions = NonNullable<Parameters<APIRequestContext["fetch"]>[1]>;

/**
 * Request a URL on any host the edge routes through the Node-side `request`
 * fixture, with `GET` unless `options` names another method.
 *
 * The fixture asks the operating system for a host's address, and not every one
 * answers for `*.localhost`, which only the browser resolves by itself. The
 * request goes to the edge at `localhost` instead, and names the URL's host in
 * its `Host` header, which is what the edge and the apps read.
 *
 * The fixture picks its cookies by the address it connects to, so a request
 * made as the browser's session sends {@link browserCookies}.
 */
export const requestOnEdge = async (
  request: APIRequestContext,
  url: string | URL,
  options: RequestOptions = {}
): Promise<APIResponse> => {
  const target = new URL(url);
  const { host } = target;
  target.hostname = new URL(WEB_STOREFRONT_BASE_URL).hostname;

  return await request.fetch(target.toString(), {
    ...options,
    headers: { ...options.headers, Host: host },
  });
};

/** The `Cookie` header the browser of `page` sends with a request for `url`. */
export const browserCookies = async (
  page: Page,
  url: string
): Promise<{ Cookie: string }> => {
  const cookies = await page.context().cookies(url);

  return {
    Cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
  };
};
