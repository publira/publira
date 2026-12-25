-- name: BumpUserCredentialsVersion :one
UPDATE users
SET credentials_version = credentials_version + 1
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: GetUserByEmailForTenant :one
-- The account of the tenant that holds the address, in whatever letter case
-- the caller spells it. Every address is stored lowercased, which
-- users_email_lowercase_check holds, so at most one account of a tenant
-- matches.
--
-- The canonical_email predicate is implied by the lower one; it is what lets
-- idx_users_tenant_id_canonical_email find the rows. lower uses the builtin
-- pg_c_utf8 collation for the reason canonical_email does.
SELECT *
FROM users
WHERE tenant_id = sqlc.arg('tenant_id')
    AND canonical_email(email) = canonical_email(sqlc.arg('email')::text)
    AND lower(email COLLATE pg_c_utf8) = lower(sqlc.arg('email')::text COLLATE pg_c_utf8)
LIMIT 1;

-- name: GetUserByCanonicalEmailForTenant :one
-- The account of the tenant that holds the inbox an address reaches, whether
-- or not it holds it under the same tag. A tenant may already hold several
-- such accounts; the one holding the address exactly as given answers first,
-- and the oldest among the rest after it.
SELECT *
FROM users
WHERE tenant_id = sqlc.arg('tenant_id')
    AND canonical_email(email) = canonical_email(sqlc.arg('email')::text)
ORDER BY email = sqlc.arg('email')::text DESC, created_at ASC, id ASC
LIMIT 1;

-- name: CanonicalEmailHeldByAnotherUserForTenant :one
-- Whether an account of the tenant other than the one named already holds the
-- inbox an address reaches, under any tag.
SELECT EXISTS (
    SELECT 1
    FROM users
    WHERE tenant_id = sqlc.arg('tenant_id')
        AND canonical_email(email) = canonical_email(sqlc.arg('email')::text)
        AND id <> sqlc.arg('user_id')
);

-- name: LockCanonicalEmailForTenant :exec
-- Serialises, for the rest of the transaction, every attempt to give an account
-- of the tenant the inbox an address reaches. The unique index on users only
-- refuses the same address twice, so two sign-ups as john@ and john+2@ arriving
-- at once would otherwise both find the inbox free and both create an account.
-- The lock is taken on the inbox rather than on a row, so it holds before any
-- account has it.
SELECT pg_advisory_xact_lock(
    hashtextextended(
        'canonical_email:'
        || sqlc.arg('tenant_id')::uuid::text
        || ':'
        || canonical_email(sqlc.arg('email')::text),
        0
    )
);

-- name: GetUserByID :one
SELECT *
FROM users
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id');

-- name: GetUserByPublicID :one
-- The whole row of the account a token names by its public ID, so that checking
-- the token takes one read of the account.
SELECT *
FROM users
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND public_id = sqlc.arg('public_id');

-- name: GetUserByIDAcrossTenants :one
-- The Platform Console's read of an account it is given the ID of, whichever
-- tenant holds it. What the console then writes to the account names the
-- tenant this row carries.
SELECT *
FROM users
WHERE id = sqlc.arg('id');

-- name: GetUserByIDForUpdate :one
SELECT *
FROM users
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
FOR UPDATE;

-- name: CreateUser :one
-- password_proven_at is null for a password whoever created the account chose
-- without proving the address, which is every password a sign-up form takes.
INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, birth_date, password_proven_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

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

-- name: CountPendingEndUsersAcrossTenants :one
SELECT COUNT(*)::int
FROM users u
WHERE u.status = 'inactive'
    AND NOT EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    );

-- ListEndUsers lists the end users (the ones that hold no tenant_user_roles
-- row) in (created_at, id) DESC. Tenant members are left out deliberately:
-- this result is the complete set behind the platform user list, and the
-- client does not top it up with ListTenantMembers.
-- Forward uses the DESC query; backward uses ASC so the index can be scanned
-- in reverse. The handler flips ASC rows back into display order.
-- cursor rules: proto/README.md.
-- name: ListEndUsersDescAcrossTenants :many
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.created_at,
    u.tenant_id,
    COALESCE(t.public_id, ''::text) AS tenant_public_id,
    COALESCE(t.name, ''::text) AS tenant_name
