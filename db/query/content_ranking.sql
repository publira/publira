-- The ranking snapshots: building one window's leaderboard from
-- content_daily_stats and purging the periods past their retention, both for
-- server/internal/contentranking, and the reads of a snapshot and of the
-- series it ranks.
--
-- Expected plans of the reads (an empty table may still seq-scan; SET
-- enable_seqscan = off in the integration test confirms the index is
-- eligible):
--   GetLatestContentRankingSnapshot
--     -> idx_content_ranking_snapshots_unique or
--        idx_content_ranking_snapshots_tenant_leaderboard_computed for the
--        scan, then a sort by period (see the note there)
--   GetContentRankingSnapshotByID
--     -> content_ranking_snapshots_pkey
--   ListLatestContentRankingSnapshots
--     -> idx_content_ranking_snapshots_tenant_leaderboard_computed for the scan,
--        then a sort by period (see the note there)
--   ListRankedSeriesIDsAsc / ListRankedSeriesIDsDesc
--     -> no index; expands one snapshot's items (see the note there)
--
-- A leaderboard is narrowed by three optional conditions, each of which NULL
-- lifts. genre_id admits only a published series of that genre. surface admits
-- only a series that surface may show at the time of the run. age_rating
-- admits only a series carrying that rating at the time of the run, a series
-- with no listing counting as all-ages; a genre is only ever ranked all-ages.
-- The count and the build both apply them, so a period whose signals all
-- belong to series of the other surface is an empty leaderboard rather than a
-- failed read, and TestQueriesThatShareARuleSpellItAlike holds the two to one
-- spelling.

-- The daily rows that can contribute a positive score. The condition mirrors
-- the score formula: every weight is positive, so a row carrying any of these
-- signals reaches the ranking, and a row without them cannot.
-- name: CountRankableContentDailyStats :one
SELECT count(*)
FROM content_daily_stats cds
WHERE cds.tenant_id = sqlc.arg('tenant_id')
    AND cds.stat_date >= sqlc.arg('period_start')::date
    AND cds.stat_date <= sqlc.arg('period_end')::date
    AND cds.entity_type = sqlc.arg('entity_type')
    AND (
        sqlc.narg('genre_id')::uuid IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
            WHERE sg.tenant_id = sqlc.arg('tenant_id')
                AND sg.genre_id = sqlc.narg('genre_id')
                AND sg.series_id = cds.entity_id
                AND EXISTS (
                    SELECT 1
                    FROM published_series_surfaces pss
                    WHERE pss.tenant_id = sg.tenant_id
                        AND pss.series_id = sg.series_id
                )
        )
    )
    AND (
        sqlc.narg('surface')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_surfaces ss
            WHERE ss.tenant_id = sqlc.arg('tenant_id')
                AND ss.series_id = cds.entity_id
                AND ss.surface = sqlc.narg('surface')
        )
    )
    AND (
        sqlc.narg('age_rating')::text IS NULL
        OR COALESCE((
            SELECT sl.age_rating
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = cds.entity_id
        ), 'all') = sqlc.narg('age_rating')
    )
    AND (
        cds.view_count > 0
        OR cds.unique_viewer_count > 0
        OR cds.purchase_count > 0
        OR cds.favorite_count > 0
        OR cds.comment_count > 0
        OR cds.rating_sum > 0
    );

