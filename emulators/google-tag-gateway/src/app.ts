/**
 * Stands in for Google's tag gateway (`https://<tag ID>.fps.goog`) during an
 * E2E run, so the storefront's gateway path forwards somewhere a spec can see.
 *
 * web-storefront reaches it through `PUBLIRA_GOOGLE_TAG_GATEWAY_URL`, which
 * `e2e/scripts/lib.sh` points here, and names the tag in the `Host` it sends as
 * it would to Google. Every request on another path than the two below is recorded,
 * with its method, path and query, headers, and body, and answered as the
 * gateway would:
 *
 * - a path ending in `/` is a loader (`/<gateway path>/?id=<tag ID>`), and
 *   answers a script that marks the page with the tag it loaded and sends one
 *   hit for it to `g/collect` under the same path, as a tag sends its hits to
 *   the path it was loaded from;
 * - `…/g/collect` is a hit, and answers `204` setting two of Google's
 *   first-party cookies, alongside a `Set-Cookie` and a `Clear-Site-Data` the
 *   storefront must not pass on, so a spec can tell what reached the browser;
 * - `…/healthy` answers `ok`, as Google's does.
 *
 * `GET /__e2e/requests` answers what was recorded, oldest first, and
 * `DELETE /__e2e/requests` forgets it.
 */
import { standIn } from "@publira/emulator-shared/stand-in";

interface RecordedRequest {
  body: string;
  headers: Record<string, string>;
  method: string;
  /** The path and query, as the storefront forwarded them. */
  url: string;
}

/**
 * The loader: it records which tag loaded on the page, and sends that tag's
 * hit to `g/collect` beside the loader's own path.
 */
const loaderScript = (tagId: string): string => `(() => {
  const state = (window.__e2eGatewayTag = window.__e2eGatewayTag || { loaded: [] });
  state.loaded.push(${JSON.stringify(tagId)});
  const loader = new URL(document.currentScript.src);
  const hit = new URL("g/collect", loader);
  hit.searchParams.set("v", "2");
  hit.searchParams.set("tid", ${JSON.stringify(tagId)});
  hit.searchParams.set("en", "page_view");
  fetch(hit, { body: "en=page_view", credentials: "include", keepalive: true, method: "POST" });
})();`;

/** A stand-in that has recorded nothing yet. */
export const createApp = () => {
  const recorded: RecordedRequest[] = [];

  return standIn()
    .get("/__e2e/requests", (c) => c.json(recorded))
    .delete("/__e2e/requests", (c) => {
      recorded.length = 0;

      return c.body(null, 204);
    })
    .use(async (c, next) => {
      const { pathname, search } = new URL(c.req.url);

      recorded.push({
        body: await c.req.text(),
        headers: c.req.header(),
        method: c.req.method,
        url: `${pathname}${search}`,
      });

      return await next();
    })
    .all("/:gateway/healthy", (c) => c.text("ok"))
    .all("/:gateway/g/collect", (c) =>
      c.body(null, 204, {
        "clear-site-data": '"cookies"',
        "set-cookie": [
          "FPLC=e2e-stand-in; Path=/; Max-Age=72000",
          "_ga=GA1.1.e2e-stand-in; Path=/; Max-Age=63072000",
          // The session cookie where the apps' cookies are not `Secure`,
          // which leaves the prefix off, and where they are.
          "publira_web_storefront_auth=; Path=/; Max-Age=0",
          "__Host-publira_web_storefront_auth=; Path=/; Max-Age=0; Secure",
          "e2e_stand_in=1; Path=/",
        ],
      })
    )
    .all("/:gateway/", (c) =>
      c.body(loaderScript(c.req.query("id") ?? ""), 200, {
        "cache-control": "no-store",
        "content-type": "application/javascript; charset=utf-8",
      })
    );
};