FROM users u
    LEFT JOIN tenants t ON t.id = u.tenant_id
WHERE NOT EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    )
    AND (sqlc.narg('created_after')::timestamptz IS NULL OR u.created_at >= sqlc.narg('created_after')::timestamptz)
    AND (sqlc.narg('created_before')::timestamptz IS NULL OR u.created_at <= sqlc.narg('created_before')::timestamptz)
    AND (
        sqlc.narg('status')::text IS NULL
        OR u.status = sqlc.narg('status')::text
    )
    AND (sqlc.narg('ids')::uuid[] IS NULL OR u.id = ANY(sqlc.narg('ids')::uuid[]))
    AND (sqlc.narg('tenant_id')::uuid IS NULL OR u.tenant_id = sqlc.narg('tenant_id')::uuid)
    AND (
        sqlc.narg('email')::text IS NULL
        OR canonical_email(u.email) = canonical_email(sqlc.narg('email')::text)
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

-- name: ListEndUsersAscAcrossTenants :many
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.created_at,
    u.tenant_id,
    COALESCE(t.public_id, ''::text) AS tenant_public_id,
    COALESCE(t.name, ''::text) AS tenant_name
FROM users u
    LEFT JOIN tenants t ON t.id = u.tenant_id
WHERE NOT EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    )
    AND (sqlc.narg('created_after')::timestamptz IS NULL OR u.created_at >= sqlc.narg('created_after')::timestamptz)
    AND (sqlc.narg('created_before')::timestamptz IS NULL OR u.created_at <= sqlc.narg('created_before')::timestamptz)
    AND (
        sqlc.narg('status')::text IS NULL
        OR u.status = sqlc.narg('status')::text
    )
    AND (sqlc.narg('ids')::uuid[] IS NULL OR u.id = ANY(sqlc.narg('ids')::uuid[]))
    AND (sqlc.narg('tenant_id')::uuid IS NULL OR u.tenant_id = sqlc.narg('tenant_id')::uuid)
    AND (
        sqlc.narg('email')::text IS NULL
        OR canonical_email(u.email) = canonical_email(sqlc.narg('email')::text)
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role,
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

-- Admin ListReaders lists every account of the tenant, staff included: a staff
-- member reads the storefront with the same account. role is the highest
-- console role the account holds, resolved as ListTenantMembers resolves it,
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = u.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role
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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = users.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role;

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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = users.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role;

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
    COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = users.id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )::text AS role;

-- name: DeleteTenantReader :one
-- Hard delete, as DeleteUserByID. Another tenant's account is no rows. A staff
-- account's tenant_user_roles rows go with it through their ON DELETE CASCADE.
DELETE FROM users
WHERE users.tenant_id = sqlc.arg('tenant_id')
    AND users.id = sqlc.arg('id')
RETURNING users.id,
    users.public_id;

-- name: ActivateInactiveUserByID :exec
-- Only an account waiting for its address to be confirmed becomes active, so
-- confirming the address never lifts a suspension.
UPDATE users
SET status = 'active'
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND status = 'inactive';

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

-- name: GetUserByPublicIDAcrossTenants :one
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.tenant_id,
    u.created_at
FROM users u
WHERE u.public_id = $1
LIMIT 1;

-- name: GetUserByPublicIDForTenant :one
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.tenant_id,
    u.created_at
FROM users u
WHERE u.tenant_id = $1
    AND u.public_id = $2
LIMIT 1;

-- name: GetUserByIDForTenant :one
SELECT u.id,
    u.public_id,
    u.name,
    u.email,
    u.status,
    u.tenant_id,
    u.created_at
FROM users u
WHERE u.tenant_id = $1
    AND u.id = $2
LIMIT 1;

