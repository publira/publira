-- name: GetPlatformUserIdentityByProviderSubject :one
SELECT *
FROM platform_user_identities
WHERE provider = sqlc.arg('provider')
    AND subject = sqlc.arg('subject');

-- name: ListPlatformUserIdentities :many
SELECT *
FROM platform_user_identities
WHERE platform_user_id = sqlc.arg('platform_user_id')
ORDER BY provider;

-- name: CreatePlatformUserIdentity :one
INSERT INTO platform_user_identities (
        id,
        platform_user_id,
        provider,
        subject,
        email_at_link
    )
VALUES (
        sqlc.arg('id'),
        sqlc.arg('platform_user_id'),
        sqlc.arg('provider'),
        sqlc.arg('subject'),
        sqlc.arg('email_at_link')
    )
RETURNING *;

-- name: DeletePlatformUserIdentity :execrows
DELETE FROM platform_user_identities
WHERE platform_user_id = sqlc.arg('platform_user_id')
    AND provider = sqlc.arg('provider');
