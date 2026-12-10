-- name: BumpPlatformUserCredentialsVersion :one
UPDATE platform_users
SET credentials_version = credentials_version + 1
WHERE id = $1
RETURNING *;

-- name: GetPlatformUserByEmail :one
-- The operator who holds the address, in whatever letter case either side
-- spells it, for the reason GetUserByEmailForTenant matches that way. The
-- table holds a handful of rows, so the lowered comparison needs no index.
SELECT *
FROM platform_users
WHERE lower(email COLLATE pg_c_utf8) = lower(sqlc.arg('email')::text COLLATE pg_c_utf8)
ORDER BY email = sqlc.arg('email')::text DESC, created_at ASC, id ASC
LIMIT 1;

-- name: GetPlatformUserByID :one
SELECT *
FROM platform_users
WHERE id = $1
LIMIT 1;

-- name: GetPlatformUserByIDForUpdate :one
SELECT *
FROM platform_users
WHERE id = $1
FOR UPDATE;

-- name: GetPlatformUserByPublicID :one
SELECT *
FROM platform_users
WHERE public_id = $1
LIMIT 1;

-- name: CountPlatformUsers :one
-- Count the platform administrators. Zero means the platform has not been
-- set up yet.
SELECT COUNT(*)::int
FROM platform_users;

-- name: LockPlatformInitialSetup :exec
-- Serializes initial setup for the rest of the transaction. A second setup
-- waits here until the first commits, then counts its operator and stops.
SELECT pg_advisory_xact_lock(hashtextextended('platform_initial_setup', 0));

-- name: CreatePlatformUser :one
INSERT INTO platform_users (id, public_id, email, password_hash, name)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: UpdatePlatformUserStatusByID :one
UPDATE platform_users
SET status = $2
WHERE id = $1
RETURNING *;

-- name: UpdatePlatformUserPasswordHashByID :one
UPDATE platform_users
SET password_hash = $2
WHERE id = $1
RETURNING *;

-- name: UpdatePlatformUserEmailByID :one
UPDATE platform_users
SET email = $2
WHERE id = $1
RETURNING *;

-- name: CreatePlatformUserRole :one
INSERT INTO platform_user_roles (id, platform_user_id, role)
VALUES ($1, $2, $3)
RETURNING *;

-- name: ListPlatformUserRoles :many
SELECT role
FROM platform_user_roles
WHERE platform_user_id = $1
ORDER BY role;

-- Worker fan-out: every platform user that holds a role is an operator.
-- name: ListPlatformOperatorIDs :many
SELECT DISTINCT pu.id
FROM platform_users pu
    INNER JOIN platform_user_roles pur ON pur.platform_user_id = pu.id
ORDER BY pu.id;

-- Platform ListOperators is (created_at, id) DESC. Forward uses the DESC
-- query; backward uses ASC so the index can be scanned in reverse. The
-- handler flips ASC rows back into display order.
-- cursor rules: proto/README.md.
-- name: ListPlatformOperatorsDesc :many
SELECT pu.id,
    pu.public_id,
    pu.email,
    pu.name,
    COALESCE(
        (
            SELECT pur.role
            FROM platform_user_roles pur
            WHERE pur.platform_user_id = pu.id
            ORDER BY CASE
                    WHEN pur.role = 'platform_super_admin' THEN 3
                    WHEN pur.role = 'platform_operator' THEN 2
                    WHEN pur.role = 'platform_auditor' THEN 1
                    ELSE 0
                END DESC,
                pur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
    pu.status,
    pu.created_at
FROM platform_users pu
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (pu.created_at, pu.id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (pu.created_at, pu.id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY pu.created_at DESC, pu.id DESC
LIMIT sqlc.arg('limit');

-- name: ListPlatformOperatorsAsc :many
SELECT pu.id,
    pu.public_id,
    pu.email,
    pu.name,
    COALESCE(
        (
            SELECT pur.role
            FROM platform_user_roles pur
            WHERE pur.platform_user_id = pu.id
            ORDER BY CASE
                    WHEN pur.role = 'platform_super_admin' THEN 3
                    WHEN pur.role = 'platform_operator' THEN 2
                    WHEN pur.role = 'platform_auditor' THEN 1
                    ELSE 0
                END DESC,
                pur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
    pu.status,
    pu.created_at
FROM platform_users pu
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (pu.created_at, pu.id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (pu.created_at, pu.id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY pu.created_at ASC, pu.id ASC
LIMIT sqlc.arg('limit');

-- name: GetPlatformOperatorByPublicID :one
SELECT pu.id,
    pu.public_id,
    pu.email,
    pu.name,
    COALESCE(
        (
            SELECT pur.role
            FROM platform_user_roles pur
            WHERE pur.platform_user_id = pu.id
            ORDER BY CASE
                    WHEN pur.role = 'platform_super_admin' THEN 3
                    WHEN pur.role = 'platform_operator' THEN 2
                    WHEN pur.role = 'platform_auditor' THEN 1
                    ELSE 0
                END DESC,
                pur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
    pu.status,
    pu.created_at
FROM platform_users pu
WHERE pu.public_id = $1
LIMIT 1;

-- name: GetPlatformOperatorByID :one
SELECT pu.id,
    pu.public_id,
    pu.email,
    pu.name,
    COALESCE(
        (
            SELECT pur.role
            FROM platform_user_roles pur
            WHERE pur.platform_user_id = pu.id
            ORDER BY CASE
                    WHEN pur.role = 'platform_super_admin' THEN 3
                    WHEN pur.role = 'platform_operator' THEN 2
                    WHEN pur.role = 'platform_auditor' THEN 1
                    ELSE 0
                END DESC,
                pur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
    pu.status,
    pu.created_at
FROM platform_users pu
WHERE pu.id = $1
LIMIT 1;

-- name: DeletePlatformUserRolesByPlatformUserID :exec
DELETE FROM platform_user_roles
WHERE platform_user_id = $1;

-- name: ListRecentPlatformEventsAcrossTenants :many
SELECT event_type,
    action,
    target,
    actor,
    occurred_at
FROM (
        SELECT 'tenant_created'::text AS event_type,
            'Tenant Created'::text AS action,
            t.public_id::text AS target,
            ''::text AS actor,
            t.created_at AS occurred_at
        FROM tenants t
        UNION ALL
        SELECT 'operator_role_granted'::text AS event_type,
            'Operator Role Granted'::text AS action,
            pu.public_id::text AS target,
            ''::text AS actor,
            pur.created_at AS occurred_at
        FROM platform_user_roles pur
            JOIN platform_users pu ON pu.id = pur.platform_user_id
        UNION ALL
        SELECT 'end_user_created'::text AS event_type,
            'End User Created'::text AS action,
            u.public_id::text AS target,
            ''::text AS actor,
            u.created_at AS occurred_at
        FROM users u
        WHERE NOT EXISTS (
                SELECT 1
                FROM tenant_user_roles tur
                WHERE tur.user_id = u.id
            )
    ) events
ORDER BY occurred_at DESC
LIMIT $1;
