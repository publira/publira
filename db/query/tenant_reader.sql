-- Admin ListReaders lists every account of the tenant, staff included: a staff
-- member reads the storefront with the same account. role is the highest
-- console role the account holds, as user_console_role answers it,
-- and '' for an account with none. (created_at, id) DESC, walked through
-- idx_users_tenant_created_at. Forward uses the DESC query; backward
-- uses ASC, and the handler flips ASC rows back into display order.
-- cursor rules: proto/README.md.
-- The birth date is a NULL placeholder: a list has no use for it, so only the
-- single read hands it out.
-- name: ListTenantReadersDesc :many
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.created_at,
    u.email_verified_at,
    NULL::date AS birth_date,
    u.icon_image_id,
    u.icon_preset_id,
    user_console_role(u.id)::text AS role
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND (
        sqlc.narg('query')::text IS NULL
        OR strpos(lower(u.name), lower(sqlc.narg('query')::text)) > 0
        OR strpos(lower(u.email), lower(sqlc.narg('query')::text)) > 0
    )
    AND (sqlc.narg('status')::text IS NULL OR u.status = sqlc.narg('status')::text)
    AND (sqlc.narg('ids')::uuid[] IS NULL OR u.id = ANY(sqlc.narg('ids')::uuid[]))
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

-- name: ListTenantReadersAsc :many
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.created_at,
    u.email_verified_at,
    NULL::date AS birth_date,
    u.icon_image_id,
    u.icon_preset_id,
    user_console_role(u.id)::text AS role
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND (
        sqlc.narg('query')::text IS NULL
        OR strpos(lower(u.name), lower(sqlc.narg('query')::text)) > 0
        OR strpos(lower(u.email), lower(sqlc.narg('query')::text)) > 0
    )
    AND (sqlc.narg('status')::text IS NULL OR u.status = sqlc.narg('status')::text)
    AND (sqlc.narg('ids')::uuid[] IS NULL OR u.id = ANY(sqlc.narg('ids')::uuid[]))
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

-- name: GetTenantReaderByPublicID :one
-- One account in the shape ListTenantReaders* returns. An account of another
-- tenant is no rows.
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.created_at,
    u.email_verified_at,
    u.birth_date,
    u.icon_image_id,
    u.icon_preset_id,
    user_console_role(u.id)::text AS role
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND u.public_id = sqlc.arg('public_id');

-- name: GetTenantReaderByID :one
-- GetTenantReaderByPublicID keyed by the primary key. An account of another
-- tenant is no rows.
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.created_at,
    u.email_verified_at,
    u.birth_date,
    u.icon_image_id,
    u.icon_preset_id,
    user_console_role(u.id)::text AS role
FROM users u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND u.id = sqlc.arg('id');

-- name: SuspendTenantReader :one
-- Suspends an account and invalidates the sessions it holds. An account that
-- is already suspended is no rows, like another tenant's. Keeping the tenant an
-- active tenant_admin is the handler's, which checks before this runs.
UPDATE users
SET status = 'suspended',
    credentials_version = credentials_version + 1
WHERE users.tenant_id = sqlc.arg('tenant_id')
    AND users.id = sqlc.arg('id')
    AND users.status <> 'suspended'
RETURNING users.id,
    users.public_id,
    users.name,
    users.email,
    users.status,
    users.created_at,
    users.email_verified_at,
    users.birth_date,
    users.icon_image_id,
    users.icon_preset_id,
    user_console_role(users.id)::text AS role;

-- name: UnsuspendTenantReader :one
-- A reader who never confirmed their address goes back to inactive, the state
-- VerifyUserEmail activates. A reader who is not suspended is no rows.
UPDATE users
SET status = CASE WHEN users.email_verified_at IS NULL THEN 'inactive' ELSE 'active' END
WHERE users.tenant_id = sqlc.arg('tenant_id')
    AND users.id = sqlc.arg('id')
    AND users.status = 'suspended'
RETURNING users.id,
    users.public_id,
    users.name,
    users.email,
    users.status,
    users.created_at,
    users.email_verified_at,
    users.birth_date,
    users.icon_image_id,
    users.icon_preset_id,
    user_console_role(users.id)::text AS role;

-- name: SetTenantReaderBirthDate :one
-- Sets or clears a reader's birth date past the written-once guard of
-- SetUserBirthDateByID. Writing the date already stored is no rows, like
-- another tenant's account.
UPDATE users
SET birth_date = sqlc.narg('birth_date')::date
WHERE users.tenant_id = sqlc.arg('tenant_id')
    AND users.id = sqlc.arg('id')
    AND users.birth_date IS DISTINCT FROM sqlc.narg('birth_date')::date
RETURNING users.id,
    users.public_id,
    users.name,
    users.email,
    users.status,
    users.created_at,
    users.email_verified_at,
    users.birth_date,
    users.icon_image_id,
    users.icon_preset_id,
    user_console_role(users.id)::text AS role;

-- name: DeleteTenantReader :one
-- Hard delete, as DeleteUserByID. Another tenant's account is no rows. A staff
-- account's tenant_user_roles rows go with it through their ON DELETE CASCADE.
DELETE FROM users
WHERE users.tenant_id = sqlc.arg('tenant_id')
    AND users.id = sqlc.arg('id')
RETURNING users.id,
    users.public_id;
