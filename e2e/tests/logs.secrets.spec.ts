import { expect, test } from "@playwright/test";

import { knownSecrets } from "../src/known-secrets";
import { runLogLinesCarrying } from "../src/server-log";

test.describe("run logs", () => {
  test("carry none of the secrets the stack knows", async () => {
    expect(await runLogLinesCarrying(await knownSecrets())).toEqual([]);
  });
});
