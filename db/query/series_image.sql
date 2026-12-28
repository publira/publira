-- name: CreateSeriesImage :one
INSERT INTO series_images (
        id,
        tenant_id,
        series_id,
        updated_at
    )
VALUES ($1, $2, $3, NOW())
RETURNING *;

-- name: CreateSeriesImageVariant :one
INSERT INTO series_image_variants (
        id,
        tenant_id,
        series_image_id,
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

-- name: GetSeriesImageVariantByTypeAndWidthForTenant :one
SELECT siv.object_key,
    siv.content_type,
    siv.width,
    siv.height,
    siv.master_object_key,
    siv.master_content_type,
    siv.master_x,
    siv.master_y,
    siv.master_width,
    siv.master_height
FROM series_image_variants siv
JOIN series_images si ON si.id = siv.series_image_id
WHERE siv.series_image_id = $1
    AND si.tenant_id = $2
    AND siv.variant_type = $3
    AND siv.width = $4
LIMIT 1;

-- name: ListSeriesImageVariantsByImageIDs :many
SELECT id,
    series_image_id,
    variant_type,
    label,
    content_type,
    file_size_bytes,
    width,
    height
FROM series_image_variants
WHERE tenant_id = sqlc.arg('tenant_id')
    AND series_image_id = ANY(sqlc.arg('image_ids')::uuid[])
ORDER BY series_image_id,
    variant_type,
    width;

-- name: TouchSeriesImage :exec
-- Records that the eye-catch changed after one of its ratios was replaced.
-- The console compares this instant with the one it rendered. The delivered
-- URL is cache-busted from the variant row, so the ratios that were not
-- replaced keep the URLs they had.
UPDATE series_images
SET updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');

-- name: DeleteSeriesImageVariantsByType :execrows
-- Clears one aspect ratio of an eye-catch so a newly uploaded image for that
-- ratio can take its place. The objects the deleted rows named are left to
-- `publiractl job purge-orphan-images`.
DELETE FROM series_image_variants
WHERE tenant_id = sqlc.arg('tenant_id')
    AND series_image_id = sqlc.arg('series_image_id')
    AND variant_type = sqlc.arg('variant_type');

-- name: UpdateSeriesEyeCatchImageID :exec
UPDATE series
SET eye_catch_image_id = sqlc.arg('eye_catch_image_id'),
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');
