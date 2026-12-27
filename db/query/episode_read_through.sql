-- The console's read-through report: how many of the members who opened an
-- episode finished it, over a range of the tenant's days, from the
-- content_daily_stats rows content_stats.sql rebuilds.
--
-- Expected plan (an empty table may still seq-scan; SET enable_seqscan = off
-- in the integration test confirms the index is eligible):
--   ListEpisodeReadThroughDesc / ListEpisodeReadThroughAsc
--     -> idx_content_daily_stats_tenant_date for the window, then a sort on the
--        aggregate it groups (see the note there)

-- The read-through report the console shows, over a closed range of stat
-- dates, which are the tenant's own calendar days. Both halves of the rate
-- come from the same cohort: complete_count is the members who finished the
-- episode in the range, member_view_count the views those same signed-in
-- members opened it with. view_count is not usable here — it counts anonymous
-- readers, who cannot produce a completion at all.
--
-- No index can serve this scan: the sort key is an aggregate of the rows the
-- query itself groups, the way ListRecommendedSeriesIDsAsc sorts by a rank its own
-- JSON supplies. It stays bounded by one tenant's episode rows inside the
-- report window, which idx_content_daily_stats_tenant_date narrows first.
--
-- (complete_count, entity_id) is unique because entity_id alone is, so the
-- keyset scan can neither skip nor repeat episodes that tie on completions.
-- name: ListEpisodeReadThroughDesc :many
WITH totals AS (
    SELECT s.entity_id,
        sum(s.complete_count)::bigint AS complete_count,
        sum(s.member_view_count)::bigint AS member_view_count
    FROM content_daily_stats s
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.entity_type = 'episode'
        AND s.stat_date >= sqlc.arg('period_start')
        AND s.stat_date <= sqlc.arg('period_end')
    GROUP BY s.entity_id
    HAVING sum(s.complete_count) > 0 OR sum(s.member_view_count) > 0
)
SELECT t.entity_id AS episode_id,
    t.complete_count,
    t.member_view_count,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    sr.id AS series_id,
    sr.public_id AS series_public_id,
    srtr.title AS series_title
FROM totals t
    JOIN episodes e ON e.tenant_id = sqlc.arg('tenant_id') AND e.id = t.entity_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series sr ON sr.tenant_id = e.tenant_id AND sr.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(sr.id, '') srtr
WHERE (
        sqlc.narg('cursor_entity_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (t.complete_count, t.entity_id) <= (
                sqlc.narg('cursor_complete_count')::bigint,
                sqlc.narg('cursor_entity_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (t.complete_count, t.entity_id) < (
                sqlc.narg('cursor_complete_count')::bigint,
                sqlc.narg('cursor_entity_id')::uuid
            )
        )
    )
ORDER BY t.complete_count DESC, t.entity_id DESC
LIMIT sqlc.arg('limit');

-- ListEpisodeReadThroughDesc walked the other way, to build a previous page.
-- The order it describes is the same one.
-- name: ListEpisodeReadThroughAsc :many
WITH totals AS (
    SELECT s.entity_id,
        sum(s.complete_count)::bigint AS complete_count,
        sum(s.member_view_count)::bigint AS member_view_count
    FROM content_daily_stats s
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.entity_type = 'episode'
        AND s.stat_date >= sqlc.arg('period_start')
        AND s.stat_date <= sqlc.arg('period_end')
    GROUP BY s.entity_id
    HAVING sum(s.complete_count) > 0 OR sum(s.member_view_count) > 0
)
SELECT t.entity_id AS episode_id,
    t.complete_count,
    t.member_view_count,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    sr.id AS series_id,
    sr.public_id AS series_public_id,
    srtr.title AS series_title
FROM totals t
    JOIN episodes e ON e.tenant_id = sqlc.arg('tenant_id') AND e.id = t.entity_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series sr ON sr.tenant_id = e.tenant_id AND sr.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(sr.id, '') srtr
WHERE (
        sqlc.narg('cursor_entity_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (t.complete_count, t.entity_id) >= (
                sqlc.narg('cursor_complete_count')::bigint,
                sqlc.narg('cursor_entity_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (t.complete_count, t.entity_id) > (
                sqlc.narg('cursor_complete_count')::bigint,
                sqlc.narg('cursor_entity_id')::uuid
            )
        )
    )
ORDER BY t.complete_count ASC, t.entity_id ASC
LIMIT sqlc.arg('limit');

-- The tenant-wide numerator and denominator for the same window. This is the
-- headline metric rather than a page count, so it does not fall under the "no
-- total for a cursor list" rule: it stays the same value on every page, and a
-- rate assembled from one page's rows would describe that page instead of the
-- period.
--
-- It counts only the episodes that still exist, because the rows above join
-- episodes and so leave a deleted one out: content_daily_stats.entity_id has
-- no foreign key, and deleting an episode leaves its daily rows behind. Without
-- the join the period's rate would keep counting what no row shows.
-- name: GetEpisodeReadThroughTotals :one
SELECT COALESCE(sum(s.complete_count), 0)::bigint AS complete_count,
    COALESCE(sum(s.member_view_count), 0)::bigint AS member_view_count
FROM content_daily_stats s
    JOIN episodes e ON e.tenant_id = s.tenant_id AND e.id = s.entity_id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.entity_type = 'episode'
    AND s.stat_date >= sqlc.arg('period_start')
    AND s.stat_date <= sqlc.arg('period_end');
