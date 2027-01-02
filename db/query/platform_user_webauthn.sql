-- Platform operator passkeys: the WebAuthn credentials and ceremonies of the
-- Platform Console. The statements mirror the tenant side's in
-- user_webauthn_credential.sql and user_webauthn_ceremony.sql, which say why
-- each is shaped as it is, keyed by platform_user_id instead of a tenant's
-- user_id.

-- name: CreatePlatformUserWebauthnCredential :one
INSERT INTO platform_user_webauthn_credentials (
        id,
        public_id,
        platform_user_id,
        rp_id,
        credential_id,
        public_key,
        sign_count,
        aaguid,
        transports,
        backup_eligible,
        backed_up,
        name
    )
VALUES (
        sqlc.arg('id'),
        sqlc.arg('public_id'),
        sqlc.arg('platform_user_id'),
        sqlc.arg('rp_id'),
        sqlc.arg('credential_id'),
        sqlc.arg('public_key'),
        sqlc.arg('sign_count'),
        sqlc.arg('aaguid'),
        sqlc.arg('transports')::text[],
        sqlc.arg('backup_eligible'),
        sqlc.arg('backed_up'),
        sqlc.arg('name')
    )
RETURNING *;

-- name: ListPlatformUserWebauthnCredentialsForRPID :many
SELECT *
FROM platform_user_webauthn_credentials
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND rp_id = sqlc.arg('rp_id')
ORDER BY created_at,
    id;

-- name: CountPlatformUserWebauthnCredentialsForRPID :one
SELECT count(*)
FROM platform_user_webauthn_credentials
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND rp_id = sqlc.arg('rp_id');

-- name: CountPlatformUserWebauthnCredentials :one
-- Every RP ID. A passkey registered while the Platform Console was served on
-- another host is no factor now, but becomes one again if the console moves
-- back, and the recovery codes have to still be there when it does.
SELECT count(*)
FROM platform_user_webauthn_credentials
WHERE platform_user_id = sqlc.arg('platform_user_id');

-- name: GetPlatformUserWebauthnCredentialForSignIn :one
-- The credential a discoverable assertion names, before any operator is known.
SELECT *
FROM platform_user_webauthn_credentials
WHERE credential_id = sqlc.arg('credential_id')
    AND rp_id = sqlc.arg('rp_id');

-- name: GetPlatformUserWebauthnCredentialByPublicID :one
SELECT *
FROM platform_user_webauthn_credentials
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND rp_id = sqlc.arg('rp_id')
    AND public_id = sqlc.arg('public_id');

-- name: MarkPlatformUserWebauthnCredentialUsed :execrows
-- Affecting no row is a counter that did not move forward: the predicate is
-- the clone check between two assertions that both read the older counter.
UPDATE platform_user_webauthn_credentials
SET sign_count = sqlc.arg('sign_count'),
    backed_up = sqlc.arg('backed_up'),
    last_used_at = now()
WHERE id = sqlc.arg('id')
    AND (
        sign_count < sqlc.arg('sign_count')
        OR (
            sign_count = 0
            AND sqlc.arg('sign_count') = 0
        )
    );

-- name: EnablePlatformUserWebauthnCredentialSignIn :execrows
-- Lets a passkey sign its operator in alone, for a request that has the
-- password proven as well, for as long as the operator stays at the
-- credentials_version the password was proven at.
UPDATE platform_user_webauthn_credentials
SET sign_in_credentials_version = sqlc.arg('credentials_version')::integer
WHERE id = sqlc.arg('id')
    AND sign_in_credentials_version IS DISTINCT FROM sqlc.arg('credentials_version')::integer;

-- name: RenamePlatformUserWebauthnCredential :one
UPDATE platform_user_webauthn_credentials
SET name = sqlc.arg('name')
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: DeletePlatformUserWebauthnCredential :execrows
DELETE FROM platform_user_webauthn_credentials
WHERE id = sqlc.arg('id');

-- name: DeletePlatformUserWebauthnCredentials :execrows
-- Every RP ID, not only the one the Platform Console is served on now: a
-- passkey registered on another host would sign its operator in again once the
-- console moved back.
DELETE FROM platform_user_webauthn_credentials
WHERE platform_user_id = sqlc.arg('platform_user_id');

