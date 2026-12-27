-- The daily stats rebuild (server/internal/contentstats): one tenant's rows of
-- content_daily_stats, reader_daily_activity, and episode_page_reach_stats for
-- one of its own calendar days, and the totals summed from them. stat_date is
-- that local date and time_zone the zone it is read in, so the window is the
-- instants between two local midnights and stays 24 hours only where the zone
-- has no offset change that day.
--
-- Each table has three queries. Rebuild* reads and writes the day in one
-- statement, on the primary. ReadRebuilt* reads the same rows on a replica,
-- one JSON object per row, and InsertCopied* writes a batch of those on the
-- primary. The first two therefore carry the same WITH clause, which
-- TestQueriesThatShareARuleSpellItAlike holds them to.

-- The day's source rows, under the conditions the rebuild reads them by. A
-- purchase counts only where RebuildContentDailyStats reads it: a coin pack, a
-- volume, a series bundle, or a tip yields no stats row, so a day holding
-- nothing else would otherwise fail the check that a non-empty source produced
-- rows, and stop the tenant's catch-up at that day.
-- name: CountContentStatsSources :one
SELECT
    (SELECT count(*)
     FROM content_events ce
     WHERE ce.tenant_id = sqlc.arg('tenant_id')
       AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND ce.event_type IN ('episode_view', 'series_view', 'episode_complete', 'rating', 'favorite')) AS events,
    (SELECT count(*)
     FROM purchases p
     JOIN episodes e ON e.tenant_id = p.tenant_id AND e.id = p.episode_id
     WHERE p.tenant_id = sqlc.arg('tenant_id')
       AND p.purchased_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND p.purchased_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND NOT p.is_test
       AND p.kind <> 'tip') AS purchases,
    (SELECT count(*)
     FROM episode_comments c
     WHERE c.tenant_id = sqlc.arg('tenant_id')
       AND c.status = 'published'
       AND c.published_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND c.published_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)) AS comments,
    (SELECT count(*)
     FROM content_events ce
     WHERE ce.tenant_id = sqlc.arg('tenant_id')
       AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND ce.event_type IN ('episode_view', 'episode_complete', 'purchase')
       AND ce.user_id IS NOT NULL) AS member_activity,
    (SELECT count(*)
     FROM episode_reading_positions rp
     WHERE rp.tenant_id = sqlc.arg('tenant_id')
       AND rp.updated_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND rp.updated_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)) AS positions;

-- name: DeleteContentDailyStats :exec
DELETE FROM content_daily_stats
WHERE tenant_id = sqlc.arg('tenant_id')
    AND stat_date = sqlc.arg('stat_date')::date;

