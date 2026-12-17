-- Admin MFA. Every statement is keyed by user_id alone: the row-level
-- security policies on these tables already confine them to the tenant the
-- connection is scoped to.

-- name: GetUserMfaTotpByUserID :one
SELECT *
FROM user_mfa_totp
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id');

-- name: UpsertUserMfaTotpSecret :one
-- Starting enrollment replaces whatever unconfirmed secret was there.
INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted)
VALUES ($1, $2, $3)
ON CONFLICT (user_id) DO UPDATE
SET secret_encrypted = EXCLUDED.secret_encrypted,
    enabled_at = NULL,
    last_verified_step = NULL,
    updated_at = now()
RETURNING *;

-- name: EnableUserMfaTotp :execrows
-- last_verified_step is left alone: the code that confirmed the enrollment
-- was accepted through the same path a login code is, which stored it.
--
-- The enabled_at predicate is the claim on the enrollment: two confirmations
-- accepting different codes of the window both read the row unconfirmed, and
-- Postgres re-evaluates this WHERE against the row the first one committed, so
-- the second updates nothing. Affecting no row is therefore an enrollment
-- another request has already confirmed.
UPDATE user_mfa_totp
SET enabled_at = now(),
    updated_at = now()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
  AND enabled_at IS NULL;

-- name: MarkUserMfaTotpVerified :execrows
-- The step predicate is the replay check, not a repeat of one already made in
-- Go: two requests carrying the same code can both read the old step before
-- either writes. Postgres re-evaluates this WHERE against the row the first
-- one committed, so the second updates nothing and its caller refuses the
-- code. Affecting no row is therefore a reused code, not a missing account.
UPDATE user_mfa_totp
SET last_verified_step = sqlc.arg('last_verified_step'),
    updated_at = now()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
    AND (
        last_verified_step IS NULL
        OR last_verified_step < sqlc.arg('last_verified_step')
    );

-- name: DeleteUserMfaTotpByUserID :exec
DELETE FROM user_mfa_totp
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id');

-- name: DeleteUnconfirmedUserMfaTotp :exec
-- A confirmed authenticator is a factor and stays; an unconfirmed one is only
-- an enrollment someone started.
DELETE FROM user_mfa_totp
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
  AND enabled_at IS NULL;

-- name: CreateUserMfaRecoveryCode :exec
INSERT INTO user_mfa_recovery_codes (id, tenant_id, user_id, code_hash)
VALUES ($1, $2, $3, $4);

-- name: ListUnusedUserMfaRecoveryCodes :many
SELECT id, code_hash
FROM user_mfa_recovery_codes
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
    AND used_at IS NULL
ORDER BY created_at, id;

-- name: CountUnusedUserMfaRecoveryCodes :one
SELECT count(*)
FROM user_mfa_recovery_codes
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
    AND used_at IS NULL;

-- name: MarkUserMfaRecoveryCodeUsed :execrows
UPDATE user_mfa_recovery_codes
SET used_at = now()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND used_at IS NULL;

-- name: DeleteUserMfaRecoveryCodesByUserID :exec
DELETE FROM user_mfa_recovery_codes
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id');

-- name: MarkUserMfaChallengeUsed :execrows
-- The INSERT is the claim on the challenge rather than a lookup followed by
-- one: two requests presenting the same token both find it unspent, and only
-- the one whose row lands may exchange it. Affecting no row is therefore a
-- challenge that has already bought a session.
INSERT INTO user_mfa_used_challenges (jti, tenant_id, user_id, expires_at)
VALUES ($1, $2, $3, $4)
ON CONFLICT (jti) DO NOTHING;

-- name: UserMfaChallengeUsed :one
-- Only a look before a code is spent on the challenge, so that a code is not
-- used up on a sign-in that can no longer finish. It decides nothing:
-- MarkUserMfaChallengeUsed is still the claim.
SELECT EXISTS (
    SELECT 1
    FROM user_mfa_used_challenges
    WHERE jti = sqlc.arg('jti')
        AND tenant_id = sqlc.arg('tenant_id')
        AND user_id = sqlc.arg('user_id')
);