-- Scores one window, files the leaderboard under the snapshot's unique key,
-- and answers how many items it holds.
--
-- The score is a weighted sum over the window's daily rows, each faded by how
-- far it sits from the last day of the window. Ratings only ever add, because
-- the scale has no bad end: one point is a reader who reacted a little, not
-- one who disliked the episode. Because the fade is measured against the
-- window rather than against now, re-running a past day produces exactly the
-- snapshot the first run produced, except that a genre, a surface, and a
-- rating each admit the series that belong to them at the time of the run.
--
-- The order is fully determined — score, then purchases, then viewers, then
-- entity id — so two runs over unchanged stats agree on every position, not
-- just on the set of entities.
-- name: RebuildContentRankingSnapshot :one
WITH bounds AS (
    SELECT sqlc.arg('period_start')::date AS window_start, sqlc.arg('period_end')::date AS window_end
), windowed AS (
    SELECT
        cds.entity_id,
        sum(cds.view_count)::bigint AS view_count,
        sum(cds.unique_viewer_count)::bigint AS viewer_days,
        sum(cds.purchase_count)::bigint AS purchase_count,
        sum(cds.rating_count)::bigint AS rating_count,
        sum(cds.rating_sum)::bigint AS rating_sum,
        sum(cds.favorite_count)::bigint AS favorite_count,
        sum(cds.comment_count)::bigint AS comment_count,
        max(cds.stat_date) AS last_active_date,
        sum(
            (
                sqlc.arg('view_weight')::float8::numeric * cds.view_count
                + sqlc.arg('unique_viewer_weight')::float8::numeric * cds.unique_viewer_count
                + sqlc.arg('purchase_weight')::float8::numeric * cds.purchase_count
                + sqlc.arg('favorite_weight')::float8::numeric * cds.favorite_count
                + sqlc.arg('comment_weight')::float8::numeric * cds.comment_count
                + sqlc.arg('rating_weight')::float8::numeric * cds.rating_sum
            ) * power(0.5, (b.window_end - cds.stat_date)::numeric / sqlc.arg('recency_half_life_days')::int::numeric)
        ) AS score
    FROM content_daily_stats cds
    CROSS JOIN bounds b
    WHERE cds.tenant_id = sqlc.arg('tenant_id')
        AND cds.entity_type = sqlc.arg('entity_type')
        AND cds.stat_date >= b.window_start
        AND cds.stat_date <= b.window_end
        AND (
            sqlc.narg('genre_id')::uuid IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_genres sg
                WHERE sg.tenant_id = sqlc.arg('tenant_id')
                    AND sg.genre_id = sqlc.narg('genre_id')
                    AND sg.series_id = cds.entity_id
                    AND EXISTS (
                        SELECT 1
                        FROM published_series_surfaces pss
                        WHERE pss.tenant_id = sg.tenant_id
                            AND pss.series_id = sg.series_id
                    )
            )
        )
        AND (
            sqlc.narg('surface')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_surfaces ss
                WHERE ss.tenant_id = sqlc.arg('tenant_id')
                    AND ss.series_id = cds.entity_id
                    AND ss.surface = sqlc.narg('surface')
            )
        )
        AND (
            sqlc.narg('age_rating')::text IS NULL
            OR COALESCE((
                SELECT sl.age_rating
                FROM series_listings sl
                WHERE sl.tenant_id = sqlc.arg('tenant_id')
                    AND sl.series_id = cds.entity_id
            ), 'all') = sqlc.narg('age_rating')
        )
    GROUP BY cds.entity_id
), ranked AS (
    SELECT
        windowed.*,
        row_number() OVER (
            ORDER BY score DESC, purchase_count DESC, viewer_days DESC, entity_id
        ) AS position
    FROM windowed
    WHERE score > 0
)
INSERT INTO content_ranking_snapshots (
    id, tenant_id, ranking_key, period_start, period_end, entity_type, genre_id,
    surface, age_rating, items, algorithm_version, computed_at
)
SELECT
    uuidv7(), sqlc.arg('tenant_id'), sqlc.arg('ranking_key'), b.window_start, b.window_end,
    sqlc.arg('entity_type'), sqlc.narg('genre_id'), sqlc.narg('surface'), sqlc.narg('age_rating'),
    COALESCE((
        SELECT jsonb_agg(
            jsonb_build_object(
                'rank', r.position,
                'entity_id', r.entity_id,
                'score', trim_scale(round(r.score, 4)),
                'view_count', r.view_count,
                'viewer_days', r.viewer_days,
                'purchase_count', r.purchase_count,
                'rating_count', r.rating_count,
                'rating_sum', r.rating_sum,
                'favorite_count', r.favorite_count,
                'comment_count', r.comment_count,
                'last_active_date', to_char(r.last_active_date, 'YYYY-MM-DD')
            )
            ORDER BY r.position
        )
        FROM ranked r
        WHERE r.position <= sqlc.arg('item_limit')::int
    ), '[]'::jsonb),
    sqlc.arg('algorithm_version')::int,
    now()
FROM bounds b
ON CONFLICT (tenant_id, ranking_key, period_start, period_end, entity_type, algorithm_version, genre_id, surface, age_rating)
DO UPDATE SET items = EXCLUDED.items, computed_at = EXCLUDED.computed_at
RETURNING jsonb_array_length(items);

