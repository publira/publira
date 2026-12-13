-- name: GetTenantCrawlerSettings :one
-- Returns no rows for a tenant that has saved nothing, which reads as nothing
-- excluded.
SELECT *
FROM tenant_crawler_settings
WHERE tenant_id = sqlc.arg('tenant_id');

-- name: UpsertTenantCrawlerSettings :one
-- The user agents and paths arrive validated, normalized, and without
-- duplicates.
INSERT INTO tenant_crawler_settings (tenant_id, excluded_user_agents, excluded_paths)
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('excluded_user_agents')::text[],
        sqlc.arg('excluded_paths')::text[]
    ) ON CONFLICT (tenant_id) DO
UPDATE
SET excluded_user_agents = EXCLUDED.excluded_user_agents,
    excluded_paths = EXCLUDED.excluded_paths,
    revision = tenant_crawler_settings.revision + 1,
    updated_at = NOW()
RETURNING *;

-- name: LockTenantCrawlerSettings :one
SELECT *
FROM tenant_crawler_settings
WHERE tenant_id = sqlc.arg('tenant_id')
FOR UPDATE;

-- name: InsertTenantCrawlerSettings :one
INSERT INTO tenant_crawler_settings (tenant_id, excluded_user_agents, excluded_paths)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('excluded_user_agents')::text[],
    sqlc.arg('excluded_paths')::text[]
)
RETURNING *;

-- name: UpdateTenantCrawlerSettings :one
UPDATE tenant_crawler_settings
SET excluded_user_agents = sqlc.arg('excluded_user_agents')::text[],
    excluded_paths = sqlc.arg('excluded_paths')::text[],
    revision = revision + 1,
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
RETURNING *;
