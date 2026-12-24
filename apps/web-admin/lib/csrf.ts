/**
 * Every Server Action calls `assertSameOrigin` before it changes anything.
 *
 * A Route Handler that changes something with the session cookie calls it too,
 * as the page upload does; the revalidation endpoint uses bearer
 * authentication instead, and the remaining handlers are GET-only.
 */
export { assertSameOrigin } from "@publira/utils/same-origin-request";