-- The tenant's snapshots past their retention period that are not the newest
-- period their group has. ranking_keys and cutoffs are paired by position, so
-- a key absent from them joins to nothing and keeps every one of its
-- snapshots. The dry run counts them here and
-- DeleteExpiredContentRankingSnapshots deletes them, under the same
-- conditions, so the two cannot disagree about what expired.
--
-- latest names the newest period the tenant still holds per ranking key,
-- entity type, genre, surface, and age rating; the grouping keys are the
-- leading columns of
-- idx_content_ranking_snapshots_tenant_leaderboard_computed, so it can be
-- answered from that index. It is re-derived on every chunk rather than read
-- once for the run, which keeps the guarantee exact even while
-- aggregate-rankings is writing a newer period underneath the purge.
--
-- The tenant filter narrows the scan through the tenant-leading indexes, and
-- retention itself keeps a tenant to roughly a thousand rows, so nothing here
-- needs an index of its own. A purge that stops fitting its interval, judged
-- from the elapsed time in its completion log, is the trigger to add one.
-- name: CountExpiredContentRankingSnapshots :one
WITH retention AS (
    SELECT unnest(sqlc.arg('ranking_keys')::text[]) AS ranking_key,
        unnest(sqlc.arg('cutoffs')::date[]) AS cutoff
), latest AS (
    SELECT held.genre_id, held.surface, held.age_rating, held.ranking_key, held.entity_type,
        max(held.period_end) AS period_end
    FROM content_ranking_snapshots held
    WHERE held.tenant_id = sqlc.arg('tenant_id')
    GROUP BY held.genre_id, held.surface, held.age_rating, held.ranking_key, held.entity_type
)
SELECT count(*)
FROM content_ranking_snapshots s
JOIN retention r ON r.ranking_key = s.ranking_key
JOIN latest l
    ON l.genre_id IS NOT DISTINCT FROM s.genre_id
    AND l.surface IS NOT DISTINCT FROM s.surface
    AND l.age_rating IS NOT DISTINCT FROM s.age_rating
    AND l.ranking_key = s.ranking_key
    AND l.entity_type = s.entity_type
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.period_end < r.cutoff
    AND s.period_end < l.period_end;

-- Removes at most chunk_size expired snapshots, oldest period first. SKIP
-- LOCKED keeps the purge from serializing on a row an overlapping run or an
-- aggregate-rankings upsert already holds: whatever one run skips, the next
-- one picks up. Only s is locked: retention and latest are derived, and there
-- are no rows of theirs to lock.
-- name: DeleteExpiredContentRankingSnapshots :execrows
WITH retention AS (
    SELECT unnest(sqlc.arg('ranking_keys')::text[]) AS ranking_key,
        unnest(sqlc.arg('cutoffs')::date[]) AS cutoff
), latest AS (
    SELECT held.genre_id, held.surface, held.age_rating, held.ranking_key, held.entity_type,
        max(held.period_end) AS period_end
    FROM content_ranking_snapshots held
    WHERE held.tenant_id = sqlc.arg('tenant_id')
    GROUP BY held.genre_id, held.surface, held.age_rating, held.ranking_key, held.entity_type
), expired AS (
    SELECT s.id
    FROM content_ranking_snapshots s
    JOIN retention r ON r.ranking_key = s.ranking_key
    JOIN latest l
        ON l.genre_id IS NOT DISTINCT FROM s.genre_id
        AND l.surface IS NOT DISTINCT FROM s.surface
        AND l.age_rating IS NOT DISTINCT FROM s.age_rating
        AND l.ranking_key = s.ranking_key
        AND l.entity_type = s.entity_type
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.period_end < r.cutoff
        AND s.period_end < l.period_end
    ORDER BY s.period_end
    LIMIT sqlc.arg('chunk_size')::bigint
    FOR UPDATE OF s SKIP LOCKED
)
DELETE FROM content_ranking_snapshots crs
USING expired
WHERE crs.id = expired.id;

