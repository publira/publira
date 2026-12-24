-- RecordContentEventPurge records that a purge is about to delete a tenant's
-- events before purged_before. It never moves the mark back, so a run under a
-- period that was lengthened since cannot hide what an earlier run deleted.
-- name: RecordContentEventPurge :exec
INSERT INTO content_event_purges (tenant_id, purged_before)
VALUES (sqlc.arg(tenant_id), sqlc.arg(purged_before))
ON CONFLICT (tenant_id) DO UPDATE
SET purged_before = EXCLUDED.purged_before,
    updated_at = now()
WHERE content_event_purges.purged_before < EXCLUDED.purged_before;

-- name: ListContentEventPurgesAcrossTenants :many
SELECT tenant_id, purged_before
FROM content_event_purges
ORDER BY tenant_id;

-- What DeleteExpiredContentEvents would delete, for a dry run.
-- name: CountExpiredContentEvents :one
SELECT count(*)
FROM content_events old
WHERE old.tenant_id = sqlc.arg('tenant_id')
    AND old.occurred_at < sqlc.arg('cutoff');

-- Removes at most chunk_size of the tenant's events older than cutoff. The
-- ordered subquery is what keeps a chunk bounded:
-- idx_content_events_tenant_occurred_at hands back the tenant's oldest rows
-- without scanning the table. SKIP LOCKED then keeps two overlapping runs from
-- serializing on the same rows: whatever one run skips, the next one picks up.
-- name: DeleteExpiredContentEvents :execrows
WITH expired AS (
    SELECT old.id
    FROM content_events old
    WHERE old.tenant_id = sqlc.arg('tenant_id')
        AND old.occurred_at < sqlc.arg('cutoff')
    ORDER BY old.occurred_at
    LIMIT sqlc.arg('chunk_size')::bigint
    FOR UPDATE SKIP LOCKED
)
DELETE FROM content_events ce
USING expired
WHERE ce.id = expired.id;
