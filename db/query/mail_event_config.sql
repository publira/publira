-- The settings of the endpoints a mail provider reports bounces and complaints
-- to, a tenant's for its own relay and the platform's for the shared one. Only
-- internal/maileventsettings calls the ones that read a whole row: those carry
-- ciphertext.
--
-- Expected plans:
--   tenant queries -> tenant_mail_event_config_pkey
--   platform queries -> platform_mail_event_config_pkey

-- name: GetTenantMailEventConfig :one
SELECT *
FROM tenant_mail_event_config
WHERE tenant_id = sqlc.arg('tenant_id');

-- name: LockTenantMailEventConfig :one
-- Reads the row for update, so the revision a save compares against, and the
-- stored credentials it carries forward, cannot change before the write.
SELECT *
FROM tenant_mail_event_config
WHERE tenant_id = sqlc.arg('tenant_id')
FOR UPDATE;

-- name: InsertTenantMailEventConfig :one
-- No ON CONFLICT clause: an absent row leaves LockTenantMailEventConfig nothing
-- to lock, so a losing racer must fail on the primary key rather than
-- overwrite the row the winner just created.
INSERT INTO tenant_mail_event_config (
    tenant_id,
    provider,
    enabled,
    credentials_encrypted,
    credential_hints
) VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('provider'),
    sqlc.arg('enabled'),
    sqlc.arg('credentials_encrypted'),
    sqlc.arg('credential_hints')
)
RETURNING *;

-- name: UpdateTenantMailEventConfig :one
UPDATE tenant_mail_event_config
SET provider = sqlc.arg('provider'),
    enabled = sqlc.arg('enabled'),
    credentials_encrypted = sqlc.arg('credentials_encrypted'),
    credential_hints = sqlc.arg('credential_hints'),
    revision = revision + 1,
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
RETURNING *;

-- name: GetEnabledTenantMailEventProvider :one
-- The provider the worker words a mail's reference for when it goes out
-- through the tenant's own relay.
SELECT provider
FROM tenant_mail_event_config
WHERE tenant_id = sqlc.arg('tenant_id')
    AND enabled = TRUE;

-- name: GetPlatformMailEventConfig :one
SELECT *
FROM platform_mail_event_config
WHERE singleton = TRUE;

-- name: LockPlatformMailEventConfig :one
-- LockTenantMailEventConfig for the platform's row.
SELECT *
FROM platform_mail_event_config
WHERE singleton = TRUE
FOR UPDATE;

-- name: InsertPlatformMailEventConfig :one
-- InsertTenantMailEventConfig for the platform's row, and without ON CONFLICT
-- for the same reason.
INSERT INTO platform_mail_event_config (
    provider,
    enabled,
    credentials_encrypted,
    credential_hints
) VALUES (
    sqlc.arg('provider'),
    sqlc.arg('enabled'),
    sqlc.arg('credentials_encrypted'),
    sqlc.arg('credential_hints')
)
RETURNING *;

-- name: UpdatePlatformMailEventConfig :one
UPDATE platform_mail_event_config
SET provider = sqlc.arg('provider'),
    enabled = sqlc.arg('enabled'),
    credentials_encrypted = sqlc.arg('credentials_encrypted'),
    credential_hints = sqlc.arg('credential_hints'),
    revision = revision + 1,
    updated_at = NOW()
WHERE singleton = TRUE
RETURNING *;

-- name: GetEnabledPlatformMailEventProvider :one
-- GetEnabledTenantMailEventProvider for the platform's relay. It names only
-- the columns the worker's role is granted.
SELECT provider
FROM platform_mail_event_config
WHERE singleton = TRUE
    AND enabled = TRUE;
