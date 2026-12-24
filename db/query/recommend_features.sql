-- The recommendation feature build (server/internal/recommendfeatures): one
-- tenant's item_recommend_features and user_recommend_features, each summed
-- over the window_days ending on reference_date, one of the tenant's own
-- calendar days.
--
-- RebuildUserRecommendFeatures reads and writes the readers' snapshot in one
-- statement, on the primary. ReadRebuiltUserRecommendFeatures reads the same
-- rows on a replica, one JSON object per reader, and
-- InsertCopiedUserRecommendFeatures writes a batch of those on the primary.
-- The first two therefore carry the same WITH clause, which
-- TestQueriesThatShareARuleSpellItAlike holds them to.

-- The two inputs counted apart, because they gate different output tables:
-- daily stats feed the item snapshot, and the events carrying a user_id feed
-- the readers'.
-- name: CountRecommendFeatureSources :one
SELECT
    (SELECT count(*)
     FROM content_daily_stats cds
     WHERE cds.tenant_id = sqlc.arg('tenant_id')
       AND cds.stat_date >= (sqlc.arg('reference_date')::date - (sqlc.arg('window_days')::int - 1))
       AND cds.stat_date <= sqlc.arg('reference_date')::date) AS daily_stats,
    (SELECT count(*)
     FROM content_events ce
     WHERE ce.tenant_id = sqlc.arg('tenant_id')
       AND ce.user_id IS NOT NULL
       AND ce.occurred_at >= (((sqlc.arg('reference_date')::date - (sqlc.arg('window_days')::int - 1)))::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
       AND ce.occurred_at < ((sqlc.arg('reference_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)) AS identified_events;

-- name: DeleteItemRecommendFeatures :exec
DELETE FROM item_recommend_features
WHERE tenant_id = sqlc.arg('tenant_id');

-- Rolls content_daily_stats up over the trailing window. viewer_days sums a
-- per-day distinct count, so a reader who came back on five days counts five
-- times; a window-wide distinct count would have to re-read the raw events,
-- and online v1 does not score on it.
-- name: RebuildItemRecommendFeatures :execrows
WITH bounds AS (
    SELECT (sqlc.arg('reference_date')::date - (sqlc.arg('window_days')::int - 1)) AS window_start, sqlc.arg('reference_date')::date AS window_end
)
INSERT INTO item_recommend_features (
    tenant_id, entity_type, entity_id, features, feature_version, computed_at
)
SELECT
    sqlc.arg('tenant_id'),
    cds.entity_type,
    cds.entity_id,
    jsonb_build_object(
        'window_days', sqlc.arg('window_days')::int,
        'window_start', to_char(b.window_start, 'YYYY-MM-DD'),
        'window_end', to_char(b.window_end, 'YYYY-MM-DD'),
        'view_count', sum(cds.view_count)::bigint,
        'viewer_days', sum(cds.unique_viewer_count)::bigint,
        'purchase_count', sum(cds.purchase_count)::bigint,
        'rating_count', sum(cds.rating_count)::bigint,
        'rating_sum', sum(cds.rating_sum)::bigint,
        'favorite_count', sum(cds.favorite_count)::bigint,
        'comment_count', sum(cds.comment_count)::bigint,
        'active_days', count(*)::bigint,
        'last_active_date', to_char(max(cds.stat_date), 'YYYY-MM-DD')
    ),
    sqlc.arg('feature_version')::int,
    now()
FROM content_daily_stats cds
CROSS JOIN bounds b
WHERE cds.tenant_id = sqlc.arg('tenant_id')
    AND cds.stat_date >= b.window_start
    AND cds.stat_date <= b.window_end
GROUP BY cds.entity_type, cds.entity_id, b.window_start, b.window_end;

-- name: DeleteUserRecommendFeatures :exec
DELETE FROM user_recommend_features
WHERE tenant_id = sqlc.arg('tenant_id');

-- Summarises the trailing window per signed-in reader. Anonymous actors are
-- excluded on purpose: user_recommend_features is keyed by users(tenant_id,
-- id), so a publira_aid actor has nowhere to be stored and stays a fallback
-- case for online inference.
--
-- The window is bounded by instants rather than by stat_date, so it takes the
-- tenant's time zone: its first and last days have to start and end where the
-- daily aggregate's do. top_series_limit bounds each reader's top_series.
-- name: RebuildUserRecommendFeatures :execrows
WITH bounds AS (
    SELECT (sqlc.arg('reference_date')::date - (sqlc.arg('window_days')::int - 1)) AS window_start, sqlc.arg('reference_date')::date AS window_end
), windowed_events AS (
    SELECT ce.user_id, ce.series_id, ce.event_type, ce.rating_score, ce.occurred_at
    FROM content_events ce
    CROSS JOIN bounds b
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.user_id IS NOT NULL
        AND ce.occurred_at >= (b.window_start::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((b.window_end + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
), per_series AS (
    SELECT
        user_id,
        series_id,
        count(*)::bigint AS event_count,
        count(*) FILTER (WHERE event_type IN ('episode_view', 'series_view'))::bigint AS view_count,
        count(*) FILTER (WHERE event_type = 'purchase')::bigint AS purchase_count,
        count(*) FILTER (WHERE event_type = 'rating')::bigint AS rating_count,
        COALESCE(sum(rating_score) FILTER (WHERE event_type = 'rating'), 0)::bigint AS rating_sum,
        count(*) FILTER (WHERE event_type = 'favorite')::bigint AS favorite_count,
        count(*) FILTER (WHERE event_type = 'comment')::bigint AS comment_count,
        max(occurred_at) AS last_event_at
    FROM windowed_events
    GROUP BY user_id, series_id
), ranked_series AS (
    SELECT
        per_series.*,
        row_number() OVER (
            PARTITION BY user_id
            ORDER BY event_count DESC, purchase_count DESC, series_id
        ) AS position
    FROM per_series
), top_series AS (
    SELECT
        user_id,
        jsonb_agg(
            jsonb_build_object(
                'series_id', series_id,
                'event_count', event_count,
                'view_count', view_count,
                'purchase_count', purchase_count,
                'rating_count', rating_count,
                'rating_sum', rating_sum,
                'favorite_count', favorite_count,
                'comment_count', comment_count,
                'last_event_at', to_char(last_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            )
            ORDER BY position
        ) AS series
    FROM ranked_series
    WHERE position <= sqlc.arg('top_series_limit')::int
    GROUP BY user_id
), totals AS (
    SELECT
        user_id,
        sum(event_count)::bigint AS event_count,
        sum(view_count)::bigint AS view_count,
        sum(purchase_count)::bigint AS purchase_count,
        sum(rating_count)::bigint AS rating_count,
        sum(rating_sum)::bigint AS rating_sum,
        sum(favorite_count)::bigint AS favorite_count,
        sum(comment_count)::bigint AS comment_count,
        count(*)::bigint AS series_count,
        max(last_event_at) AS last_event_at
    FROM per_series
    GROUP BY user_id
), rebuilt_users AS (
    SELECT
        t.user_id,
        jsonb_build_object(
            'window_days', sqlc.arg('window_days')::int,
            'window_start', to_char(b.window_start, 'YYYY-MM-DD'),
            'window_end', to_char(b.window_end, 'YYYY-MM-DD'),
            'event_count', t.event_count,
            'view_count', t.view_count,
            'purchase_count', t.purchase_count,
            'rating_count', t.rating_count,
            'rating_sum', t.rating_sum,
            'favorite_count', t.favorite_count,
            'comment_count', t.comment_count,
            'series_count', t.series_count,
            'last_event_at', to_char(t.last_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'top_series', COALESCE(ts.series, '[]'::jsonb)
        ) AS features
    FROM totals t
    LEFT JOIN top_series ts ON ts.user_id = t.user_id
    CROSS JOIN bounds b
)

INSERT INTO user_recommend_features (
    tenant_id, user_id, features, feature_version, computed_at
)
SELECT sqlc.arg('tenant_id'), user_id, features, sqlc.arg('feature_version')::int, now()
FROM rebuilt_users;

-- name: ReadRebuiltUserRecommendFeatures :many
WITH bounds AS (
    SELECT (sqlc.arg('reference_date')::date - (sqlc.arg('window_days')::int - 1)) AS window_start, sqlc.arg('reference_date')::date AS window_end
), windowed_events AS (
    SELECT ce.user_id, ce.series_id, ce.event_type, ce.rating_score, ce.occurred_at
    FROM content_events ce
    CROSS JOIN bounds b
    WHERE ce.tenant_id = sqlc.arg('tenant_id')
        AND ce.user_id IS NOT NULL
        AND ce.occurred_at >= (b.window_start::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND ce.occurred_at < ((b.window_end + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
), per_series AS (
    SELECT
        user_id,
        series_id,
        count(*)::bigint AS event_count,
        count(*) FILTER (WHERE event_type IN ('episode_view', 'series_view'))::bigint AS view_count,
        count(*) FILTER (WHERE event_type = 'purchase')::bigint AS purchase_count,
        count(*) FILTER (WHERE event_type = 'rating')::bigint AS rating_count,
        COALESCE(sum(rating_score) FILTER (WHERE event_type = 'rating'), 0)::bigint AS rating_sum,
        count(*) FILTER (WHERE event_type = 'favorite')::bigint AS favorite_count,
        count(*) FILTER (WHERE event_type = 'comment')::bigint AS comment_count,
        max(occurred_at) AS last_event_at
    FROM windowed_events
    GROUP BY user_id, series_id
), ranked_series AS (
    SELECT
        per_series.*,
        row_number() OVER (
            PARTITION BY user_id
            ORDER BY event_count DESC, purchase_count DESC, series_id
        ) AS position
    FROM per_series
), top_series AS (
    SELECT
        user_id,
        jsonb_agg(
            jsonb_build_object(
                'series_id', series_id,
                'event_count', event_count,
                'view_count', view_count,
                'purchase_count', purchase_count,
                'rating_count', rating_count,
                'rating_sum', rating_sum,
                'favorite_count', favorite_count,
                'comment_count', comment_count,
                'last_event_at', to_char(last_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            )
            ORDER BY position
        ) AS series
    FROM ranked_series
    WHERE position <= sqlc.arg('top_series_limit')::int
    GROUP BY user_id
), totals AS (
    SELECT
        user_id,
        sum(event_count)::bigint AS event_count,
        sum(view_count)::bigint AS view_count,
        sum(purchase_count)::bigint AS purchase_count,
        sum(rating_count)::bigint AS rating_count,
        sum(rating_sum)::bigint AS rating_sum,
        sum(favorite_count)::bigint AS favorite_count,
        sum(comment_count)::bigint AS comment_count,
        count(*)::bigint AS series_count,
        max(last_event_at) AS last_event_at
    FROM per_series
    GROUP BY user_id
), rebuilt_users AS (
    SELECT
        t.user_id,
        jsonb_build_object(
            'window_days', sqlc.arg('window_days')::int,
            'window_start', to_char(b.window_start, 'YYYY-MM-DD'),
            'window_end', to_char(b.window_end, 'YYYY-MM-DD'),
            'event_count', t.event_count,
            'view_count', t.view_count,
            'purchase_count', t.purchase_count,
            'rating_count', t.rating_count,
            'rating_sum', t.rating_sum,
            'favorite_count', t.favorite_count,
            'comment_count', t.comment_count,
            'series_count', t.series_count,
            'last_event_at', to_char(t.last_event_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'top_series', COALESCE(ts.series, '[]'::jsonb)
        ) AS features
    FROM totals t
    LEFT JOIN top_series ts ON ts.user_id = t.user_id
    CROSS JOIN bounds b
)

SELECT jsonb_build_object('user_id', user_id, 'features', features) FROM rebuilt_users;

-- A reader whose account was deleted after the replica answered is left out,
-- as a build on the primary would have left them: their events went with the
-- account.
-- name: InsertCopiedUserRecommendFeatures :execrows
INSERT INTO user_recommend_features (
    tenant_id, user_id, features, feature_version, computed_at
)
SELECT sqlc.arg('tenant_id'), r.user_id, r.features, sqlc.arg('feature_version')::int, now()
FROM jsonb_to_recordset(sqlc.arg('rows')::jsonb) AS r(user_id uuid, features jsonb)
JOIN users u ON u.tenant_id = sqlc.arg('tenant_id') AND u.id = r.user_id;