-- name: SuspendUserByID :one
-- Matches no row for an account that is already suspended, so a suspension
-- that would change nothing is refused rather than recorded.
UPDATE users
SET status = 'suspended'
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND status <> 'suspended'
RETURNING *;

-- name: UnsuspendUserByID :one
-- A user who never confirmed their address goes back to inactive, the state
-- VerifyUserEmail activates. Matches no row for an account that is not
-- suspended, so an unsuspension that would change nothing is refused rather
-- than recorded.
UPDATE users
SET status = CASE WHEN email_verified_at IS NULL THEN 'inactive' ELSE 'active' END
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND status = 'suspended'
RETURNING *;

-- name: UpdateUserStatusByID :one
UPDATE users
SET status = sqlc.arg('status')
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: UpdateUserEmailVerifiedAtByID :one
-- Confirming the address proves it takes mail again, so a refusal recorded
-- for it no longer keeps notification mail from it. A complaint does: it says
-- the reader does not want the mail, not that the address does not take it.
UPDATE users
SET email_verified_at = sqlc.arg('email_verified_at'),
    email_proven_at = NOW(),
    email_undeliverable_at = NULL
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: MarkUserEmailUndeliverable :exec
-- Records that a notification mail to the address was refused for good, by the
-- relay or, once the relay had taken it, by the mailbox's own server. The
-- address has to be the one the mail went to: an account whose address
-- changed while the mail was out keeps the new one, which nothing has refused.
-- A mail sent before the reader last proved the address says nothing about it
-- since. The first refusal is the one kept.
UPDATE users
SET email_undeliverable_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND email = sqlc.arg('email')
    AND (
        email_proven_at IS NULL
        OR email_proven_at < sqlc.arg('sent_at')
    )
    AND email_undeliverable_at IS NULL;

-- name: MarkUserEmailComplained :exec
-- Records that the reader marked a notification mail to the address as spam.
-- The address has to be the one the mail went to, and still in the use the mail
-- was sent during: a reader who moved to another address and back is not held to
-- a complaint from before. The first complaint is the one kept.
UPDATE users
SET email_complained_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND email = sqlc.arg('email')
    AND (
        email_changed_at IS NULL
        OR email_changed_at < sqlc.arg('sent_at')
    )
    AND email_complained_at IS NULL;

-- name: UpdateUserEmailByID :one
-- Whoever set the password proved the address being replaced, not this one,
-- so the password is no longer proven. A refusal or a complaint recorded for
-- the old address says nothing about the new one, which the link that confirmed
-- the change reached. The address the row already holds is not a new one, and
-- keeps its complaint.
UPDATE users
SET email = sqlc.arg('email')::text,
    password_proven_at = NULL,
    email_proven_at = NOW(),
    email_undeliverable_at = NULL,
    email_changed_at = CASE
        WHEN email = sqlc.arg('email')::text THEN email_changed_at
        ELSE NOW()
    END,
    email_complained_at = CASE
        WHEN email = sqlc.arg('email')::text THEN email_complained_at
    END
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: UpdateUserPasswordHashByID :one
-- Replaces the password on the strength of the one it replaces, so the new
-- password is exactly as proven as the old one was.
UPDATE users
SET password_hash = sqlc.arg('password_hash')
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: ResetUserPasswordHashByID :one
-- Replaces the password on the strength of a link mailed to the address, which
-- proves whoever set it holds the address, and that the address takes mail
-- again.
UPDATE users
SET password_hash = sqlc.arg('password_hash'),
    password_proven_at = NOW(),
    email_proven_at = NOW(),
    email_undeliverable_at = NULL
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: TakeOverUnverifiedUserByID :one
-- Confirms an address nobody had confirmed on the strength of a provider's
-- verified claim to it. The password goes: whoever set it never proved the
-- address was theirs, and could otherwise sign in beside its owner. So do the
-- name and the birth date they gave, which the owner could not correct, the
-- birth date least of all, since a reader sets it only while it is empty; the
-- caller passes the name the provider vouches for in place of theirs.
UPDATE users
SET name = sqlc.arg('name'),
    birth_date = NULL,
    password_hash = NULL,
    password_proven_at = NULL,
    email_verified_at = NOW(),
    email_proven_at = NOW(),
    email_undeliverable_at = NULL,
    status = CASE
        WHEN status = 'inactive' THEN 'active'
        ELSE status
    END,
    credentials_version = credentials_version + 1
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND email_verified_at IS NULL
RETURNING *;

