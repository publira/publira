-- Addresses are stored lowercased, the form emailaddress.Normalize in the
-- server answers, and an account signs in with its address in any letter case.
-- Before that, a reader's sign-up and the platform's first operator stored the
-- address as typed while every other path lowercased it, so the rows already
-- there are brought into the one form here. The case mapping is the builtin
-- pg_c_utf8 collation's, which is the one Go's strings.ToLower applies.
--
-- Two accounts of one tenant, or two platform operators, whose addresses differ
-- only by case cannot both keep the address, since it now names one account
-- however it is typed. The account whose owner proved the address keeps it,
-- the oldest one when that settles nothing, and every other one is moved to a
-- sub-address of the same inbox tagged with its own public ID, as in
-- john+4fz9kq2mtw7b@example.com: an address no other account holds, which
-- signs in to that account and which mail still reaches at a provider that
-- delivers tags. The local part is shortened when the tag would take the
-- address past the 255 characters the column holds.
--
-- Rows with no tenant are left out of the comparison, as they are out of
-- idx_users_tenant_id_email, and are only lowercased.

UPDATE users u
SET email = left(ranked.local_part, greatest(0, 255 - length(ranked.domain) - length(ranked.tag)))
    || ranked.tag
    || ranked.domain
FROM (
    SELECT
        id,
        left(lowered, length(lowered) - length(domain)) AS local_part,
        domain,
        '+' || lower(public_id COLLATE pg_c_utf8) AS tag,
        row_number() OVER (
            PARTITION BY tenant_id, lowered
            ORDER BY email_verified_at IS NULL, created_at, id
        ) AS rank
    FROM (
        SELECT
            id,
            tenant_id,
            public_id,
            email_verified_at,
            created_at,
            lower(email COLLATE pg_c_utf8) AS lowered,
            coalesce(substring(lower(email COLLATE pg_c_utf8) FROM '@[^@]*$'), '') AS domain
        FROM users
        WHERE tenant_id IS NOT NULL
    ) addresses
) ranked
WHERE u.id = ranked.id
    AND ranked.rank > 1;

UPDATE users
SET email = lower(email COLLATE pg_c_utf8)
WHERE email <> lower(email COLLATE pg_c_utf8);

UPDATE platform_users p
SET email = left(ranked.local_part, greatest(0, 255 - length(ranked.domain) - length(ranked.tag)))
    || ranked.tag
    || ranked.domain
FROM (
    SELECT
        id,
        left(lowered, length(lowered) - length(domain)) AS local_part,
        domain,
        '+' || lower(public_id COLLATE pg_c_utf8) AS tag,
        row_number() OVER (
            PARTITION BY lowered
            ORDER BY created_at, id
        ) AS rank
    FROM (
        SELECT
            id,
            public_id,
            created_at,
            lower(email COLLATE pg_c_utf8) AS lowered,
            coalesce(substring(lower(email COLLATE pg_c_utf8) FROM '@[^@]*$'), '') AS domain
        FROM platform_users
    ) addresses
) ranked
WHERE p.id = ranked.id
    AND ranked.rank > 1;

UPDATE platform_users
SET email = lower(email COLLATE pg_c_utf8)
WHERE email <> lower(email COLLATE pg_c_utf8);
