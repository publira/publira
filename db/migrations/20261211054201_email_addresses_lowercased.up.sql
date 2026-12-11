-- Every address is stored lowercased from this release on, so the addresses
-- accounts already hold are lowercased here too. The release before matches
-- an address in any letter case, so its processes keep signing these accounts
-- in while an upgrade replaces them.
--
-- Two accounts of one tenant, or two platform operators, whose addresses
-- differ only by case would then share one address, which the unique index on
-- it refuses. The release that compared addresses exactly could leave such
-- pairs until its last process was replaced, after
-- 20261208225213_email_letter_case_collisions had moved apart the ones there
-- were, so they are moved apart first, by the same rule: the account whose
-- owner proved the address keeps it, the oldest one when that settles
-- nothing, and every other one moves to a sub-address of the same inbox
-- tagged with its own public ID, with a counter after the tag when another
-- account holds that one. That migration says why the tag is shortened rather
-- than the local part, why a quoted local part takes it inside its quotes, why
-- an email change under way follows its account, and why an account and its
-- email change requests are taken without waiting and an account held for
-- five seconds is left as it is.
--
-- An account whose address leaves no room for the + and one character of its
-- public ID, which that migration left sharing the address, moves instead to
-- its public ID at letter-case-collision.invalid, a domain RFC 6761 reserves
-- so that no inbox receives its mail: shortening the local part would name a
-- mailbox someone else may own. The address it gave up reaches the inbox of
-- the account that keeps it, so what moves is an account nobody proved the
-- address of, or the newer of two accounts of one inbox. An email change it
-- has under way follows it as it follows a tag, so the links already mailed
-- still move it to an address of its owner's choosing.
--
-- Every remaining address is then lowercased with the case mapping of the
-- builtin pg_c_utf8 collation, the one Go's strings.ToLower applies. A row
-- another transaction holds is passed over rather than waited for, as waiting
-- while holding the rows already lowercased could deadlock with a process of
-- the release before, and so is a row that would then share its address with
-- another account, which only an account left as it is above can do. Both
-- keep the address as stored, as does one the release before stores as typed
-- until its last process is replaced. The lookups still match them in any
-- case, and a later migration lowercases them (#7292).

DO $$
DECLARE
    moved record;
    lowered text;
    address_domain text;
    address_local text;
    quoted boolean;
    tag_id text;
    counter text;
    tag text;
    room integer;
    candidate text;
    attempt integer;
    busy boolean := false;
    waits integer;
BEGIN
    FOR moved IN
        SELECT 'users' AS kind, id, tenant_id, public_id, email
        FROM (
            SELECT
                id,
                tenant_id,
                public_id,
                email,
                row_number() OVER (
                    PARTITION BY tenant_id, lower(email COLLATE pg_c_utf8)
                    ORDER BY email_verified_at IS NULL, created_at, id
                ) AS rank
            FROM users
            WHERE tenant_id IS NOT NULL
        ) ranked
        WHERE rank > 1
        UNION ALL
        SELECT 'platform_users' AS kind, id, NULL::uuid AS tenant_id, public_id, email
        FROM (
            SELECT
                id,
                public_id,
                email,
                row_number() OVER (
                    PARTITION BY lower(email COLLATE pg_c_utf8)
                    ORDER BY created_at, id
                ) AS rank
            FROM platform_users
        ) ranked
        WHERE rank > 1
    LOOP
        lowered := lower(moved.email COLLATE pg_c_utf8);
        address_domain := coalesce(substring(lowered FROM '@[^@]*$'), '');
        address_local := left(lowered, length(lowered) - length(address_domain));
        quoted := length(address_local) >= 2 AND address_local LIKE '"%"';
        IF quoted THEN
            address_local := substr(address_local, 2, length(address_local) - 2);
        END IF;

        tag_id := lower(moved.public_id COLLATE pg_c_utf8);
        room := least(
            64 - octet_length(address_local),
            254 - octet_length(address_domain) - octet_length(address_local)
        ) - CASE WHEN quoted THEN 2 ELSE 0 END;
        attempt := 0;
        waits := 0;
        LOOP
            IF attempt > 1000 THEN
                RAISE EXCEPTION 'no free address left for % %', moved.kind, moved.id;
            END IF;
            counter := CASE WHEN attempt > 0 THEN '-' || attempt ELSE '' END;
            IF room >= 2 + length(counter) THEN
                tag := '+' || left(tag_id, room - 1 - length(counter)) || counter;
                candidate := CASE
                    WHEN quoted THEN '"' || address_local || tag || '"'
                    ELSE address_local || tag
                END || address_domain;
            ELSE
                candidate := tag_id || counter || '@letter-case-collision.invalid';
            END IF;

            IF moved.kind = 'users' THEN
                IF NOT EXISTS (
                    SELECT 1
                    FROM users
                    WHERE tenant_id = moved.tenant_id
                        AND canonical_email(email) = canonical_email(candidate)
                        AND lower(email COLLATE pg_c_utf8) = lower(candidate COLLATE pg_c_utf8)
                ) THEN
                    BEGIN
                        PERFORM 1 FROM users WHERE id = moved.id FOR UPDATE NOWAIT;
                        PERFORM 1 FROM user_email_change_tokens WHERE user_id = moved.id FOR UPDATE NOWAIT;
                        UPDATE users SET email = candidate WHERE id = moved.id AND email = moved.email;
                        IF FOUND THEN
                            UPDATE user_email_change_tokens
                            SET current_email = candidate
                            WHERE user_id = moved.id
                                AND completed_at IS NULL
                                AND current_email = moved.email;
                        END IF;
                        EXIT;
                    EXCEPTION
                        WHEN unique_violation THEN
                            -- Taken by a process of the release before
                            -- since the check above: try the next counter.
                            NULL;
                        WHEN lock_not_available THEN
                            busy := true;
                    END;
                END IF;
            ELSE
                IF NOT EXISTS (
                    SELECT 1
                    FROM platform_users
                    WHERE lower(email COLLATE pg_c_utf8) = lower(candidate COLLATE pg_c_utf8)
                ) THEN
                    BEGIN
                        PERFORM 1 FROM platform_users WHERE id = moved.id FOR UPDATE NOWAIT;
                        PERFORM 1 FROM platform_user_email_change_tokens WHERE platform_user_id = moved.id FOR UPDATE NOWAIT;
                        UPDATE platform_users SET email = candidate WHERE id = moved.id AND email = moved.email;
                        IF FOUND THEN
                            UPDATE platform_user_email_change_tokens
                            SET current_email = candidate
                            WHERE platform_user_id = moved.id
                                AND completed_at IS NULL
                                AND current_email = moved.email;
                        END IF;
                        EXIT;
                    EXCEPTION
                        WHEN unique_violation THEN
                            NULL;
                        WHEN lock_not_available THEN
                            busy := true;
                    END;
                END IF;
            END IF;
            IF busy THEN
                busy := false;
                waits := waits + 1;
                EXIT WHEN waits >= 100;
                PERFORM pg_sleep(0.05);
            ELSE
                attempt := attempt + 1;
            END IF;
        END LOOP;
    END LOOP;
END
$$;

-- The unique index on a reader's address is partial, so PostgreSQL does not
-- count the address as a key of users, and its rows are taken FOR NO KEY
-- UPDATE, which a row referencing the account does not hold off.
UPDATE users
SET email = lower(email COLLATE pg_c_utf8)
WHERE id IN (
    SELECT id
    FROM users AS lowered_user
    WHERE email <> lower(email COLLATE pg_c_utf8)
        AND NOT EXISTS (
            SELECT 1
            FROM users AS other
            WHERE other.tenant_id = lowered_user.tenant_id
                AND other.id <> lowered_user.id
                AND canonical_email(other.email) = canonical_email(lowered_user.email)
                AND lower(other.email COLLATE pg_c_utf8) = lower(lowered_user.email COLLATE pg_c_utf8)
        )
    FOR NO KEY UPDATE SKIP LOCKED
);

UPDATE platform_users
SET email = lower(email COLLATE pg_c_utf8)
WHERE id IN (
    SELECT id
    FROM platform_users AS lowered_operator
    WHERE email <> lower(email COLLATE pg_c_utf8)
        AND NOT EXISTS (
            SELECT 1
            FROM platform_users AS other
            WHERE other.id <> lowered_operator.id
                AND lower(other.email COLLATE pg_c_utf8) = lower(lowered_operator.email COLLATE pg_c_utf8)
        )
    FOR UPDATE SKIP LOCKED
);