-- name: ClaimUnprovenUserByID :one
-- Hands an account whose address nobody had confirmed, or whose password was
-- set by someone who had not proved the address, to the person who has just
-- proved it by following a link mailed to it. The name and the password are
-- replaced with theirs: whoever set the old ones never proved the address was
-- theirs, and could otherwise sign in beside its owner. No password leaves the
-- account without one, for a person who signs in through a provider.
-- Confirming the address through a sign-up's own link does not prove the
-- password, so an account in that state is handed over too.
UPDATE users
SET name = sqlc.arg('name'),
    password_hash = sqlc.narg('password_hash'),
    password_proven_at = CASE
        WHEN sqlc.narg('password_hash')::text IS NOT NULL THEN NOW()
    END,
    email_verified_at = NOW(),
    email_proven_at = NOW(),
    email_undeliverable_at = NULL,
    status = CASE
        WHEN status = 'inactive' THEN 'active'
        ELSE status
    END,
    credentials_version = credentials_version + 1
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND (
        email_verified_at IS NULL
        OR (password_hash IS NOT NULL AND password_proven_at IS NULL)
    )
RETURNING *;

-- name: DeleteUserByID :exec
-- Hard delete. Related rows go with the user wherever the foreign key cascades.
DELETE FROM users
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id');

-- name: UpdateUserNameByID :one
UPDATE users
SET name = sqlc.arg('name')
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
RETURNING *;

-- name: SetUserBirthDateByID :one
-- Written once. The IS NULL guard is what makes that true of two requests that
-- race as well as of two a reader sends in turn: the second matches no row and
-- comes back as no rows, which the caller reports as a refusal rather than as
-- a missing account.
UPDATE users
SET birth_date = sqlc.arg('birth_date')
WHERE tenant_id = sqlc.arg('tenant_id')::uuid
    AND id = sqlc.arg('id')
    AND birth_date IS NULL
RETURNING *;

-- name: GetUserNotificationSettings :one
SELECT *
FROM user_notification_settings
WHERE tenant_id = $1
    AND user_id = $2
LIMIT 1;

