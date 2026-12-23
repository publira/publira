-- The published episodes of a tenant's whole catalogue, in the order they were
-- published. The keyset is (published_at, episode_id), and each direction has
-- its own query. cursor rules: proto/README.md.
--
-- Both queries compare the publication time as the CASE that
-- idx_episode_listings_tenant_publication indexes, and key on el.episode_id
-- rather than e.id, so a page reads the index in order and stops at its limit
-- instead of sorting every episode the tenant has published.

-- name: ListPublishedEpisodesDesc :many
-- latest_per_series keeps the episode of each series that no other one the
-- calling surface may show was published after.
SELECT e.series_id,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    et.locale AS episode_title_locale,
    e.order_index AS episode_order_index,
    el.price,
    el.reading_period_hours,
    el.status,
    fe.free_until,
    (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END)::timestamptz AS published_at
FROM episode_listings el
    JOIN episodes e ON e.tenant_id = el.tenant_id
        AND e.id = el.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    LEFT JOIN published_free_episodes fe ON fe.episode_id = el.episode_id
WHERE el.tenant_id = sqlc.arg('tenant_id')
    AND el.status = 'published'
    AND (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) <= NOW()
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = el.episode_id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND (
        NOT sqlc.arg('latest_per_series')::boolean
        OR NOT EXISTS (
            SELECT 1
            FROM episodes later
                JOIN episode_listings ll ON ll.tenant_id = later.tenant_id
                    AND ll.episode_id = later.id
                JOIN published_episode_surfaces lpes ON lpes.episode_id = later.id
            WHERE later.series_id = e.series_id
                AND lpes.surface = sqlc.arg('surface')::text
                AND (ll.published_at, later.id) > (el.published_at, el.episode_id)
        )
    )
    AND (
        sqlc.narg('cursor_episode_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) <= (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_episode_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) < (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_episode_id')::uuid)
        )
    )
ORDER BY (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) DESC,
    el.episode_id DESC
LIMIT sqlc.arg('limit');

-- name: ListPublishedEpisodesAsc :many
-- ListPublishedEpisodesDesc read backwards from a token.
SELECT e.series_id,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    et.locale AS episode_title_locale,
    e.order_index AS episode_order_index,
    el.price,
    el.reading_period_hours,
    el.status,
    fe.free_until,
    (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END)::timestamptz AS published_at
FROM episode_listings el
    JOIN episodes e ON e.tenant_id = el.tenant_id
        AND e.id = el.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    LEFT JOIN published_free_episodes fe ON fe.episode_id = el.episode_id
WHERE el.tenant_id = sqlc.arg('tenant_id')
    AND el.status = 'published'
    AND (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) <= NOW()
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = el.episode_id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND (
        NOT sqlc.arg('latest_per_series')::boolean
        OR NOT EXISTS (
            SELECT 1
            FROM episodes later
                JOIN episode_listings ll ON ll.tenant_id = later.tenant_id
                    AND ll.episode_id = later.id
                JOIN published_episode_surfaces lpes ON lpes.episode_id = later.id
            WHERE later.series_id = e.series_id
                AND lpes.surface = sqlc.arg('surface')::text
                AND (ll.published_at, later.id) > (el.published_at, el.episode_id)
        )
    )
    AND (
        sqlc.narg('cursor_episode_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) >= (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_episode_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) > (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_episode_id')::uuid)
        )
    )
ORDER BY (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) ASC,
    el.episode_id ASC
LIMIT sqlc.arg('limit');
