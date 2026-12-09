import { expect, test } from "@playwright/test";

import { unexpectedProcessLogLines } from "../src/server-log";

/**
 * The errors a passing run provokes on purpose. `platform.setup.spec.ts`
 * empties `platform_config` to reach `/setup`, whose screen reads the platform
 * settings expecting the read to fail, and the server logs the missing row as
 * a failure of its own (#7175).
 *
 * A browser abandons a request whenever a test navigates away from a page, or
 * closes it, before every image on it has loaded. The image server logs the
 * canceled read, of the database or of the bucket, at ERROR, and so does the
 * pool hook that discards the connection the canceled query left behind
 * (#7176).
 *
 * A spec that shows a series or an episode on the site and then deletes it
 * while cleaning up can delete it before the server has recorded the view the
 * page reported, and the insert then names a row that no longer exists.
 */
const EXPECTED_ERRORS = [
  /^level=ERROR msg="failed to read platform settings" error="sql: no rows in result set"/u,
  /^level=ERROR msg="[^"]+" error="[^"]*context canceled"/u,
  /^level=ERROR msg="failed to insert view event" event_type=\w+ .* violates foreign key constraint \\"content_events_tenant_(?:series|episode)_id_fkey\\"/u,
  /^level=ERROR msg="failed to clear app\.current_(?:tenant|user)_id; discarding connection" error="driver: bad connection"/u,
];

test.describe("server log", () => {
  test("carries no error but the ones a passing run provokes", async () => {
    expect(await unexpectedProcessLogLines("server", EXPECTED_ERRORS)).toEqual(
      []
    );
  });
});