-- name: UpsertUserNotificationSettings :one
-- An omitted (NULL) preference cell keeps the value the row holds, so a client
-- that knows only some of the cells cannot reset the ones it does not show.
--
-- On the insert branch there is no value to keep, and an omitted cell takes
-- the same default GetNotificationSettings answers for a reader with no row.
-- The literal repeats the column default because a VALUES list has no way to
-- ask for it conditionally; TestDBNotificationPreferenceDefaultsAgreeAcrossPaths
-- is what fails when the two drift apart.
--
-- email_notifications_enabled is not written: nothing reads it, and what the
-- API still answers under that name is derived from the email cells.
INSERT INTO user_notification_settings (
    tenant_id,
    user_id,
    followed_episodes_inbox_enabled,
    followed_episodes_web_push_enabled,
    followed_episodes_mobile_push_enabled,
    followed_episodes_email_enabled,
    followed_creators_inbox_enabled,
    followed_creators_web_push_enabled,
    followed_creators_mobile_push_enabled,
    followed_creators_email_enabled,
    comments_inbox_enabled,
    comments_email_enabled,
    announcements_inbox_enabled,
    announcements_email_enabled,
    announcements_web_push_enabled,
    announcements_mobile_push_enabled,
    updated_at
)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('user_id'),
    COALESCE(sqlc.narg('followed_episodes_inbox_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_episodes_web_push_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_episodes_mobile_push_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_episodes_email_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_creators_inbox_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_creators_web_push_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_creators_mobile_push_enabled')::boolean, true),
    COALESCE(sqlc.narg('followed_creators_email_enabled')::boolean, true),
    COALESCE(sqlc.narg('comments_inbox_enabled')::boolean, true),
    COALESCE(sqlc.narg('comments_email_enabled')::boolean, true),
    COALESCE(sqlc.narg('announcements_inbox_enabled')::boolean, true),
    COALESCE(sqlc.narg('announcements_email_enabled')::boolean, true),
    COALESCE(sqlc.narg('announcements_web_push_enabled')::boolean, false),
    COALESCE(sqlc.narg('announcements_mobile_push_enabled')::boolean, false),
    NOW()
)
ON CONFLICT (user_id) DO UPDATE
SET followed_episodes_inbox_enabled = COALESCE(sqlc.narg('followed_episodes_inbox_enabled')::boolean, user_notification_settings.followed_episodes_inbox_enabled),
    followed_episodes_web_push_enabled = COALESCE(sqlc.narg('followed_episodes_web_push_enabled')::boolean, user_notification_settings.followed_episodes_web_push_enabled),
    followed_episodes_mobile_push_enabled = COALESCE(sqlc.narg('followed_episodes_mobile_push_enabled')::boolean, user_notification_settings.followed_episodes_mobile_push_enabled),
    followed_episodes_email_enabled = COALESCE(sqlc.narg('followed_episodes_email_enabled')::boolean, user_notification_settings.followed_episodes_email_enabled),
    followed_creators_inbox_enabled = COALESCE(sqlc.narg('followed_creators_inbox_enabled')::boolean, user_notification_settings.followed_creators_inbox_enabled),
    followed_creators_web_push_enabled = COALESCE(sqlc.narg('followed_creators_web_push_enabled')::boolean, user_notification_settings.followed_creators_web_push_enabled),
    followed_creators_mobile_push_enabled = COALESCE(sqlc.narg('followed_creators_mobile_push_enabled')::boolean, user_notification_settings.followed_creators_mobile_push_enabled),
    followed_creators_email_enabled = COALESCE(sqlc.narg('followed_creators_email_enabled')::boolean, user_notification_settings.followed_creators_email_enabled),
    comments_inbox_enabled = COALESCE(sqlc.narg('comments_inbox_enabled')::boolean, user_notification_settings.comments_inbox_enabled),
    comments_email_enabled = COALESCE(sqlc.narg('comments_email_enabled')::boolean, user_notification_settings.comments_email_enabled),
    announcements_inbox_enabled = COALESCE(sqlc.narg('announcements_inbox_enabled')::boolean, user_notification_settings.announcements_inbox_enabled),
    announcements_email_enabled = COALESCE(sqlc.narg('announcements_email_enabled')::boolean, user_notification_settings.announcements_email_enabled),
    announcements_web_push_enabled = COALESCE(sqlc.narg('announcements_web_push_enabled')::boolean, user_notification_settings.announcements_web_push_enabled),
    announcements_mobile_push_enabled = COALESCE(sqlc.narg('announcements_mobile_push_enabled')::boolean, user_notification_settings.announcements_mobile_push_enabled),
    updated_at = NOW()
RETURNING *;

-- name: SetUserLastLocale :exec
-- Records the locale a signed-in reader's request named, on the reader its
-- access token names while that token still signs them in: the account is
-- active, its credentials have not moved since the token was issued, and the
-- session the token holds has not been signed out of. A token issued before
-- tokens named their session passes a null session_id. A request in the locale
-- already recorded writes nothing, so a reader browsing in one language costs
-- no write per request.
UPDATE users
SET last_locale = sqlc.arg('last_locale')::text
WHERE users.tenant_id = sqlc.arg('tenant_id')
    AND users.public_id = sqlc.arg('public_id')
    AND users.status = 'active'
    AND users.credentials_version = sqlc.arg('credentials_version')
    AND users.last_locale IS DISTINCT FROM sqlc.arg('last_locale')::text
    AND NOT EXISTS (
        SELECT 1
        FROM user_signed_out_sessions signed_out
        WHERE signed_out.jti = sqlc.narg('session_id')::uuid
    );