-- name: GetUserMfaLockout :one
SELECT *
FROM user_mfa_lockouts
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id');

-- name: RecordUserMfaFailure :one
-- One refused code or assertion, whichever second factor it was for.
-- Reaching the threshold starts the lock and puts the counter back to zero,
-- so the attempt after a lock expires is not immediately the fifth again.
INSERT INTO user_mfa_lockouts AS l (user_id, tenant_id, failed_attempts, locked_until)
VALUES (
        sqlc.arg('user_id'),
        sqlc.arg('tenant_id'),
        CASE
            WHEN 1 >= sqlc.arg('max_failed_attempts')::int THEN 0
            ELSE 1
        END,
        CASE
            WHEN 1 >= sqlc.arg('max_failed_attempts')::int THEN sqlc.arg('locked_until')::timestamptz
        END
    ) ON CONFLICT (user_id) DO UPDATE
SET failed_attempts = CASE
        WHEN l.failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN 0
        ELSE l.failed_attempts + 1
    END,
    locked_until = CASE
        WHEN l.failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN sqlc.arg('locked_until')::timestamptz
        ELSE l.locked_until
    END,
    updated_at = now()
RETURNING *;

-- name: ReserveUserMfaAttempt :one
-- Counts one attempt at a code before the code is checked, unless the account
-- is locked, so that the read of the lock and the count are one statement.
-- Two statements would let every request that read the lock before the fifth
-- failure committed go on to have its code checked. The conflicting row is
-- locked and this WHERE is evaluated against the version the last request
-- committed, so no more than the limit can pass it before the lock starts.
-- Returning no row is therefore a locked account. A code that checks out is
-- forgotten again through ResetUserMfaFailures; one that does not has been
-- counted here already. The counter and the lock move as RecordUserMfaFailure
-- moves them.
INSERT INTO user_mfa_lockouts AS l (user_id, tenant_id, failed_attempts, locked_until)
VALUES (
        sqlc.arg('user_id'),
        sqlc.arg('tenant_id'),
        CASE
            WHEN 1 >= sqlc.arg('max_failed_attempts')::int THEN 0
            ELSE 1
        END,
        CASE
            WHEN 1 >= sqlc.arg('max_failed_attempts')::int THEN sqlc.arg('locked_until')::timestamptz
        END
    ) ON CONFLICT (user_id) DO UPDATE
SET failed_attempts = CASE
        WHEN l.failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN 0
        ELSE l.failed_attempts + 1
    END,
    locked_until = CASE
        WHEN l.failed_attempts + 1 >= sqlc.arg('max_failed_attempts')::int THEN sqlc.arg('locked_until')::timestamptz
        ELSE l.locked_until
    END,
    updated_at = now()
WHERE l.locked_until IS NULL
    OR l.locked_until <= sqlc.arg('now')::timestamptz
RETURNING *;

-- name: ResetUserMfaFailures :exec
-- A second factor that checked out clears the count, and so does starting an
-- enrollment, so a stalled attempt never blocks the next one.
DELETE FROM user_mfa_lockouts
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id');

-- name: LockUserMfaFactors :exec
-- Serialises, for the rest of the transaction, every change to an account's
-- second factors and to the recovery codes that stand in for them. Whether a
-- change issues codes or deletes them depends on what else the account holds,
-- and a concurrent change to that is invisible until it commits: a passkey
-- registered while the last other factor is being removed would count the
-- codes that removal is about to delete, and be left with none. No single row
-- covers both factor tables and the codes, and the first factor has no row to
-- lock yet, so the lock is taken on the account's identity instead.
SELECT pg_advisory_xact_lock(
    hashtextextended('user_mfa_factors:' || sqlc.arg('user_id')::uuid::text, 0)
);
