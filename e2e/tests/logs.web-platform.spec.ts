import { expect, test } from "@playwright/test";

import { unexpectedServerLogLines } from "../src/server-log";

/**
 * The errors a passing run provokes on purpose.
 * `platform.error-boundary.spec.ts` renders the console while the API is down,
 * where a request finds nothing listening: one the GOAWAY of the stopping API
 * refused is sent again and finds the same. It fails a render, or the operator
 * read, which says so and whose caller then fails the render outside the cache
 * scope. The proxy's setup status read says so as well, and keeps routing on
 * the last answer. An operator navigated away mid-stream closes the response
 * React is still rendering into.
 *
 * Node.js prints an error as its class name followed by `[ConnectError]`, and
 * the production build mangles that class name, so the patterns take any.
 */
const EXPECTED_ERRORS = [
  /^⨯ \S+ \[ConnectError\]: \[unavailable\] connect ECONNREFUSED \S+$/u,
  /^\[web-platform\] (?:checkSetupStatus|getPlatformCurrentOperator) failed \S+ \[ConnectError\]: \[unavailable\] connect ECONNREFUSED \S+$/u,
  /^⨯ Error: The signed-in operator could not be read\.$/u,
  /^⨯ Error: The destination stream closed early\.$/u,
];

test.describe("web-platform server log", () => {
  test("carries only the lines a passing run leaves", async () => {
    expect(
      await unexpectedServerLogLines("web-platform", EXPECTED_ERRORS)
    ).toEqual([]);
  });
});
