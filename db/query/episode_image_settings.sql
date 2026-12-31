-- name: GetTenantEpisodeImageSettings :one
-- Returns no rows for a tenant that has saved nothing, which reads as every page
-- delivered whole.
SELECT *
FROM tenant_episode_image_settings
WHERE tenant_id = sqlc.arg('tenant_id');

-- name: LockTenantEpisodeImageSettings :one
SELECT *
FROM tenant_episode_image_settings
WHERE tenant_id = sqlc.arg('tenant_id')
FOR UPDATE;

-- name: InsertTenantEpisodeImageSettings :one
INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('pages_shuffled')
)
RETURNING *;

-- name: UpdateTenantEpisodeImageSettings :one
UPDATE tenant_episode_image_settings
SET pages_shuffled = sqlc.arg('pages_shuffled'),
    revision = revision + 1,
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
RETURNING *;
