import { expect } from "@playwright/test";

import { querySql, quoteSqlLiteral, runSql } from "./db";

/**
 * Advance a scheduled episode so the ticker.publish_episodes job can pick it up
 * without waiting for the minute-granularity `datetime-local` value.
 * The listing stays `scheduled`; only `scheduled_at` moves into the past.
 */
export const nudgeScheduledEpisodeReady = (episodePublicId: string): void => {
  runSql(`
    UPDATE episode_listings el
    SET scheduled_at = NOW() - INTERVAL '5 seconds'
    FROM episodes e
    WHERE e.id = el.episode_id
      AND e.public_id = ${quoteSqlLiteral(episodePublicId)}
      AND el.status = 'scheduled';
  `);
};

/**
 * Wait until a ticker.publish_episodes pass that started after this call has
 * completed, so an episode that was due before the call and is still not
 * published was left out by the job rather than not reached yet.
 */
export const waitForPublishEpisodesPass = async (): Promise<void> => {
  const since = querySql("SELECT clock_timestamp()");

  await expect
    .poll(
      () =>
        querySql(`
          SELECT EXISTS (
            SELECT 1
            FROM river_job
            WHERE kind = 'ticker.publish_episodes'
              AND state = 'completed'
              AND attempted_at > ${quoteSqlLiteral(since)}::timestamptz
          )
        `),
      {
        message: "the worker completed no pass of ticker.publish_episodes",
        timeout: 30_000,
      }
    )
    .toBe("t");
};

/** The listing status of one episode, as the publish job reads it. */
export const episodeStatusInDb = (episodePublicId: string): string =>
  querySql(`
    SELECT el.status
    FROM episodes e
    JOIN episode_listings el ON el.episode_id = e.id
    WHERE e.public_id = ${quoteSqlLiteral(episodePublicId)}
    LIMIT 1
  `);

/**
 * Wait until the ticker.publish_episodes job has promoted the listing. Poll via
 * SQL (not web-storefront): a premature storefront request would cache the 404
 * under `"use cache"` and keep failing after the worker succeeds.
 */
export const waitUntilEpisodePublishedInDb = async (
  episodePublicId: string
): Promise<void> => {
  await expect
    .poll(() => episodeStatusInDb(episodePublicId), {
      message: `episode ${episodePublicId} was not published by the worker`,
      timeout: 30_000,
    })
    .toBe("published");
};
