-- name: CreateGenreImage :one
INSERT INTO genre_images (
        id,
        tenant_id,
        genre_id,
        updated_at
    )
VALUES ($1, $2, $3, NOW())
RETURNING *;

-- name: CreateGenreImageVariant :one
INSERT INTO genre_image_variants (
        id,
        tenant_id,
        genre_image_id,
        variant_type,
        label,
        storage_provider,
        object_key,
        content_type,
        file_size_bytes,
        width,
        height,
        master_object_key,
        master_content_type,
        master_x,
        master_y,
        master_width,
        master_height
    )
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
RETURNING *;

-- name: GetGenreImageVariantByTypeAndWidthForTenant :one
SELECT giv.object_key,
    giv.content_type,
    giv.width,
    giv.height,
    giv.master_object_key,
    giv.master_content_type,
    giv.master_x,
    giv.master_y,
    giv.master_width,
    giv.master_height
FROM genre_image_variants giv
JOIN genre_images gi ON gi.id = giv.genre_image_id
WHERE giv.genre_image_id = $1
    AND gi.tenant_id = $2
    AND giv.variant_type = $3
    AND giv.width = $4
LIMIT 1;

-- name: ListGenreImageVariantsByImageIDs :many
SELECT id,
    genre_image_id,
    variant_type,
    label,
    content_type,
    file_size_bytes,
    width,
    height
FROM genre_image_variants
WHERE tenant_id = sqlc.arg('tenant_id')
    AND genre_image_id = ANY(sqlc.arg('image_ids')::uuid[])
ORDER BY genre_image_id,
    variant_type,
    width;

-- name: LockGenreByIDForTenant :one
-- Serializes eye-catch writes on one genre, as LockLabelByIDForTenant does for
-- a label; the caller re-reads eye_catch_image_id behind it.
SELECT id
FROM genres
WHERE tenant_id = $1
    AND id = $2
FOR UPDATE;

-- name: TouchGenreImage :exec
-- Records that the eye-catch changed after one of its ratios was replaced.
UPDATE genre_images
SET updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');

-- name: DeleteGenreImageVariantsByType :execrows
-- Clears one aspect ratio of an eye-catch.
DELETE FROM genre_image_variants
WHERE tenant_id = sqlc.arg('tenant_id')
    AND genre_image_id = sqlc.arg('genre_image_id')
    AND variant_type = sqlc.arg('variant_type');
