-- name: GetSeriesFreeAfterSettings :one
-- One series' free-after-publication rule. No row means the rule was never
-- configured, which the caller answers with the column defaults: off.
SELECT series_id,
    enabled,
    days_after_publication,
    excluded_latest_count
FROM series_free_after_settings
WHERE tenant_id = sqlc.arg('tenant_id')
    AND series_id = sqlc.arg('series_id');

-- name: UpsertSeriesFreeAfterSettings :one
INSERT INTO series_free_after_settings (
        tenant_id,
        series_id,
        enabled,
        days_after_publication,
        excluded_latest_count
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('series_id'),
        sqlc.arg('enabled'),
        sqlc.arg('days_after_publication'),
        sqlc.arg('excluded_latest_count')
    ) ON CONFLICT (series_id) DO
UPDATE
SET enabled = EXCLUDED.enabled,
    days_after_publication = EXCLUDED.days_after_publication,
    excluded_latest_count = EXCLUDED.excluded_latest_count,
    updated_at = NOW()
RETURNING series_id,
    enabled,
    days_after_publication,
    excluded_latest_count;

-- name: ListSeriesFreeAfterRulesOutOfLineAcrossTenants :many
-- The rules that are on whose windows differ from what series_free_after_episodes
-- says they cover, for the worker's pass: an episode the rule covers without a
-- window of its own or with one that can be brought forward, or a window on an
-- episode the rule no longer covers. A series whose windows are in line is left
-- out, so a pass neither locks nor writes it. The pass reads each rule again
-- under the series lock before it writes, so a rule turned off after this
-- listing writes nothing.
--
-- This spans every tenant, so the connection must bypass RLS.
WITH covered AS (
    SELECT tenant_id,
        series_id,
        rule_window_id,
        rule_window_starts_at,
        starts_at
    FROM series_free_after_episodes
)
SELECT c.tenant_id,
    c.series_id
FROM covered c
WHERE c.rule_window_id IS NULL
    OR c.rule_window_starts_at > c.starts_at
UNION
SELECT s.tenant_id,
    s.series_id
FROM series_free_after_settings s
    JOIN episode_free_windows w ON w.tenant_id = s.tenant_id
    AND w.rule_series_id = s.series_id
WHERE s.enabled
    AND NOT EXISTS (
        SELECT 1
        FROM covered c
        WHERE c.series_id = s.series_id
            AND c.rule_window_id = w.id
    )
ORDER BY tenant_id,
    series_id;

-- name: LockSeriesForFreeAfterRule :one
-- Holds the series row while the worker writes the rule's windows. Saving the
-- rule takes the same row FOR UPDATE, and so do the writes that add or reorder
-- the series' episodes, so the windows a pass writes follow the rule and the
-- episode order as they stand when it commits. The rule is read again in a
-- statement of its own afterwards: READ COMMITTED freezes a statement's
-- snapshot at its start, so a read that waited for the lock in this statement
-- would still see the rule as it was before the wait.
SELECT id
FROM series
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
FOR SHARE;

-- name: ListSeriesFreeAfterEpisodes :many
-- The episodes of one series its rule covers now, as series_free_after_episodes
-- decides them, in the series' order. None when the rule is off.
SELECT episode_id,
    rule_window_id,
    rule_window_starts_at,
    starts_at
FROM series_free_after_episodes
WHERE tenant_id = sqlc.arg('tenant_id')
    AND series_id = sqlc.arg('series_id')
ORDER BY from_end DESC;

-- name: CreateSeriesFreeAfterWindow :one
-- A window the rule opens on one episode. It runs to the far end, which the
-- table's check holds every rule's window to: it ends when the rule stops
-- covering the episode and the window is deleted.
INSERT INTO episode_free_windows (
        id,
        tenant_id,
        public_id,
        episode_id,
        starts_at,
        ends_at,
        rule_series_id
    )
VALUES (
        sqlc.arg('id'),
        sqlc.arg('tenant_id'),
        sqlc.arg('public_id'),
        sqlc.arg('episode_id'),
        sqlc.arg('starts_at'),
        '9999-12-31 00:00:00+00'::timestamptz,
        sqlc.arg('series_id')::uuid
    )
RETURNING id,
    starts_at;

-- name: MoveSeriesFreeAfterWindowStart :one
-- Brings a rule's window forward to where it is due to start, once the window
-- scheduled by hand it was waiting behind has been deleted. The start it moves
-- to is a new boundary, so it is owed again.
UPDATE episode_free_windows
SET starts_at = sqlc.arg('starts_at'),
    start_revalidated_at = NULL
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND rule_series_id IS NOT NULL
    AND starts_at > sqlc.arg('starts_at')
RETURNING id,
    starts_at;

-- name: DeleteSeriesFreeAfterWindowsExcept :many
-- Removes the windows the series' rule wrote on every episode but the ones it
-- still covers, which is all of them when the rule is turned off. A window
-- scheduled by hand is never one of them.
DELETE FROM episode_free_windows w
WHERE w.tenant_id = sqlc.arg('tenant_id')
    AND w.rule_series_id = sqlc.arg('series_id')::uuid
    AND NOT (w.episode_id = ANY(sqlc.arg('kept_episode_ids')::uuid []))
RETURNING w.id,
    w.starts_at;
