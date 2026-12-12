-- Lowercases the operators' addresses that
-- 20261211054201_email_addresses_lowercased left as stored, as
-- 20261212154232_users_email_lowercased_remaining does the accounts', and with
-- the same locking, in a file of its own so that no transaction waits for one
-- of the two tables while holding the other. Operators whose addresses differ
-- only by case are moved apart first, the oldest keeping the address.

DO $$
DECLARE
    found uuid[];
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
BEGIN
    SELECT array_agg(id) INTO found
    FROM platform_users
    WHERE email <> lower(email COLLATE pg_c_utf8);
    IF found IS NULL THEN
        RETURN;
    END IF;

    LOCK TABLE platform_users IN EXCLUSIVE MODE;

    FOR moved IN
        SELECT id, public_id, email
        FROM (
            SELECT
                held.id,
                held.public_id,
                held.email,
                row_number() OVER (
                    PARTITION BY lower(held.email COLLATE pg_c_utf8)
                    ORDER BY held.created_at, held.id
                ) AS rank
            FROM platform_users AS held
            WHERE EXISTS (
                SELECT 1
                FROM platform_users AS stored
                WHERE stored.id = ANY (found)
                    AND lower(stored.email COLLATE pg_c_utf8) = lower(held.email COLLATE pg_c_utf8)
            )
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
        LOOP
            IF attempt > 1000 THEN
                RAISE EXCEPTION 'no free address left for platform user %', moved.id;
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
            EXIT WHEN NOT EXISTS (
                SELECT 1
                FROM platform_users
                WHERE lower(email COLLATE pg_c_utf8) = lower(candidate COLLATE pg_c_utf8)
            );
            attempt := attempt + 1;
        END LOOP;

        UPDATE platform_users SET email = candidate WHERE id = moved.id;
        UPDATE platform_user_email_change_tokens
        SET current_email = candidate
        WHERE id IN (
            SELECT id
            FROM platform_user_email_change_tokens
            WHERE platform_user_id = moved.id
                AND completed_at IS NULL
                AND current_email = moved.email
            FOR UPDATE SKIP LOCKED
        );
    END LOOP;

    UPDATE platform_users
    SET email = lower(email COLLATE pg_c_utf8)
    WHERE id = ANY (found)
        AND email <> lower(email COLLATE pg_c_utf8);
END
$$;
