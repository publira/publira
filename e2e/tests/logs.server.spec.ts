import { expect, test } from "@playwright/test";

import { unexpectedProcessLogLines } from "../src/server-log";

/** The errors a passing run provokes on purpose. */
const EXPECTED_ERRORS = [
  // A spec that shows a series or an episode on the site and then deletes it
  // while cleaning up can delete it before the server has recorded the view
  // the page reported, and the insert then names a row that no longer exists.
  /^level=ERROR msg="failed to insert view event" event_type=\w+ .* violates foreign key constraint \\"content_events_tenant_(?:series|episode)_id_fkey\\"/u,
  // `image-delivery.outage.spec.ts` asks for this one image while the image
  // processing service is down.
  /^level=ERROR msg="failed to convert through the image processing service" error="(?:the image processing service did not start on the image: )?unavailable: .*" object_key=tenants\/SeedTNNTAAA1\/seed\/eye-catch\/card-1-square-w600\.jpg/u,
];

test.describe("server log", () => {
  test("carries no error but the ones a passing run provokes", async () => {
    expect(await unexpectedProcessLogLines("server", EXPECTED_ERRORS)).toEqual(
      []
    );
  });
});
