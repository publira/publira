/**
 * Every Server Action calls `assertSameOrigin` before it changes anything.
 *
 * The Route Handlers that skip this guard each say why in their own file: the
 * revalidation endpoint uses its own bearer token, a webhook is verified by
 * its signature or token upstream, and the rest are GET-only.
 */
export {
  assertSameOrigin,
  isSameOriginRequest,
} from "@publira/utils/same-origin-request";