-- The newest snapshot of one surface for one ranking key and entity type,
-- ranking every age rating together, whichever algorithm version produced it.
-- This is the order the recommendation list is built on, which lists the whole
-- catalogue rather than the leaderboard of one rating. A reader on a request
-- path cannot know which day the last batch run covered, so it asks for the
-- newest period instead of naming period bounds.
--
-- The order is by period, as in ListLatestContentRankingSnapshots: a backfill
-- recomputing an older period is written after the current one, and must not
-- become the latest ranking. computed_at then decides between computations of
-- the newest period, so a bumped algorithm_version, which files its snapshots
-- beside the old ones rather than replacing them, wins there because it was
-- computed later; id breaks a tie between two written in the same instant.
--
-- No index serves the order. Both idx_content_ranking_snapshots_unique and
-- idx_content_ranking_snapshots_tenant_leaderboard_computed hold every column
-- of the predicate, so either narrows the scan to this one leaderboard, and
-- what is left is the periods purge-content-rankings has not yet dropped — a
-- sort over days, not over rows. The unique index leads with ranking_key and
-- the period, so the planner can walk it backwards and stop at the newest
-- period.
-- name: GetLatestContentRankingSnapshot :one
SELECT *
FROM content_ranking_snapshots
WHERE tenant_id = sqlc.arg('tenant_id')
    AND genre_id IS NULL
    AND surface = sqlc.arg('surface')::text
    AND age_rating IS NULL
    AND ranking_key = sqlc.arg('ranking_key')
    AND entity_type = sqlc.arg('entity_type')
ORDER BY period_start DESC, period_end DESC, computed_at DESC, id DESC
LIMIT 1;

-- The newest computation of each period for one genre, surface, age rating,
-- and ranking key, newest period first. A ranking screen takes two of them:
-- the period to show, and the one before it, which is where a position's
-- previous rank comes from. A NULL genre_id is the tenant-wide ranking, so a
-- genre's chart and its movement markers never borrow a period from the
-- tenant-wide one or the other way round.
--
-- DISTINCT ON is what makes those two different periods. algorithm_version is
-- part of the snapshot's unique key, so a bumped version files its
-- recomputation of a period beside the old one rather than replacing it, and a
-- plain "newest two rows" would hand the screen one period twice and report
-- movement between two computations of the same window.
--
-- The order is by period rather than by computed_at for the same reason the
-- screen is about windows at all: a backfill recomputing an older period is
-- written after the current one, and must not become the latest ranking.
-- computed_at then decides which computation of a period survives DISTINCT ON,
-- and id breaks a tie between two written in the same instant.
--
-- before_period_start asks for the periods strictly older than one already in
-- hand. That is how a page pinned to a snapshot finds the period its movement
-- markers compare against, without assuming the run before it was yesterday's.
-- NULL asks for the newest periods.
--
-- No index serves the order.
-- idx_content_ranking_snapshots_tenant_leaderboard_computed narrows the scan to
-- one tenant's genre, surface, age rating, and ranking key, and what is left is
-- the periods purge-content-rankings has not yet dropped — a sort over days, not
-- over rows. The genre predicate is spelled as two branches rather than IS NOT
-- DISTINCT FROM, which no btree index serves; the planner drops the branch the
-- bound value rules out.
-- name: ListLatestContentRankingSnapshots :many
SELECT DISTINCT ON (period_start, period_end) *
FROM content_ranking_snapshots
WHERE tenant_id = sqlc.arg('tenant_id')
    AND (
        (sqlc.narg('genre_id')::uuid IS NULL AND genre_id IS NULL)
        OR genre_id = sqlc.narg('genre_id')::uuid
    )
    AND surface = sqlc.arg('surface')::text
    AND age_rating = sqlc.arg('age_rating')::text
    AND ranking_key = sqlc.arg('ranking_key')
    AND entity_type = sqlc.arg('entity_type')
    AND (
        sqlc.narg('before_period_start')::date IS NULL
        OR period_start < sqlc.narg('before_period_start')::date
    )
ORDER BY period_start DESC, period_end DESC, computed_at DESC, id DESC
LIMIT sqlc.arg('limit');

-- One snapshot named by a pagination token, refused unless it belongs to the
-- ranking the request asked for.
--
-- Every page after the first is pinned to the snapshot the first page came
-- from, so a numbered chart cannot take its positions from two different runs
-- when the batch lands mid-pagination. This is the read that pins it.
--
-- ranking_key, entity_type, the genre, the surface, and the age rating are checked here rather than after
-- the row comes back: an id is the only part of a token a client could put
-- there on purpose, and a snapshot of another ranking has to be no answer
-- rather than a chart served under the wrong heading. A snapshot the retention
-- purge has already dropped is the same no answer, and the caller rejects the
-- token instead of silently continuing in a newer ranking.
-- name: GetContentRankingSnapshotByID :one
SELECT *
FROM content_ranking_snapshots
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND genre_id IS NOT DISTINCT FROM sqlc.narg('genre_id')::uuid
    AND surface = sqlc.arg('surface')::text
    AND age_rating = sqlc.arg('age_rating')::text
    AND ranking_key = sqlc.arg('ranking_key')
    AND entity_type = sqlc.arg('entity_type');