-- purchase_count comes from the purchases table alone. A purchase is also
-- projected into content_events, so counting both sources would double every
-- sale; purchases is the one that owns the fact. A test purchase, from a
-- store's sandbox or a payment provider's test mode, is left out, since no
-- reader paid for it.
--
-- comment_count comes from episode_comments for the same reason and one more:
-- content_events records that a comment was published and never that it was
-- taken down again, so a count built from the events would keep counting a
-- comment staff removed. Reading the comment rows instead means a hidden or
-- withdrawn comment is gone from the next rebuild of its day, while the row
-- already written for a past day keeps the day as it stood.
--
-- rating_count and rating_sum are the day's flow, the rating events that
-- occurred on stat_date, and not a stock average: a member who re-rates is
-- counted on both days, and one who never re-rates on no day after the first.
-- Summing them across a range therefore averages the ratings given in it, not
-- the scores readers currently stand at, which episode_ratings holds.
-- name: RebuildContentDailyStats :execrows
WITH episode_events AS (
    SELECT
        ce.episode_id AS entity_id,
        count(*) FILTER (WHERE ce.event_type = 'episode_view') AS view_count,
        count(DISTINCT ce.actor_key) FILTER (WHERE ce.event_type = 'episode_view') AS unique_viewer_count,
        count(*) FILTER (WHERE ce.event_type = 'episode_view' AND ce.user_id IS NOT NULL) AS member_view_count,
        count(*) FILTER (WHERE ce.event_type = 'episode_complete') AS complete_count,
        count(*) FILTER (WHERE ce.event_type = 'rating') AS rating_count,
        COALESCE(sum(ce.rating_score) FILTER (WHERE ce.event_type = 'rating'), 0) AS rating_sum
    FROM content_events ce
    JOIN episodes e ON e.tenant_id = ce.tenant_id AND e.id = ce.episode_id
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type IN ('episode_view', 'episode_complete', 'rating')
        AND ce.episode_id IS NOT NULL
    GROUP BY ce.episode_id
), purchases_by_episode AS (
    -- A tip names its episode but buys none of it, so it is no purchase here,
    -- and it reaches no ranking through one.
    SELECT p.episode_id AS entity_id, count(*) AS purchase_count
    FROM purchases p
    JOIN episodes e ON e.tenant_id = p.tenant_id AND e.id = p.episode_id
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND p.purchased_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND NOT p.is_test
        AND p.kind <> 'tip'
    GROUP BY p.episode_id
), published_comments AS (
    SELECT c.episode_id AS entity_id, count(*) AS comment_count
    FROM episode_comments c
    WHERE c.tenant_id = sqlc.arg('tenant_id')
        AND c.status = 'published'
        AND c.published_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND c.published_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY c.episode_id
), episode_entities AS (
    SELECT entity_id FROM episode_events
    UNION
    SELECT entity_id FROM purchases_by_episode
    UNION
    SELECT entity_id FROM published_comments
), episode_stats AS (
    SELECT
        ep.entity_id,
        COALESCE(ee.view_count, 0) AS view_count,
        COALESCE(ee.unique_viewer_count, 0) AS unique_viewer_count,
        COALESCE(ee.member_view_count, 0) AS member_view_count,
        COALESCE(pe.purchase_count, 0) AS purchase_count,
        COALESCE(ee.complete_count, 0) AS complete_count,
        COALESCE(ee.rating_count, 0) AS rating_count,
        COALESCE(ee.rating_sum, 0) AS rating_sum,
        COALESCE(pc.comment_count, 0) AS comment_count
    FROM episode_entities ep
    LEFT JOIN episode_events ee ON ee.entity_id = ep.entity_id
    LEFT JOIN purchases_by_episode pe ON pe.entity_id = ep.entity_id
    LEFT JOIN published_comments pc ON pc.entity_id = ep.entity_id
), series_direct_stats AS (
    SELECT
        ce.series_id AS entity_id,
        count(*) FILTER (WHERE ce.event_type = 'series_view') AS view_count,
        count(*) FILTER (WHERE ce.event_type = 'rating') AS rating_count,
        COALESCE(sum(ce.rating_score) FILTER (WHERE ce.event_type = 'rating'), 0) AS rating_sum,
        count(*) FILTER (WHERE ce.event_type = 'favorite') AS favorite_count
    FROM content_events ce
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND (
            ce.event_type IN ('series_view', 'favorite')
            OR (ce.event_type = 'rating' AND ce.episode_id IS NULL)
        )
    GROUP BY ce.series_id
), series_episode_rollup AS (
    SELECT
        e.series_id AS entity_id,
        sum(es.view_count) AS view_count,
        sum(es.member_view_count) AS member_view_count,
        sum(es.purchase_count) AS purchase_count,
        sum(es.complete_count) AS complete_count,
        sum(es.rating_count) AS rating_count,
        sum(es.rating_sum) AS rating_sum,
        sum(es.comment_count) AS comment_count
    FROM episode_stats es
    JOIN episodes e ON e.id = es.entity_id AND e.tenant_id = sqlc.arg('tenant_id')
    GROUP BY e.series_id
), series_viewers AS (
    SELECT e.series_id AS entity_id, ce.actor_key
    FROM content_events ce
    JOIN episodes e ON e.tenant_id = ce.tenant_id AND e.id = ce.episode_id
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type = 'episode_view'
    UNION
    SELECT ce.series_id AS entity_id, ce.actor_key
    FROM content_events ce
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type = 'series_view'
), series_viewer_counts AS (
    SELECT entity_id, count(*) AS unique_viewer_count
    FROM series_viewers
    GROUP BY entity_id
), series_entities AS (
    SELECT entity_id FROM series_direct_stats
    UNION
    SELECT entity_id FROM series_episode_rollup
    UNION
    SELECT entity_id FROM series_viewer_counts
), rebuilt_stats AS (
    SELECT
        'episode'::text AS entity_type,
        entity_id,
        view_count,
        unique_viewer_count,
        member_view_count,
        purchase_count,
        complete_count,
        rating_count,
        rating_sum,
        0::bigint AS favorite_count,
        comment_count
    FROM episode_stats
    UNION ALL
    SELECT
        'series'::text AS entity_type,
        se.entity_id,
        COALESCE(sd.view_count, 0) + COALESCE(sr.view_count, 0) AS view_count,
        COALESCE(sv.unique_viewer_count, 0) AS unique_viewer_count,
        COALESCE(sr.member_view_count, 0) AS member_view_count,
        COALESCE(sr.purchase_count, 0) AS purchase_count,
        COALESCE(sr.complete_count, 0) AS complete_count,
        COALESCE(sd.rating_count, 0) + COALESCE(sr.rating_count, 0) AS rating_count,
        COALESCE(sd.rating_sum, 0) + COALESCE(sr.rating_sum, 0) AS rating_sum,
        COALESCE(sd.favorite_count, 0) AS favorite_count,
        COALESCE(sr.comment_count, 0) AS comment_count
    FROM series_entities se
    LEFT JOIN series_direct_stats sd ON sd.entity_id = se.entity_id
    LEFT JOIN series_episode_rollup sr ON sr.entity_id = se.entity_id
    LEFT JOIN series_viewer_counts sv ON sv.entity_id = se.entity_id
), kept_stats AS (
    SELECT *
    FROM rebuilt_stats
    WHERE view_count > 0
        OR unique_viewer_count > 0
        OR member_view_count > 0
        OR purchase_count > 0
        OR complete_count > 0
        OR rating_count > 0
        OR rating_sum > 0
        OR favorite_count > 0
        OR comment_count > 0
)

