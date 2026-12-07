import { expect, test } from "@playwright/test";

import { unexpectedServerLogLines } from "../src/server-log";

/**
 * The errors a passing run provokes on purpose. `admin.error-boundary.spec.ts`
 * renders the console while the API is down, where a request finds nothing
 * listening: one the GOAWAY of the stopping API refused is sent again and
 * finds the same. It fails a render, or a cached read that says so: the public
 * tenant read, which renders the console without the tenant's name and theme,
 * or the operator read, whose caller then fails the render outside the cache
 * scope. An operator navigated away mid-stream closes the response React is
 * still rendering into.
 *
 * Node.js prints an error as its class name followed by `[ConnectError]`, and
 * the production build mangles that class name, so the patterns take any.
 */
const EXPECTED_ERRORS = [
  /^⨯ \S+ \[ConnectError\]: \[unavailable\] connect ECONNREFUSED \S+$/u,
  /^\[web-admin\] \w+ failed \S+ \[ConnectError\]: \[unavailable\] connect ECONNREFUSED \S+$/u,
  /^⨯ Error: The signed-in operator could not be read\.$/u,
  /^⨯ Error: The destination stream closed early\.$/u,
];

test.describe("web-admin server log", () => {
  test("carries only the lines a passing run leaves", async () => {
    expect(
      await unexpectedServerLogLines("web-admin", EXPECTED_ERRORS)
    ).toEqual([]);
  });
});