-- The keyset scan behind the ranking screen: one snapshot's items, in the
-- positions it recorded, restricted to the series that are still published on
-- the surface, still carry the age rating the snapshot was cut for, and, for a
-- genre's snapshot, still belong to that genre.
--
-- Unlike ListRecommendedSeriesIDsAsc this scan starts from the snapshot rather
-- than from the catalogue, so an unpublished series does not move the ones
-- behind it: it drops out and leaves its position empty. The ranks are the
-- snapshot's own and are never renumbered here. The snapshot was cut for the
-- surface, the rating, and the genre, so only a series whose availability,
-- rating, or genres changed since the batch ran leaves such a gap. A series
-- without a listing is all-ages, as it is everywhere else. A NULL genre_id is
-- the tenant-wide ranking, which asks for no genre.
--
-- Duplicate entity ids are folded with min() exactly as the recommendation
-- scan folds them, which is also what makes entity_id unique in the result.
-- An item carrying no rank has no position to show and is left out; the
-- recommendation list keeps such an item because it sorts the whole catalogue
-- and can put it with the unranked, and this list cannot.
--
-- (rank, entity_id) is the sort key. A rank is unique within a snapshot the
-- batch wrote, and entity_id keeps the key unique even in one that repeats a
-- position, so the keyset scan can neither skip nor repeat a series.
--
-- No index serves this: the sort key comes from the snapshot's JSONB. The scan
-- is bounded by one snapshot's items (50 by default), each joined to one series
-- row by primary key, and for a genre to one series_genres row by
-- series_genres_pkey.
-- name: ListRankedSeriesIDsAsc :many
WITH ranked AS (
    SELECT (item->>'entity_id')::uuid AS entity_id,
        min((item->>'rank')::int)::int AS rank
    FROM jsonb_array_elements(sqlc.arg('ranking_items')::jsonb) AS item
    WHERE item->>'rank' IS NOT NULL
    GROUP BY (item->>'entity_id')::uuid
)
SELECT r.entity_id AS id, r.rank
FROM ranked r
    JOIN series s ON s.tenant_id = sqlc.arg('tenant_id') AND s.id = r.entity_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE COALESCE(sl.age_rating, 'all') = sqlc.arg('age_rating')::text
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
    AND (
        sqlc.narg('genre_id')::uuid IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
            WHERE sg.series_id = s.id
                AND sg.genre_id = sqlc.narg('genre_id')::uuid
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.rank, r.entity_id) >= (
                sqlc.narg('cursor_rank')::int,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.rank, r.entity_id) > (
                sqlc.narg('cursor_rank')::int,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.rank ASC, r.entity_id ASC
LIMIT sqlc.arg('limit');

-- ListRankedSeriesIDsAsc walked the other way, to build a previous page. The
-- order it describes is the same one.
-- name: ListRankedSeriesIDsDesc :many
WITH ranked AS (
    SELECT (item->>'entity_id')::uuid AS entity_id,
        min((item->>'rank')::int)::int AS rank
    FROM jsonb_array_elements(sqlc.arg('ranking_items')::jsonb) AS item
    WHERE item->>'rank' IS NOT NULL
    GROUP BY (item->>'entity_id')::uuid
)
SELECT r.entity_id AS id, r.rank
FROM ranked r
    JOIN series s ON s.tenant_id = sqlc.arg('tenant_id') AND s.id = r.entity_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE COALESCE(sl.age_rating, 'all') = sqlc.arg('age_rating')::text
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
    AND (
        sqlc.narg('genre_id')::uuid IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
            WHERE sg.series_id = s.id
                AND sg.genre_id = sqlc.narg('genre_id')::uuid
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.rank, r.entity_id) <= (
                sqlc.narg('cursor_rank')::int,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.rank, r.entity_id) < (
                sqlc.narg('cursor_rank')::int,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.rank DESC, r.entity_id DESC
LIMIT sqlc.arg('limit');