INSERT INTO content_daily_stats (
    id, tenant_id, stat_date, entity_type, entity_id,
    view_count, unique_viewer_count, member_view_count, purchase_count, complete_count,
    rating_count, rating_sum, favorite_count, comment_count
)
SELECT
    uuidv7(), sqlc.arg('tenant_id'), sqlc.arg('stat_date')::date, entity_type, entity_id,
    view_count, unique_viewer_count, member_view_count, purchase_count, complete_count,
    rating_count, rating_sum, favorite_count, comment_count
FROM kept_stats;

-- name: ReadRebuiltContentDailyStats :many
WITH episode_events AS (
    SELECT
        ce.episode_id AS entity_id,
        count(*) FILTER (WHERE ce.event_type = 'episode_view') AS view_count,
        count(DISTINCT ce.actor_key) FILTER (WHERE ce.event_type = 'episode_view') AS unique_viewer_count,
        count(*) FILTER (WHERE ce.event_type = 'episode_view' AND ce.user_id IS NOT NULL) AS member_view_count,
        count(*) FILTER (WHERE ce.event_type = 'episode_complete') AS complete_count,
        count(*) FILTER (WHERE ce.event_type = 'rating') AS rating_count,
        COALESCE(sum(ce.rating_score) FILTER (WHERE ce.event_type = 'rating'), 0) AS rating_sum
    FROM content_events ce
    JOIN episodes e ON e.tenant_id = ce.tenant_id AND e.id = ce.episode_id
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type IN ('episode_view', 'episode_complete', 'rating')
        AND ce.episode_id IS NOT NULL
    GROUP BY ce.episode_id
), purchases_by_episode AS (
    -- A tip names its episode but buys none of it, so it is no purchase here,
    -- and it reaches no ranking through one.
    SELECT p.episode_id AS entity_id, count(*) AS purchase_count
    FROM purchases p
    JOIN episodes e ON e.tenant_id = p.tenant_id AND e.id = p.episode_id
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND p.purchased_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND NOT p.is_test
        AND p.kind <> 'tip'
    GROUP BY p.episode_id
), published_comments AS (
    SELECT c.episode_id AS entity_id, count(*) AS comment_count
    FROM episode_comments c
    WHERE c.tenant_id = sqlc.arg('tenant_id')
        AND c.status = 'published'
        AND c.published_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND c.published_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY c.episode_id
), episode_entities AS (
    SELECT entity_id FROM episode_events
    UNION
    SELECT entity_id FROM purchases_by_episode
    UNION
    SELECT entity_id FROM published_comments
), episode_stats AS (
    SELECT
        ep.entity_id,
        COALESCE(ee.view_count, 0) AS view_count,
        COALESCE(ee.unique_viewer_count, 0) AS unique_viewer_count,
        COALESCE(ee.member_view_count, 0) AS member_view_count,
        COALESCE(pe.purchase_count, 0) AS purchase_count,
        COALESCE(ee.complete_count, 0) AS complete_count,
        COALESCE(ee.rating_count, 0) AS rating_count,
        COALESCE(ee.rating_sum, 0) AS rating_sum,
        COALESCE(pc.comment_count, 0) AS comment_count
    FROM episode_entities ep
    LEFT JOIN episode_events ee ON ee.entity_id = ep.entity_id
    LEFT JOIN purchases_by_episode pe ON pe.entity_id = ep.entity_id
    LEFT JOIN published_comments pc ON pc.entity_id = ep.entity_id
), series_direct_stats AS (
    SELECT
        ce.series_id AS entity_id,
        count(*) FILTER (WHERE ce.event_type = 'series_view') AS view_count,
        count(*) FILTER (WHERE ce.event_type = 'rating') AS rating_count,
        COALESCE(sum(ce.rating_score) FILTER (WHERE ce.event_type = 'rating'), 0) AS rating_sum,
        count(*) FILTER (WHERE ce.event_type = 'favorite') AS favorite_count
    FROM content_events ce
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND (
            ce.event_type IN ('series_view', 'favorite')
            OR (ce.event_type = 'rating' AND ce.episode_id IS NULL)
        )
    GROUP BY ce.series_id
), series_episode_rollup AS (
    SELECT
        e.series_id AS entity_id,
        sum(es.view_count) AS view_count,
        sum(es.member_view_count) AS member_view_count,
        sum(es.purchase_count) AS purchase_count,
        sum(es.complete_count) AS complete_count,
        sum(es.rating_count) AS rating_count,
        sum(es.rating_sum) AS rating_sum,
        sum(es.comment_count) AS comment_count
    FROM episode_stats es
    JOIN episodes e ON e.id = es.entity_id AND e.tenant_id = sqlc.arg('tenant_id')
    GROUP BY e.series_id
), series_viewers AS (
    SELECT e.series_id AS entity_id, ce.actor_key
    FROM content_events ce
    JOIN episodes e ON e.tenant_id = ce.tenant_id AND e.id = ce.episode_id
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type = 'episode_view'
    UNION
    SELECT ce.series_id AS entity_id, ce.actor_key
    FROM content_events ce
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type = 'series_view'
), series_viewer_counts AS (
    SELECT entity_id, count(*) AS unique_viewer_count
    FROM series_viewers
    GROUP BY entity_id
), series_entities AS (
    SELECT entity_id FROM series_direct_stats
    UNION
    SELECT entity_id FROM series_episode_rollup
    UNION
    SELECT entity_id FROM series_viewer_counts
), rebuilt_stats AS (
    SELECT
        'episode'::text AS entity_type,
        entity_id,
        view_count,
        unique_viewer_count,
        member_view_count,
        purchase_count,
        complete_count,
        rating_count,
        rating_sum,
        0::bigint AS favorite_count,
        comment_count
    FROM episode_stats
    UNION ALL
    SELECT
        'series'::text AS entity_type,
        se.entity_id,
        COALESCE(sd.view_count, 0) + COALESCE(sr.view_count, 0) AS view_count,
        COALESCE(sv.unique_viewer_count, 0) AS unique_viewer_count,
        COALESCE(sr.member_view_count, 0) AS member_view_count,
        COALESCE(sr.purchase_count, 0) AS purchase_count,
        COALESCE(sr.complete_count, 0) AS complete_count,
        COALESCE(sd.rating_count, 0) + COALESCE(sr.rating_count, 0) AS rating_count,
        COALESCE(sd.rating_sum, 0) + COALESCE(sr.rating_sum, 0) AS rating_sum,
        COALESCE(sd.favorite_count, 0) AS favorite_count,
        COALESCE(sr.comment_count, 0) AS comment_count
    FROM series_entities se
    LEFT JOIN series_direct_stats sd ON sd.entity_id = se.entity_id
    LEFT JOIN series_episode_rollup sr ON sr.entity_id = se.entity_id
    LEFT JOIN series_viewer_counts sv ON sv.entity_id = se.entity_id
), kept_stats AS (
    SELECT *
    FROM rebuilt_stats
    WHERE view_count > 0
        OR unique_viewer_count > 0
        OR member_view_count > 0
        OR purchase_count > 0
        OR complete_count > 0
        OR rating_count > 0
        OR rating_sum > 0
        OR favorite_count > 0
        OR comment_count > 0
)

