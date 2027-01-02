-- name: GetPlatformSignInConfig :one
-- Returns no rows while nothing is saved, which reads as no client registered.
SELECT *
FROM platform_sign_in_config
WHERE singleton = TRUE;

-- name: LockPlatformSignInConfig :one
-- Reads the row for update, so the revision a save compares against, and the
-- stored secrets it carries forward, cannot change before the write.
SELECT *
FROM platform_sign_in_config
WHERE singleton = TRUE
FOR UPDATE;

-- name: InsertPlatformSignInConfig :one
-- No ON CONFLICT clause: an absent row leaves LockPlatformSignInConfig nothing
-- to lock, so a losing racer must fail on the primary key rather than
-- overwrite the row the winner just created.
INSERT INTO platform_sign_in_config (
        google_client_id,
        google_client_secret_encrypted,
        google_client_secret_hint,
        microsoft_client_id,
        microsoft_directory_id,
        microsoft_client_secret_encrypted,
        microsoft_client_secret_hint,
        password_sign_in_disabled,
        provider_mfa_accepted
    )
VALUES (
        sqlc.narg('google_client_id'),
        sqlc.narg('google_client_secret_encrypted'),
        sqlc.narg('google_client_secret_hint'),
        sqlc.narg('microsoft_client_id'),
        sqlc.narg('microsoft_directory_id'),
        sqlc.narg('microsoft_client_secret_encrypted'),
        sqlc.narg('microsoft_client_secret_hint'),
        sqlc.arg('password_sign_in_disabled'),
        sqlc.arg('provider_mfa_accepted')
    )
RETURNING *;

-- name: UpdatePlatformSignInConfig :one
-- Writes every value over the existing row. The revision moves with every
-- write, which is what makes a save based on an earlier read detectable.
UPDATE platform_sign_in_config
SET google_client_id = sqlc.narg('google_client_id'),
    google_client_secret_encrypted = sqlc.narg('google_client_secret_encrypted'),
    google_client_secret_hint = sqlc.narg('google_client_secret_hint'),
    microsoft_client_id = sqlc.narg('microsoft_client_id'),
    microsoft_directory_id = sqlc.narg('microsoft_directory_id'),
    microsoft_client_secret_encrypted = sqlc.narg('microsoft_client_secret_encrypted'),
    microsoft_client_secret_hint = sqlc.narg('microsoft_client_secret_hint'),
    password_sign_in_disabled = sqlc.arg('password_sign_in_disabled'),
    provider_mfa_accepted = sqlc.arg('provider_mfa_accepted'),
    revision = revision + 1,
    updated_at = NOW()
WHERE singleton = TRUE
RETURNING *;

-- name: SpendPlatformSignInNonce :execrows
-- Records a nonce as spent until the verifier stops accepting the token it
-- came with. No row is inserted when the nonce was spent already, which is a
-- replay. The expired nonces are dropped in the same statement, so the table
-- holds only what can still be replayed.
WITH expired AS (
    DELETE FROM platform_sign_in_nonces
    WHERE platform_sign_in_nonces.expires_at < NOW()
)
INSERT INTO platform_sign_in_nonces (nonce_hash, expires_at)
VALUES (sqlc.arg('nonce_hash'), sqlc.arg('expires_at')) ON CONFLICT (nonce_hash) DO NOTHING;
