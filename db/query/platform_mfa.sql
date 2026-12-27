-- Platform operator MFA. The statements mirror the tenant staff's in mfa.sql,
-- keyed by platform_user_id instead of a tenant's user_id, except in where the
-- refused attempts and the lock are kept: on the authenticator's row in
-- platform_user_mfa_totp, since an operator has no other factor to count
-- toward them, and not in a table of their own as user_mfa_lockouts is.
-- Deleting the authenticator therefore deletes the lock with it.

-- name: GetPlatformUserMfaTotp :one
SELECT *
FROM platform_user_mfa_totp
WHERE platform_user_id = $1;

-- name: UpsertPlatformUserMfaTotpSecret :one
-- Starting enrollment replaces whatever unconfirmed secret was there.
INSERT INTO platform_user_mfa_totp (platform_user_id, secret_encrypted)
VALUES ($1, $2)
ON CONFLICT (platform_user_id) DO UPDATE
SET secret_encrypted = EXCLUDED.secret_encrypted,
    enabled_at = NULL,
    last_verified_step = NULL,
    updated_at = now()
RETURNING *;

-- name: EnablePlatformUserMfaTotp :execrows
-- last_verified_step is left alone: the code that confirmed the enrollment
-- was accepted through the same path a sign-in code is, which stored it.
--
-- The enabled_at predicate is the claim on the enrollment: two confirmations
-- accepting different codes of the window both read the row unconfirmed, and
-- Postgres re-evaluates this WHERE against the row the first one committed, so
-- the second updates nothing. Affecting no row is therefore an enrollment
-- another request has already confirmed.
UPDATE platform_user_mfa_totp
SET enabled_at = now(),
    updated_at = now()
WHERE platform_user_id = $1
  AND enabled_at IS NULL;

-- name: MarkPlatformUserMfaTotpVerified :execrows
-- The step predicate is the replay check: two requests carrying the same code
-- can both read the old step before either writes, and Postgres re-evaluates
-- this WHERE against the row the first one committed, so the second updates
-- nothing. Affecting no row is therefore a reused code, not a missing operator.
UPDATE platform_user_mfa_totp
SET last_verified_step = sqlc.arg('last_verified_step'),
    updated_at = now()
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND (
        last_verified_step IS NULL
        OR last_verified_step < sqlc.arg('last_verified_step')
    );

-- name: ResetPlatformUserMfaTotpFailures :exec
-- A second factor that checked out clears the count, and so does starting an
-- enrollment, so a stalled attempt never blocks the next one. No other
-- statement clears it while the authenticator stays.
UPDATE platform_user_mfa_totp
SET failed_attempts = 0,
    locked_until = NULL,
    updated_at = now()
WHERE platform_user_id = $1;

-- name: RecordPlatformUserMfaTotpFailure :one
-- Reaching the threshold starts the lock and puts the counter back to zero,
-- so the attempt after a lock expires is not immediately the fifth again.
UPDATE platform_user_mfa_totp
SET failed_attempts = CASE
        WHEN failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN 0
        ELSE failed_attempts + 1
    END,
    locked_until = CASE
        WHEN failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN sqlc.arg('locked_until')::timestamptz
        ELSE locked_until
    END,
    updated_at = now()
WHERE platform_user_id = sqlc.arg('platform_user_id')
RETURNING *;

-- name: ReservePlatformUserMfaTotpAttempt :one
-- Counts one attempt at a code before the code is checked, unless the
-- operator is locked, as ReserveUserMfaAttempt does for tenant staff: the
-- read of the lock and the count are one statement, so no more than the limit
-- can pass it before the lock starts. Returning no row is a locked operator,
-- or one without an authenticator to count on.
UPDATE platform_user_mfa_totp
SET failed_attempts = CASE
        WHEN failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN 0
        ELSE failed_attempts + 1
    END,
    locked_until = CASE
        WHEN failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN sqlc.arg('locked_until')::timestamptz
        ELSE locked_until
    END,
    updated_at = now()
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND (
        locked_until IS NULL
        OR locked_until <= sqlc.arg('now')::timestamptz
    )
RETURNING *;

-- name: DeletePlatformUserMfaTotp :exec
DELETE FROM platform_user_mfa_totp
WHERE platform_user_id = $1;

-- name: CreatePlatformUserMfaRecoveryCode :exec
INSERT INTO platform_user_mfa_recovery_codes (id, platform_user_id, code_hash)
VALUES ($1, $2, $3);

-- name: ListUnusedPlatformUserMfaRecoveryCodes :many
SELECT id, code_hash
FROM platform_user_mfa_recovery_codes
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND used_at IS NULL
ORDER BY created_at, id;

-- name: CountUnusedPlatformUserMfaRecoveryCodes :one
SELECT count(*)
FROM platform_user_mfa_recovery_codes
WHERE platform_user_id = $1
    AND used_at IS NULL;

-- name: MarkPlatformUserMfaRecoveryCodeUsed :execrows
UPDATE platform_user_mfa_recovery_codes
SET used_at = now()
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND id = sqlc.arg('id')
    AND used_at IS NULL;

-- name: DeletePlatformUserMfaRecoveryCodes :exec
DELETE FROM platform_user_mfa_recovery_codes
WHERE platform_user_id = $1;

-- name: MarkPlatformUserMfaChallengeUsed :execrows
-- The INSERT is the claim on the challenge rather than a lookup followed by
-- one: two requests presenting the same token both find it unspent, and only
-- the one whose row lands may exchange it. Affecting no row is therefore a
-- challenge that has already bought a session.
INSERT INTO platform_user_mfa_used_challenges (jti, platform_user_id, expires_at)
VALUES ($1, $2, $3)
ON CONFLICT (jti) DO NOTHING;

-- name: PlatformUserMfaChallengeUsed :one
-- Only a look before a code is spent on the challenge, as
-- UserMfaChallengeUsed is for tenant staff and readers.
SELECT EXISTS (
    SELECT 1
    FROM platform_user_mfa_used_challenges
    WHERE jti = sqlc.arg('jti')
        AND platform_user_id = sqlc.arg('platform_user_id')
);

-- name: LockPlatformUserMfaFactors :exec
-- Serialises, for the rest of the transaction, every change to an operator's
-- authenticator and to the recovery codes that stand in for it, as
-- LockUserMfaFactors does for tenant staff: a regeneration that checked the
-- authenticator is still there would otherwise hand out codes a concurrent
-- removal has just left with nothing to stand in for. The authenticator has no
-- row to lock before it is enrolled, so the lock is taken on the operator's
-- identity instead.
SELECT pg_advisory_xact_lock(
    hashtextextended('platform_user_mfa_factors:' || sqlc.arg('platform_user_id')::uuid::text, 0)
);