SELECT to_jsonb(kept_stats) FROM kept_stats;

-- name: InsertCopiedContentDailyStats :execrows
INSERT INTO content_daily_stats (
    id, tenant_id, stat_date, entity_type, entity_id,
    view_count, unique_viewer_count, member_view_count, purchase_count, complete_count,
    rating_count, rating_sum, favorite_count, comment_count
)
SELECT
    uuidv7(), sqlc.arg('tenant_id'), sqlc.arg('stat_date')::date, r.entity_type, r.entity_id,
    r.view_count, r.unique_viewer_count, r.member_view_count, r.purchase_count, r.complete_count,
    r.rating_count, r.rating_sum, r.favorite_count, r.comment_count
FROM jsonb_to_recordset(sqlc.arg('rows')::jsonb) AS r(
    entity_type text,
    entity_id uuid,
    view_count bigint,
    unique_viewer_count bigint,
    member_view_count bigint,
    purchase_count bigint,
    complete_count bigint,
    rating_count bigint,
    rating_sum bigint,
    favorite_count bigint,
    comment_count bigint
);

-- name: DeleteReaderDailyActivity :exec
DELETE FROM reader_daily_activity
WHERE tenant_id = sqlc.arg('tenant_id')
    AND stat_date = sqlc.arg('stat_date')::date;

