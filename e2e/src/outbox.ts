import { expect } from "@playwright/test";

import { querySql, quoteSqlLiteral } from "./db";

/**
 * Waiting for `publira worker` to finish what a request left it.
 *
 * Much of what a request causes — the account a sign-up opens, the mail a
 * reset sends, the bell rows an announcement writes — is done by the worker
 * after the RPC has answered, from the outbox events the request recorded. A
 * spec asserting that one of those did not happen reads too early when it
 * reads right after the response: the effect would not have happened yet
 * either way. It takes a checkpoint before the action and waits past it here
 * before asserting.
 */

/** Where a spec stood in a tenant's outbox before the action it follows. */
export interface OutboxCheckpoint {
  readonly eventTypes: readonly string[];
  /** The database's clock, which also stamps every event's `created_at`. */
  readonly since: string;
  readonly tenantPublicId: string;
}

/**
 * Mark the tenant's outbox before an action, so that {@link waitForWorker} can
 * tell the events the action records from those recorded before it.
 *
 * `eventTypes` narrows the events waited for to the ones the action records,
 * for a tenant other suites write to at the same time; a tenant the suite owns
 * leaves it empty and waits for every event recorded after the checkpoint.
 */
export const outboxCheckpoint = (
  tenantPublicId: string,
  eventTypes: readonly string[] = []
): OutboxCheckpoint => ({
  since: querySql("SELECT clock_timestamp();"),
  eventTypes,
  tenantPublicId,
});

/**
 * How many of the events recorded since `checkpoint`, or queued while one of
 * them was handled, the worker has still to finish.
 *
 * A handler commits what it queues before the worker marks its own event done,
 * so everything an event queued was created between that event's `created_at`
 * and the `updated_at` it was finished at. In a tenant other suites share, that
 * span also holds their events: those count only while they are due, so one
 * waiting out a retry backoff does not hold this wait for minutes.
 */
const unfinishedEvents = (checkpoint: OutboxCheckpoint): number => {
  const typeFilter =
    checkpoint.eventTypes.length === 0
      ? ""
      : `AND e.event_type IN (${checkpoint.eventTypes.map(quoteSqlLiteral).join(", ")})`;

  return Number(
    querySql(`
      WITH tenant AS (
        SELECT id FROM tenants
        WHERE public_id = ${quoteSqlLiteral(checkpoint.tenantPublicId)}
      ),
      recorded AS (
        SELECT e.id, e.status, e.created_at, e.updated_at
        FROM outbox_events e
        WHERE e.tenant_id = (SELECT id FROM tenant)
          AND e.created_at >= ${quoteSqlLiteral(checkpoint.since)}::timestamptz
          ${typeFilter}
      )
      SELECT
        (SELECT COUNT(*) FROM recorded
          WHERE status IN ('pending', 'processing'))
        + (SELECT COUNT(*) FROM outbox_events e
          WHERE e.tenant_id = (SELECT id FROM tenant)
            AND e.status IN ('pending', 'processing')
            AND e.available_at <= now()
            AND e.id NOT IN (SELECT id FROM recorded)
            AND EXISTS (
              SELECT 1 FROM recorded r
              WHERE e.created_at BETWEEN r.created_at AND r.updated_at
            ));
    `)
  );
};

/**
 * Wait until the worker has finished every event recorded since `checkpoint`
 * and every event those queued, done or given up on as dead. Only then does a
 * mail, an account, or a notification that is still missing mean it was not
 * sent, opened, or written.
 *
 * An action that recorded nothing returns at once: there is nothing for the
 * worker to do, so nothing it could still do later.
 */
export const waitForWorker = async (
  checkpoint: OutboxCheckpoint,
  timeoutMs = 30_000
): Promise<void> => {
  await expect
    .poll(() => unfinishedEvents(checkpoint), {
      message: `the worker did not finish the outbox events of ${checkpoint.tenantPublicId} recorded since ${checkpoint.since}`,
      timeout: timeoutMs,
    })
    .toBe(0);
};
