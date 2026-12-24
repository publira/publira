-- name: GetTenantConsoleSignInConfig :one
-- Returns no rows for a tenant that has saved nothing, which reads as no
-- console-only client registered.
SELECT *
FROM tenant_console_sign_in_config
WHERE tenant_id = sqlc.arg('tenant_id');

-- name: LockTenantConsoleSignInConfig :one
-- Reads the row for update, so the revision a save compares against, and the
-- stored secrets it carries forward, cannot change before the write.
SELECT *
FROM tenant_console_sign_in_config
WHERE tenant_id = sqlc.arg('tenant_id')
FOR UPDATE;

-- name: InsertTenantConsoleSignInConfig :one
-- No ON CONFLICT clause: an absent row leaves LockTenantConsoleSignInConfig
-- nothing to lock, so a losing racer must fail on the primary key rather than
-- overwrite the row the winner just created.
INSERT INTO tenant_console_sign_in_config (
        google_client_id,
        google_client_secret_encrypted,
        google_client_secret_hint,
        microsoft_client_id,
        microsoft_directory_id,
        microsoft_client_secret_encrypted,
        microsoft_client_secret_hint,
        tenant_id
    )
VALUES (
        sqlc.narg('google_client_id'),
        sqlc.narg('google_client_secret_encrypted'),
        sqlc.narg('google_client_secret_hint'),
        sqlc.narg('microsoft_client_id'),
        sqlc.narg('microsoft_directory_id'),
        sqlc.narg('microsoft_client_secret_encrypted'),
        sqlc.narg('microsoft_client_secret_hint'),
        sqlc.arg('tenant_id')
    )
RETURNING *;

-- name: UpdateTenantConsoleSignInConfig :one
-- Writes every value over the existing row. The revision moves with every
-- write, which is what makes a save based on an earlier read detectable.
UPDATE tenant_console_sign_in_config
SET google_client_id = sqlc.narg('google_client_id'),
    google_client_secret_encrypted = sqlc.narg('google_client_secret_encrypted'),
    google_client_secret_hint = sqlc.narg('google_client_secret_hint'),
    microsoft_client_id = sqlc.narg('microsoft_client_id'),
    microsoft_directory_id = sqlc.narg('microsoft_directory_id'),
    microsoft_client_secret_encrypted = sqlc.narg('microsoft_client_secret_encrypted'),
    microsoft_client_secret_hint = sqlc.narg('microsoft_client_secret_hint'),
    revision = revision + 1,
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
RETURNING *;