-- The members active during the day: one row for each member and series of
-- which they viewed, finished, or bought an episode. The day's content events
-- are purged after the tenant's retention period and these rows are not, so
-- they are what a cohort is followed by after that.
--
-- A purchase is read from its event rather than from purchases, because the
-- event names the series, and a purchase without one is never projected.
-- name: RebuildReaderDailyActivity :execrows
WITH activity AS (
    SELECT DISTINCT ce.user_id, ce.series_id
    FROM content_events ce
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type IN ('episode_view', 'episode_complete', 'purchase')
        AND ce.user_id IS NOT NULL
)

INSERT INTO reader_daily_activity (tenant_id, stat_date, user_id, series_id)
SELECT sqlc.arg('tenant_id'), sqlc.arg('stat_date')::date, user_id, series_id
FROM activity;

-- name: ReadRebuiltReaderDailyActivity :many
WITH activity AS (
    SELECT DISTINCT ce.user_id, ce.series_id
    FROM content_events ce
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.occurred_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.event_type IN ('episode_view', 'episode_complete', 'purchase')
        AND ce.user_id IS NOT NULL
)

SELECT to_jsonb(activity) FROM activity;

-- A member whose account was deleted after the replica's read has no user row
-- left to name, so their rows are dropped here rather than failing the
-- tenant's day on the foreign key.
-- name: InsertCopiedReaderDailyActivity :execrows
INSERT INTO reader_daily_activity (tenant_id, stat_date, user_id, series_id)
SELECT sqlc.arg('tenant_id'), sqlc.arg('stat_date')::date, r.user_id, r.series_id
FROM jsonb_to_recordset(sqlc.arg('rows')::jsonb) AS r(
    user_id uuid,
    series_id uuid
)
WHERE EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = sqlc.arg('tenant_id') AND u.id = r.user_id);

-- name: DeleteEpisodePageReachStats :exec
DELETE FROM episode_page_reach_stats
WHERE tenant_id = sqlc.arg('tenant_id')
    AND stat_date = sqlc.arg('stat_date')::date;

-- How far into each episode the day's readers got. A reader of the day is one
-- whose position was last moved during it: the position is rewritten in place
-- and keeps no history, so the page it holds is the one the reader stopped at,
-- and a reader who has moved again since the day ended is counted on the later
-- day instead.
--
-- A reader reached every page up to their position, so a page's reader_count
-- is the readers stopped at it or after it. The stops are counted first and
-- summed from the furthest page down, rather than every reader being spread
-- over every page they passed.
--
-- A text body may have ten thousand blocks, and a row for each of them every
-- day would be a table of its own that no chart could show. It is filed as 100
-- equal parts instead: a reader stopped at a block is at the part that block
-- ends in, so the last block is the last part however few blocks there are.
-- The parts are of the blocks the body had when the position was saved.
-- name: RebuildEpisodePageReachStats :execrows
WITH stops AS (
    SELECT rp.episode_id, reached.page_index, count(*) AS reader_count
    FROM episode_reading_positions rp
    JOIN episodes e ON e.tenant_id = rp.tenant_id AND e.id = rp.episode_id
    CROSS JOIN LATERAL (
        SELECT CASE
            WHEN e.text_block_count IS NULL THEN rp.page_index
            ELSE ((rp.page_index + 1) * 100 - 1) / rp.page_count
        END AS page_index
    ) reached
    WHERE rp.tenant_id = sqlc.arg('tenant_id')
        AND rp.updated_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND rp.updated_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY rp.episode_id, reached.page_index
), furthest AS (
    SELECT episode_id, max(page_index) AS page_index
    FROM stops
    GROUP BY episode_id
), page_reach AS (
    SELECT
        f.episode_id,
        p.page_index,
        (sum(COALESCE(s.reader_count, 0)) OVER (
            PARTITION BY f.episode_id
            ORDER BY p.page_index DESC
        ))::bigint AS reader_count
    FROM furthest f
    CROSS JOIN LATERAL generate_series(0, f.page_index) AS p(page_index)
    LEFT JOIN stops s ON s.episode_id = f.episode_id AND s.page_index = p.page_index
)

