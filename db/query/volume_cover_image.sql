-- name: CreateVolumeCoverImage :one
INSERT INTO volume_cover_images (
        id,
        tenant_id,
        volume_id,
        updated_at
    )
VALUES ($1, $2, $3, NOW())
RETURNING *;

-- name: CreateVolumeCoverImageVariant :one
INSERT INTO volume_cover_image_variants (
        id,
        tenant_id,
        volume_cover_image_id,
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

-- name: GetVolumeCoverImageVariantByTypeAndWidthForTenant :one
SELECT v.object_key,
    v.content_type,
    v.width,
    v.height,
    v.master_object_key,
    v.master_content_type,
    v.master_x,
    v.master_y,
    v.master_width,
    v.master_height
FROM volume_cover_image_variants v
    JOIN volume_cover_images vi ON vi.id = v.volume_cover_image_id
WHERE v.volume_cover_image_id = $1
    AND vi.tenant_id = $2
    AND v.variant_type = $3
    AND v.width = $4
LIMIT 1;

-- name: ListVolumeCoverImageVariantsByImageIDs :many
SELECT id,
    volume_cover_image_id,
    variant_type,
    label,
    content_type,
    file_size_bytes,
    width,
    height
FROM volume_cover_image_variants
WHERE tenant_id = sqlc.arg('tenant_id')
    AND volume_cover_image_id = ANY(sqlc.arg('image_ids')::uuid[])
ORDER BY volume_cover_image_id,
    variant_type,
    width;
