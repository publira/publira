-- name: CreateTenantApiKey :one
INSERT INTO tenant_api_keys (
        id,
        tenant_id,
        name,
        prefix,
        key_hash,
        scopes,
        created_by_user_id
    )
VALUES (
        sqlc.arg('id'),
        sqlc.arg('tenant_id'),
        sqlc.arg('name'),
        sqlc.arg('prefix'),
        sqlc.arg('key_hash'),
        sqlc.arg('scopes')::text [],
        sqlc.narg('created_by_user_id')
    )
RETURNING *;

-- name: ListTenantApiKeys :many
-- Every key of the tenant's, revoked ones included, newest first: the answer
-- to a ListApiKeys request that asks for no page.
SELECT *
FROM tenant_api_keys
WHERE tenant_id = sqlc.arg('tenant_id')
ORDER BY created_at DESC,
    id DESC;

-- name: ListTenantApiKeysDesc :many
-- A page of the tenant's keys, revoked ones included, newest first, for the
-- next page.
SELECT *
FROM tenant_api_keys
WHERE tenant_id = sqlc.arg('tenant_id')
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (created_at, id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (created_at, id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY created_at DESC,
    id DESC
LIMIT sqlc.arg('limit');

-- name: ListTenantApiKeysAsc :many
-- The same list scanned oldest first, for the previous page.
SELECT *
FROM tenant_api_keys
WHERE tenant_id = sqlc.arg('tenant_id')
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (created_at, id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (created_at, id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY created_at ASC,
    id ASC
LIMIT sqlc.arg('limit');

-- name: GetTenantApiKeyByPrefix :one
-- The key a request's bearer token names, revoked or not, so a revoked key is
-- told apart from one that never existed only in the log.
SELECT *
FROM tenant_api_keys
WHERE tenant_id = sqlc.arg('tenant_id')
    AND prefix = sqlc.arg('prefix');

-- name: RevokeTenantApiKey :one
-- Revokes a key that is not revoked yet; no row for one that is, or for none.
UPDATE tenant_api_keys
SET revoked_at = now()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND revoked_at IS NULL
RETURNING *;

-- name: GetTenantApiKey :one
SELECT *
FROM tenant_api_keys
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');

-- name: TouchTenantApiKey :exec
-- Records that a key was used, at most once a minute, so a busy key does not
-- write on every request.
UPDATE tenant_api_keys
SET last_used_at = now()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND (
        last_used_at IS NULL
        OR last_used_at < now() - interval '1 minute'
    );

-- name: TenantApiKeyIsLive :one
-- Whether a key that has not been revoked is stored under the prefix with the
-- digest, whichever tenant holds it: a request's headers are all there is to
-- ask with when it is checked, and they do not name the tenant.
SELECT tenant_api_key_is_live(sqlc.arg('prefix')::text, sqlc.arg('key_hash')::bytea)::boolean AS live;