INSERT INTO episode_page_reach_stats (tenant_id, stat_date, episode_id, page_index, reader_count)
SELECT sqlc.arg('tenant_id'), sqlc.arg('stat_date')::date, episode_id, page_index, reader_count
FROM page_reach;

-- name: ReadRebuiltEpisodePageReachStats :many
WITH stops AS (
    SELECT rp.episode_id, reached.page_index, count(*) AS reader_count
    FROM episode_reading_positions rp
    JOIN episodes e ON e.tenant_id = rp.tenant_id AND e.id = rp.episode_id
    CROSS JOIN LATERAL (
        SELECT CASE
            WHEN e.text_block_count IS NULL THEN rp.page_index
            ELSE ((rp.page_index + 1) * 100 - 1) / rp.page_count
        END AS page_index
    ) reached
    WHERE rp.tenant_id = sqlc.arg('tenant_id')
        AND rp.updated_at >= (sqlc.arg('stat_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND rp.updated_at < ((sqlc.arg('stat_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY rp.episode_id, reached.page_index
), furthest AS (
    SELECT episode_id, max(page_index) AS page_index
    FROM stops
    GROUP BY episode_id
), page_reach AS (
    SELECT
        f.episode_id,
        p.page_index,
        (sum(COALESCE(s.reader_count, 0)) OVER (
            PARTITION BY f.episode_id
            ORDER BY p.page_index DESC
        ))::bigint AS reader_count
    FROM furthest f
    CROSS JOIN LATERAL generate_series(0, f.page_index) AS p(page_index)
    LEFT JOIN stops s ON s.episode_id = f.episode_id AND s.page_index = p.page_index
)

SELECT to_jsonb(page_reach) FROM page_reach;

-- name: InsertCopiedEpisodePageReachStats :execrows
INSERT INTO episode_page_reach_stats (tenant_id, stat_date, episode_id, page_index, reader_count)
SELECT sqlc.arg('tenant_id'), sqlc.arg('stat_date')::date, r.episode_id, r.page_index, r.reader_count
FROM jsonb_to_recordset(sqlc.arg('rows')::jsonb) AS r(
    episode_id uuid,
    page_index integer,
    reader_count bigint
);

-- One tenant's all-time reaction points and completed reads, which is the mean
-- a series with few finished reads is rated against.
--
-- It runs in the same transaction as the day it follows, so the totals never
-- describe a day that was rolled back. It re-sums rather than adding the day's
-- difference because the day it replaced is already gone by this point, and a
-- full sum is also what repairs a total that drifted for any other reason.
--
-- The series rows alone: the episode rows hold the same reactions, and the
-- series rows are the rollup of them, so counting both would double every
-- point and every completed read.
-- name: RebuildTenantRatingTotals :exec
INSERT INTO tenant_rating_totals (tenant_id, points, completed_reads, updated_at)
SELECT
    sqlc.arg('tenant_id'),
    COALESCE(sum(cds.rating_sum), 0),
    COALESCE(sum(cds.complete_count), 0),
    now()
FROM content_daily_stats cds
WHERE cds.tenant_id = sqlc.arg('tenant_id')
    AND cds.entity_type = 'series'
ON CONFLICT (tenant_id) DO UPDATE
SET points = EXCLUDED.points,
    completed_reads = EXCLUDED.completed_reads,
    updated_at = EXCLUDED.updated_at;
