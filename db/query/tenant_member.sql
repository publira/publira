-- name: CreateTenantUserRole :one
INSERT INTO tenant_user_roles (id, tenant_id, user_id, role)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListTenantUserRoles :many
SELECT role
FROM tenant_user_roles
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
ORDER BY role;

-- Worker fan-out: who a notification addressed to the tenant's staff as a
-- whole goes to, which is every active account that holds a role, whichever
-- role it is. What these notifications link to, an episode and its comments,
-- is open to a tenant_auditor too. A suspended or inactive account cannot sign
-- in to the console to read one. DISTINCT so one person with two roles is
-- still one notification.
-- name: ListActiveTenantStaffIDs :many
SELECT DISTINCT tur.user_id
FROM tenant_user_roles tur
    JOIN users u ON u.tenant_id = tur.tenant_id
        AND u.id = tur.user_id
WHERE tur.tenant_id = sqlc.arg('tenant_id')::uuid
    AND (u.status)::text = 'active'
ORDER BY tur.user_id;

-- Worker fan-out: who a notification about a decision that is a Tenant admin's
-- to make goes to. excluded_user_id is the member who caused it, who already
-- knows, and NULL leaves nobody out.
-- name: ListActiveTenantAdminIDs :many
SELECT DISTINCT tur.user_id
FROM tenant_user_roles tur
    JOIN users u ON u.tenant_id = tur.tenant_id
        AND u.id = tur.user_id
WHERE tur.tenant_id = sqlc.arg('tenant_id')::uuid
    AND tur.role = 'tenant_admin'
    AND (u.status)::text = 'active'
    AND tur.user_id IS DISTINCT FROM sqlc.narg('excluded_user_id')::uuid
ORDER BY tur.user_id;

-- Platform ListTenantMembers lists the administrative and editorial users of
-- a tenant in (created_at, id) DESC. It stays a separate query from admin's
-- ListTenantUsers because the columns differ: this one also returns the
-- email and the status, and it carries no search filter.
-- Forward uses the DESC query; backward uses ASC so the index can be scanned
-- in reverse. The handler flips ASC rows back into display order.
-- cursor rules: proto/README.md.
-- name: ListTenantMembersDesc :many
SELECT u.id AS user_id,
    u.public_id,
    u.name,
    u.email,
    user_console_role(u.id)::text AS role,
    u.status,
    u.created_at
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY u.created_at DESC, u.id DESC
LIMIT sqlc.arg('limit');

-- name: ListTenantMembersAsc :many
SELECT u.id AS user_id,
    u.public_id,
    u.name,
    u.email,
    user_console_role(u.id)::text AS role,
    u.status,
    u.created_at
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY u.created_at ASC, u.id ASC
LIMIT sqlc.arg('limit');

-- Admin ListTenantUsers is (created_at, id) DESC. Forward uses the DESC
-- query; backward uses ASC so the index can be scanned in reverse. The
-- handler flips ASC rows back into display order.
-- cursor rules: proto/README.md.
-- The search filter is applied in SQL. Matching only the single page the
-- handler has already fetched would drop every matching user that sits on a
-- later page.
-- name: ListTenantUsersDesc :many
SELECT u.id AS user_id,
    u.public_id,
    u.name,
    user_console_role(u.id)::text AS role,
    u.created_at
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    )
    AND (
        sqlc.narg('query')::text IS NULL
        OR strpos(lower(u.public_id), lower(sqlc.narg('query')::text)) > 0
        OR strpos(lower(u.name), lower(sqlc.narg('query')::text)) > 0
        OR strpos(lower(u.email), lower(sqlc.narg('query')::text)) > 0
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY u.created_at DESC, u.id DESC
LIMIT sqlc.arg('limit');

-- name: ListTenantUsersAsc :many
SELECT u.id AS user_id,
    u.public_id,
    u.name,
    user_console_role(u.id)::text AS role,
    u.created_at
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    )
    AND (
        sqlc.narg('query')::text IS NULL
        OR strpos(lower(u.public_id), lower(sqlc.narg('query')::text)) > 0
        OR strpos(lower(u.name), lower(sqlc.narg('query')::text)) > 0
        OR strpos(lower(u.email), lower(sqlc.narg('query')::text)) > 0
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (u.created_at, u.id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY u.created_at ASC, u.id ASC
LIMIT sqlc.arg('limit');

-- name: DeleteTenantUserRolesByUserID :exec
DELETE FROM tenant_user_roles
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id');

-- CountOtherActiveTenantAdmins counts the active tenant_admin members of a
-- tenant other than one user: who is left to sign in to the console once that
-- user is removed or demoted.
-- name: CountOtherActiveTenantAdmins :one
SELECT COUNT(*)::int
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')::uuid
    AND u.id <> sqlc.arg('user_id')::uuid
    AND u.status = 'active'
    AND EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
            AND tur.role = 'tenant_admin'
    );
