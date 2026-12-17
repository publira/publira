-- name: CreatePlatformUserPasswordResetToken :one
INSERT INTO platform_user_password_reset_tokens (
        id,
        platform_user_id,
        token_hash,
        expires_at
    )
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: CreatePlatformUserEmailChangeToken :one
INSERT INTO platform_user_email_change_tokens (
        id,
        platform_user_id,
        current_email,
        new_email,
        current_email_token_hash,
        new_email_token_hash,
        expires_at
    )
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: DeletePlatformUserPasswordResetTokensByUserID :exec
DELETE FROM platform_user_password_reset_tokens
WHERE platform_user_id = $1
    AND completed_at IS NULL;

-- name: DeletePlatformUserEmailChangeTokensByUserID :exec
DELETE FROM platform_user_email_change_tokens
WHERE platform_user_id = $1
    AND completed_at IS NULL;

-- name: GetPlatformUserPasswordResetTokenByHash :one
SELECT *
FROM platform_user_password_reset_tokens
WHERE token_hash = $1
LIMIT 1;

-- name: GetPlatformUserEmailChangeTokenByHash :one
SELECT *,
    CASE
        WHEN current_email_token_hash = $1 THEN 'current_email'::text
        ELSE 'new_email'::text
    END AS matched_target
FROM platform_user_email_change_tokens
WHERE current_email_token_hash = $1
    OR new_email_token_hash = $1
LIMIT 1;

-- name: GetPlatformUserEmailChangeTokenByID :one
SELECT *
FROM platform_user_email_change_tokens
WHERE id = $1
LIMIT 1;

-- name: LockPlatformUserEmailChangeToken :one
-- Holds the change request for the rest of the transaction that completes it.
-- The purge of expired requests then either deleted it first, which this finds,
-- or skips it until the notice the completion writes keeps it.
SELECT id,
    expires_at,
    completed_at
FROM platform_user_email_change_tokens
WHERE id = $1
FOR UPDATE;

-- name: ClaimPlatformUserPasswordResetToken :execrows
-- Spends the link: no row affected means another request already spent it.
UPDATE platform_user_password_reset_tokens
SET completed_at = NOW()
WHERE id = $1
    AND completed_at IS NULL;

-- name: MarkPlatformUserEmailChangeCurrentEmailConfirmed :exec
UPDATE platform_user_email_change_tokens
SET current_email_confirmed_at = COALESCE(current_email_confirmed_at, NOW())
WHERE id = $1;

-- name: MarkPlatformUserEmailChangeNewEmailConfirmed :exec
UPDATE platform_user_email_change_tokens
SET new_email_confirmed_at = COALESCE(new_email_confirmed_at, NOW())
WHERE id = $1;

-- name: MarkPlatformUserEmailChangeCompleted :exec
UPDATE platform_user_email_change_tokens
SET completed_at = COALESCE(completed_at, NOW())
WHERE id = $1;

-- name: LockPlatformUserPasswordReset :exec
-- Serializes the password reset requests for one operator for the rest of the
-- transaction, so two of them cannot each leave a live link behind.
SELECT pg_advisory_xact_lock(hashtextextended('platform_password_reset:' || sqlc.arg('platform_user_id')::uuid::text, 0));
