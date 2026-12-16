-- name: CreateEpisodeImage :one
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: CreateEpisodeImageVariant :one
INSERT INTO episode_image_variants (
    id,
    tenant_id,
    episode_image_id,
    label,
    storage_provider,
    object_key,
    content_type,
    file_size_bytes,
    width,
    height
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
RETURNING *;

-- name: ListEpisodeImagesByEpisodeID :many
SELECT
    ei.id,
    ei.tenant_id,
    ei.episode_id,
    ei.display_order,
    ei.created_at,
    eiv.content_type,
    eiv.file_size_bytes,
    eiv.width,
    eiv.height
FROM episode_images ei
JOIN LATERAL (
    SELECT content_type, file_size_bytes, width, height
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width DESC
    LIMIT 1
) eiv ON true
WHERE ei.tenant_id = sqlc.arg('tenant_id')
    AND ei.episode_id = sqlc.arg('episode_id')
ORDER BY ei.display_order ASC,
    ei.created_at ASC;

-- name: ListEpisodeImagesByEpisodePublicIDForTenant :many
SELECT
    ei.id,
    ei.tenant_id,
    ei.episode_id,
    ei.display_order,
    ei.created_at,
    eiv.content_type,
    eiv.file_size_bytes,
    eiv.width,
    eiv.height
FROM episode_images ei
    JOIN episodes e ON e.id = ei.episode_id
    JOIN series s ON s.id = e.series_id
JOIN LATERAL (
    SELECT content_type, file_size_bytes, width, height
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width DESC
    LIMIT 1
) eiv ON true
WHERE s.tenant_id = $1
    AND e.public_id = $2
ORDER BY ei.display_order ASC,
    ei.created_at ASC;

-- name: GetEpisodeImageAccessByIDForUser :one
SELECT ei.id,
    ei.episode_id,
    eiv.object_key,
    eiv.content_type,
    -- Whether a reader can open the episode on any surface. image-server
    -- serves both and is told neither, so a page is withheld only from an
    -- episode that published_episode_surfaces opens nowhere.
    EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
    ) AS is_published,
    -- A page the episode's preview opens is the reader's whether or not they
    -- hold a grant, so a reader the age rule asks for proof of reaches it with
    -- their own token, as they reach a free body.
    (
        reader_may_open_episode(s.tenant_id, sqlc.arg('user_id')::uuid, e.id)
        OR episode_page_in_preview(e.id, ei.id)
    )::boolean AS has_access,
    -- The two halves of the tenant's age rule, handed back rather than decided
    -- here: which rating demands which age is one mapping the whole build
    -- shares, and it lives in Go. A series the tenant has not classified has no
    -- listing row, and a tenant that has saved nothing has no config row, so
    -- both are nullable and both read as asking nothing.
    sl.age_rating,
    tc.age_verification
FROM episode_images ei
JOIN LATERAL (
    SELECT object_key, content_type
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width DESC
    LIMIT 1
) eiv ON true
    JOIN episodes e ON e.id = ei.episode_id
    JOIN series s ON s.id = e.series_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN tenant_config tc ON tc.tenant_id = s.tenant_id
WHERE ei.id = sqlc.arg('id')
    AND s.tenant_id = sqlc.arg('tenant_id')
LIMIT 1;

-- Tenant-staff preview: membership and role are evaluated in the handler.
-- This query only answers whether the image belongs to the tenant, with no
-- publish or price gate.
-- name: GetEpisodeImageByIDForTenant :one
SELECT ei.id,
    ei.episode_id,
    eiv.object_key,
    eiv.content_type
FROM episode_images ei
JOIN LATERAL (
    SELECT object_key, content_type
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width DESC
    LIMIT 1
) eiv ON true
    JOIN episodes e ON e.id = ei.episode_id
    JOIN series s ON s.id = e.series_id
WHERE ei.id = $1
    AND s.tenant_id = $2
LIMIT 1;

-- name: GetEpisodeImagePublicAccessByIDForTenant :one
SELECT ei.id,
    ei.episode_id,
    eiv.object_key,
    eiv.content_type,
    -- On any surface, for the reason GetEpisodeImageAccessByIDForUser gives.
    EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
    ) AS is_published,
    -- A free body, or a page among the opening pages a priced episode's
    -- preview opens to everyone.
    (
        fe.episode_id IS NOT NULL
        OR episode_page_in_preview(e.id, ei.id)
    )::boolean AS has_public_access,
    -- When the body is public only because a window is open, this is the
    -- instant it stops being public. The caller bounds how long the response
    -- may be cached by it, so no copy of a paid page outlives the campaign.
    fe.free_until,
    -- The age rule, for the reason GetEpisodeImageAccessByIDForUser gives. This
    -- path names no reader, so what the caller does with a rating the rule
    -- covers is refuse the request outright.
    sl.age_rating,
    tc.age_verification
FROM episode_images ei
JOIN LATERAL (
    SELECT object_key, content_type
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width DESC
    LIMIT 1
) eiv ON true
    JOIN episodes e ON e.id = ei.episode_id
    JOIN series s ON s.id = e.series_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN tenant_config tc ON tc.tenant_id = s.tenant_id
    LEFT JOIN published_free_episodes fe ON fe.episode_id = e.id
