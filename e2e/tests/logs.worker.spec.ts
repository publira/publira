import { expect, test } from "@playwright/test";

import { unexpectedProcessLogLines } from "../src/server-log";

/**
 * The errors a passing run provokes on purpose.
 * `platform.search-settings.spec.ts` and the Platform Console's documentation
 * screenshots point the search at an address nothing listens on, so a build of
 * the index fails, and is tried again, until they point it back.
 *
 * `storefront.contact-form.spec.ts` sends messages and then removes them by
 * applying its scenario again, so a staff email the worker has not sent by then
 * is about a message that no longer exists.
 *
 * `admin.api-keys-and-webhooks.spec.ts` registers an endpoint on a loopback
 * address the worker is not told to allow, so the worker gives each delivery
 * to it up at once.
 */
const EXPECTED_ERRORS = [
  /^level=ERROR msg="search index build failed" job_kind=maintenance\.build_search_index job_id=\d+ attempt=\d+ error="opensearchbackend: the search engine at http:\/\/127\.0\.0\.1:9 does not answer: /u,
  /^level=ERROR msg="outbox event dead" event_id=\S+ event_type=contact_message_staff_email idempotency_key=\S+ attempts=\d+ error="contact message \S+ no longer exists"/u,
  /^level=ERROR msg="outbox event dead" event_id=\S+ event_type=webhook_delivery idempotency_key=\S+ attempts=\d+ error="the host resolves to a private, loopback, or otherwise restricted address"/u,
];

test.describe("worker log", () => {
  test("carries no error but the ones a passing run provokes", async () => {
    expect(await unexpectedProcessLogLines("worker", EXPECTED_ERRORS)).toEqual(
      []
    );
  });
});
