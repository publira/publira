-- name: GetPlatformSMTPConfig :one
SELECT *
FROM platform_smtp_config
WHERE singleton = TRUE
LIMIT 1;

-- name: GetPlatformSMTPFromAddress :one
-- Reads the one column the tenant console may see of the platform relay, the
-- address a tenant without its own SMTP settings is mailed from.
SELECT from_address
FROM platform_smtp_config
WHERE singleton = TRUE
LIMIT 1;

-- name: LockPlatformSMTPConfig :one
-- Reads the row for update, so the revision a save compares against, and the
-- stored password it carries forward, cannot change before the write.
SELECT *
FROM platform_smtp_config
WHERE singleton = TRUE
FOR UPDATE;

-- name: InsertPlatformSMTPConfig :one
-- No ON CONFLICT clause: an absent row leaves LockPlatformSMTPConfig nothing
-- to lock, so a losing racer must fail on the primary key rather than
-- overwrite the row the winner just created.
INSERT INTO platform_smtp_config (
        singleton,
        host,
        port,
        username,
        password_encrypted,
        encryption,
        from_address,
        reply_to,
        updated_at
    )
VALUES (TRUE, $1, $2, $3, $4, $5, $6, $7, NOW())
RETURNING *;

-- name: UpdatePlatformSMTPConfig :one
-- Writes every value over the existing row. The revision moves with every
-- write, which is what makes a save based on an earlier read detectable.
UPDATE platform_smtp_config
SET host = $1,
    port = $2,
    username = $3,
    password_encrypted = $4,
    encryption = $5,
    from_address = $6,
    reply_to = $7,
    revision = revision + 1,
    updated_at = NOW()
WHERE singleton = TRUE
RETURNING *;

-- name: GetTenantSMTPConfigByTenantID :one
SELECT *
FROM tenant_smtp_config
WHERE tenant_id = $1
LIMIT 1;

-- name: LockTenantSMTPConfig :one
-- Reads the row for update, so the revision a save compares against, and the
-- stored password it carries forward, cannot change before the write.
SELECT *
FROM tenant_smtp_config
WHERE tenant_id = sqlc.arg('tenant_id')
FOR UPDATE;

-- name: InsertTenantSMTPConfig :one
-- No ON CONFLICT clause: an absent row leaves LockTenantSMTPConfig nothing to
-- lock, so a losing racer must fail on the primary key rather than overwrite
-- the row the winner just created.
INSERT INTO tenant_smtp_config (
        tenant_id,
        smtp_override_enabled,
        host,
        port,
        username,
        password_encrypted,
        encryption,
        from_name,
        from_address,
        reply_to,
        updated_at
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('smtp_override_enabled'),
        sqlc.arg('host'),
        sqlc.arg('port'),
        sqlc.arg('username'),
        sqlc.arg('password_encrypted'),
        sqlc.arg('encryption'),
        sqlc.arg('from_name'),
        sqlc.arg('from_address'),
        sqlc.arg('reply_to'),
        NOW()
    )
RETURNING *;

-- name: UpdateTenantSMTPConfig :one
-- Writes every value over the existing row. The revision moves with every
-- write, which is what makes a save based on an earlier read detectable.
UPDATE tenant_smtp_config
SET smtp_override_enabled = sqlc.arg('smtp_override_enabled'),
    host = sqlc.arg('host'),
    port = sqlc.arg('port'),
    username = sqlc.arg('username'),
    password_encrypted = sqlc.arg('password_encrypted'),
    encryption = sqlc.arg('encryption'),
    from_name = sqlc.arg('from_name'),
    from_address = sqlc.arg('from_address'),
    reply_to = sqlc.arg('reply_to'),
    revision = revision + 1,
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
RETURNING *;