-- name: LockPlatformUserWebauthnCeremonies :exec
-- Serialises the begins of one operator's ceremonies of one kind for the rest
-- of the transaction, so StartPlatformUserWebauthnCeremony counts the ones
-- there are.
SELECT pg_advisory_xact_lock(
    hashtextextended(
        'platform_user_webauthn_ceremonies:' || sqlc.arg('platform_user_id')::uuid::text || ':' || sqlc.arg('ceremony')::text,
        0
    )
);

-- name: StartPlatformUserWebauthnCeremony :exec
-- Beginning a ceremony drops the operator's expired ones of the same kind and
-- all but the newest that, with this one, make up max_open. The caller holds
-- LockPlatformUserWebauthnCeremonies.
WITH abandoned AS (
    DELETE FROM platform_user_webauthn_ceremonies
    WHERE platform_user_webauthn_ceremonies.platform_user_id = sqlc.arg('platform_user_id')::uuid
        AND platform_user_webauthn_ceremonies.ceremony = sqlc.arg('ceremony')
        AND (
            platform_user_webauthn_ceremonies.expires_at < now()
            OR platform_user_webauthn_ceremonies.challenge IN (
                SELECT c.challenge
                FROM platform_user_webauthn_ceremonies c
                WHERE c.platform_user_id = sqlc.arg('platform_user_id')::uuid
                    AND c.ceremony = sqlc.arg('ceremony')
                ORDER BY c.created_at DESC,
                    c.challenge
                OFFSET sqlc.arg('max_open')::int - 1
            )
        )
)
INSERT INTO platform_user_webauthn_ceremonies (
        challenge,
        platform_user_id,
        ceremony,
        rp_id,
        expires_at
    )
VALUES (
        sqlc.arg('challenge'),
        sqlc.arg('platform_user_id')::uuid,
        sqlc.arg('ceremony'),
        sqlc.arg('rp_id'),
        sqlc.arg('expires_at')
    );

-- name: SpendPlatformUserWebauthnCeremony :one
-- The DELETE is the claim on the ceremony: only the finish whose delete returns
-- the row may verify against it, and a refused response has spent it too.
DELETE FROM platform_user_webauthn_ceremonies
WHERE challenge = sqlc.arg('challenge')
    AND platform_user_id = sqlc.arg('platform_user_id')::uuid
    AND ceremony = sqlc.arg('ceremony')
RETURNING *;

-- name: LockPlatformSignInCeremonies :exec
-- Serialises the begins of the sign-ins one origin makes to the Platform
-- Console for the rest of the transaction.
SELECT pg_advisory_xact_lock(
    hashtextextended(
        'platform_sign_in_ceremonies:' || encode(sqlc.arg('source_digest')::bytea, 'hex'),
        0
    )
);

-- name: StartPlatformSignInCeremony :exec
-- A sign-in with a passkey alone names no operator when it begins, so what
-- bounds the rows a caller who keeps calling the begin can leave is the origin
-- it calls from: beginning one drops all but the newest that, with this one,
-- make up max_open of the ceremonies source_digest names, and every sign-in
-- that expired unfinished. The caller holds LockPlatformSignInCeremonies.
WITH abandoned AS (
    DELETE FROM platform_user_webauthn_ceremonies
    WHERE platform_user_webauthn_ceremonies.platform_user_id IS NULL
        AND (
            platform_user_webauthn_ceremonies.expires_at < now()
            OR platform_user_webauthn_ceremonies.challenge IN (
                SELECT c.challenge
                FROM platform_user_webauthn_ceremonies c
                WHERE c.platform_user_id IS NULL
                    AND c.source_digest = sqlc.arg('source_digest')
                ORDER BY c.created_at DESC,
                    c.challenge
                OFFSET sqlc.arg('max_open')::int - 1
            )
        )
)
INSERT INTO platform_user_webauthn_ceremonies (
        challenge,
        platform_user_id,
        ceremony,
        rp_id,
        expires_at,
        source_digest
    )
VALUES (
        sqlc.arg('challenge'),
        NULL,
        'authentication',
        sqlc.arg('rp_id'),
        sqlc.arg('expires_at'),
        sqlc.arg('source_digest')
    );

-- name: SpendPlatformSignInCeremony :one
DELETE FROM platform_user_webauthn_ceremonies
WHERE challenge = sqlc.arg('challenge')
    AND platform_user_id IS NULL
    AND ceremony = 'authentication'
RETURNING *;
