-- The server now matches an address in any letter case, so two accounts of one
-- tenant, or two platform operators, whose addresses differ only by case
-- cannot both keep the address: it names one account however it is typed. The
-- account whose owner proved the address keeps it, the oldest one when that
-- settles nothing, and every other one is moved to a sub-address of the same
-- inbox tagged with its own public ID, as in john+4fz9kq2mtw7b@example.com,
-- which signs in to that account and which mail still reaches at a provider
-- that delivers tags. The case mapping is the builtin pg_c_utf8 collation's,
-- which is the one Go's strings.ToLower applies.
--
-- A public ID does not reserve the address made from it, so a replacement
-- that another account already holds, in any case, takes a counter after the
-- tag (john+4fz9kq2mtw7b-1@example.com), and so does one that a process of
-- the release before takes while this runs. A quoted local part takes the tag
-- inside its quotes, where the result is still an address mail can be sent
-- to. The local part is never shortened, as a shorter one names another
-- mailbox: when the tag would take the local part past the 64 octets SMTP
-- carries in one, or the address past the 254 it carries in all, the public
-- ID in it is shortened instead, and an account whose address leaves no room
-- for the + and one character of its public ID beside the counter keeps its
-- address as stored, sharing it as the release before can still leave two
-- accounts sharing one, as described below.
--
-- An email change the account has under way names the address it changes
-- from, and its confirmation refuses one the account no longer holds, so a
-- change not yet completed takes the account's new address as the one it
-- changes from, and carries on.
--
-- The server locks an account and its email change requests in either order:
-- the request before the account when it confirms a change, and the account
-- before its requests when it starts one. This therefore takes both without
-- waiting, and tries the same address again shortly when either is held, as
-- waiting while holding one could deadlock with a process of either release.
-- An account still held after five seconds is left as it is: what holds it
-- can be a confirmation waiting for an address this gave another account,
-- which stays taken until this commits.
--
-- Every other row keeps the case it was stored in. The release before matches
-- an address only as stored, and its processes keep serving until an upgrade
-- replaces them, so lowercasing those rows here would lock their owners out of
-- every process of that release.
--
-- The release before also keeps changing addresses while this runs, so a row
-- whose address has changed since it was read here is left as it now is
-- rather than overwritten with a tag made from the address it gave up. Until
-- its last process is replaced, that release can still leave two accounts
-- holding one address in two cases, this way or through a sign-up or an email
-- change, since it compares addresses only as stored. The lookups then name
-- the account spelled exactly as typed, and the migration that lowercases
-- every address (#7109) moves such accounts apart again.
--
-- Rows with no tenant are left out, as they are out of
-- idx_users_tenant_id_email.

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
            EXIT WHEN room < 2 + length(counter);
            tag := '+' || left(tag_id, room - 1 - length(counter)) || counter;
            candidate := CASE
                WHEN quoted THEN '"' || address_local || tag || '"'
                ELSE address_local || tag
            END || address_domain;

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
