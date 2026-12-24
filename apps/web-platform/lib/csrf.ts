/**
 * Every Server Action calls `assertSameOrigin` before it changes anything.
 *
 * A Route Handler that changes something with the session cookie has to call it
 * too; the revalidation endpoint checks `X-Revalidate-Token` instead of the
 * session, and the remaining handlers are GET-only.
 */
export { assertSameOrigin } from "@publira/utils/same-origin-request";
