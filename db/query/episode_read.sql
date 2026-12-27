-- name: MarkPublishedEpisodeAsRead :one
-- Inserts the first completed read only after checking publication and body
-- access in the same statement. A duplicate returns the preserved read_at.
--
-- The returned id is likewise the one the first insert stored, so a repeated
-- notification projects onto the same content_events row rather than a second
-- completion for the same member and episode.
INSERT INTO episode_reads (id, tenant_id, user_id, episode_id)
SELECT sqlc.arg('id'), sqlc.arg('tenant_id'), sqlc.arg('user_id'), e.id
FROM episodes e
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.id = sqlc.arg('episode_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND reader_may_open_episode(sqlc.arg('tenant_id'), sqlc.arg('user_id'), e.id)
ON CONFLICT (tenant_id, user_id, episode_id) DO UPDATE
SET read_at = episode_reads.read_at
RETURNING *;

-- name: ListMyEpisodeReadsDesc :many
-- The episodes this reader has finished, most recently finished first.
--
-- Publication and the calling surface are re-checked here through
-- published_episode_surfaces, so a history entry never names an episode the
-- storefront has taken down or the surface may not show; that is the same rule
-- ListMyRecentSeries applies to a series. Body access is not re-checked: the
-- reader did finish the episode, and a rental that has since expired is still
-- part of what they read, which is also how ListMyPurchases keeps an expired
-- purchase.
--
-- The scan starts from the (tenant_id, user_id) prefix of
-- idx_episode_reads_tenant_user_read_at, so it is bounded by one reader's
-- history rather than by the tenant's.
--
-- Backward calls ListMyEpisodeReadsAsc, and the caller sorts the rows back.
-- cursor rules: proto/README.md.
SELECT r.id,
    r.read_at,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    et.locale AS episode_title_locale,
    e.order_index AS episode_order_index,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    str.locale AS series_title_locale,
    s.eye_catch_image_id AS series_eye_catch_image_id,
    sl.age_rating AS series_age_rating
FROM episode_reads r
    JOIN episodes e ON e.id = r.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) <= (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) < (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.read_at DESC,
    r.id DESC
LIMIT sqlc.arg('limit');

-- name: ListMyEpisodeReadsAsc :many
-- The backward direction of ListMyEpisodeReadsDesc.
SELECT r.id,
    r.read_at,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    et.locale AS episode_title_locale,
    e.order_index AS episode_order_index,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    str.locale AS series_title_locale,
    s.eye_catch_image_id AS series_eye_catch_image_id,
    sl.age_rating AS series_age_rating
FROM episode_reads r
    JOIN episodes e ON e.id = r.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) >= (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) > (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.read_at ASC,
    r.id ASC
LIMIT sqlc.arg('limit');

-- name: ListMyFinishedEpisodePublicIDsInSeries :many
-- Which episodes of one series this reader has already finished, so the series
-- detail can mark the rows of its episode list.
--
-- Publication and the surface are left to the caller: the list this answers
-- is the episode list the series detail already holds for its surface, so an id
-- that matches nothing in it marks nothing. What the query is scoped to is the reader, through the
-- member RLS policy episode_reads carries and the columns repeated here.
SELECT e.public_id
FROM episode_reads r
    JOIN episodes e ON e.id = r.episode_id
    JOIN series s ON s.id = e.series_id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND s.id = sqlc.arg('series_id')
ORDER BY e.order_index ASC,
    e.id ASC;