WHERE ei.id = $1
    AND s.tenant_id = $2
LIMIT 1;

-- name: ListEpisodePreviewPagesByEpisodeID :many
-- The pages a priced episode's preview opens to every reader, in the shape and
-- order ListEpisodeImagesByEpisodeID lists the whole body in. Which pages
-- those are is episode_page_in_preview's to say, so this lists exactly the
-- pages the image route serves without a grant.
SELECT
    ei.id,
    ei.tenant_id,
    ei.episode_id,
    ei.display_order,
    ei.created_at,
    eiv.content_type,
    eiv.file_size_bytes,
    eiv.width,
    eiv.height
FROM episode_images ei
JOIN LATERAL (
    SELECT content_type, file_size_bytes, width, height
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width DESC
    LIMIT 1
) eiv ON true
WHERE ei.tenant_id = sqlc.arg('tenant_id')
    AND ei.episode_id = sqlc.arg('episode_id')
    AND episode_page_in_preview(ei.episode_id, ei.id)
ORDER BY ei.display_order ASC,
    ei.created_at ASC,
    ei.id ASC;

-- name: ListEpisodePreviewImagesByEpisodeID :many
-- The opening pages of an episode's body, as the preview of a body the reader
-- may not open offers them: the first `page_count` pages in reading order,
-- each with the size of its smallest stored rendition, which is the one
-- image-server renders the preview from.
--
-- A page is an image row with at least one stored rendition. An upload writes
-- the row before its renditions and outside a transaction, so a failed one can
-- leave a row with none; ListEpisodeImagesByEpisodeID never shows such a row
-- to a reader, and neither does this. GetEpisodePreviewImageByIDForTenant
-- counts pages the same way and in the same order, so the pages this lists
-- are the pages that route serves.
SELECT ei.id,
    ei.display_order,
    eiv.width,
    eiv.height
FROM episode_images ei
JOIN LATERAL (
    SELECT width, height
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width ASC
    LIMIT 1
) eiv ON true
WHERE ei.tenant_id = sqlc.arg('tenant_id')
    AND ei.episode_id = sqlc.arg('episode_id')
ORDER BY ei.display_order ASC,
    ei.created_at ASC,
    ei.id ASC
LIMIT sqlc.arg('page_count')::int4;

-- name: GetEpisodePreviewImageByIDForTenant :one
-- One page's preview source: the smallest stored rendition of a page that is
-- among the first `page_count` of its episode. A later page is no row at all,
-- so the preview route cannot be walked through a whole body. Pages are
-- counted as ListEpisodePreviewImagesByEpisodeID counts them, skipping an
-- image row that has no rendition, so the two agree on which pages open the
-- body.
--
-- Neither the price nor the age rule is read: the preview is unreadable by
-- construction, so anyone who may see the episode at all may hold it. Whether
-- they may is the publication state, handed back for the caller to refuse on.
SELECT ei.id,
    ei.episode_id,
    eiv.object_key,
    eiv.content_type,
    -- On any surface, for the reason GetEpisodeImageAccessByIDForUser gives.
    EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
    ) AS is_published
FROM episode_images ei
JOIN LATERAL (
    SELECT object_key, content_type
    FROM episode_image_variants
    WHERE episode_image_id = ei.id
    ORDER BY width ASC
    LIMIT 1
) eiv ON true
    JOIN episodes e ON e.id = ei.episode_id
    JOIN series s ON s.id = e.series_id
WHERE ei.id = sqlc.arg('id')
    AND s.tenant_id = sqlc.arg('tenant_id')
    AND ei.id IN (
        SELECT opening.id
        FROM episode_images opening
        WHERE opening.episode_id = ei.episode_id
            AND EXISTS (
                SELECT 1
                FROM episode_image_variants rendition
                WHERE rendition.episode_image_id = opening.id
            )
        ORDER BY opening.display_order ASC,
            opening.created_at ASC,
            opening.id ASC
        LIMIT sqlc.arg('page_count')::int4
    )
LIMIT 1;

-- name: GetMaxEpisodeImageDisplayOrderByEpisodeID :one
SELECT COALESCE(MAX(display_order), 0)::int4 AS max_display_order
FROM episode_images
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id');

-- name: CountEpisodeImagesByEpisodeID :one
-- How many pages the body has, which bounds where its spreads may start.
SELECT COUNT(*)::int4 AS page_count
FROM episode_images
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id');

-- name: UpdateEpisodeImageDisplayOrderByIDForEpisode :execrows
-- Answers the rows it moved, so a reorder that finds a page gone is refused
-- rather than writing an order with the page missing. The page handlers take
-- the episode lock the reorder holds before they delete a page, but a delete
-- that does not take it is only seen here.
UPDATE episode_images
SET display_order = sqlc.arg('display_order')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND episode_id = sqlc.arg('episode_id');

-- name: DeleteEpisodeImageByIDForEpisode :one
-- Takes one page out of its episode, its renditions with it, and answers the
-- place it held so a replacement can be put there. No page is renumbered: the
-- body is read in display_order, so a gap leaves every other page where it was
-- relative to the rest. The objects the renditions named are left for the
-- orphan image sweep, which deletes them once no row names them.
DELETE FROM episode_images
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND episode_id = sqlc.arg('episode_id')
RETURNING display_order;
