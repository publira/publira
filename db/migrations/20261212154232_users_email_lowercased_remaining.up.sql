-- 20261211054201_email_addresses_lowercased lowercased the addresses it found
-- but left some as stored: a row another transaction held, an account that
-- would then have shared its address with another, and whatever the release
-- before stored as typed until its last process was replaced. Every process
-- an install runs beside this release stores an address lowercased, so the
-- rows left that way are all there will ever be, and once they are lowercased
-- the constraint the next migrations add refuses any other form. This file
-- lowercases the readers' and staff members' addresses and the next one the
-- operators', each locking one table, so that neither waits for one table
-- while holding the other.
--
-- The rows are found without a lock, since no write adds one, and when there
-- are any the table is locked EXCLUSIVE before a row of it is touched. That
-- lets reads go on and waits for every transaction that writes the table or
-- holds a row of it to end, so nothing this one holds can be what such a
-- transaction is waiting for, as it could be if the rows were taken one by one
-- while holding the ones already moved. The lock is held only while the rows
-- found and the accounts that share their address are moved, and keeps an
-- address from being taken in between.
--
-- Accounts of one tenant whose addresses differ only by case are moved apart
-- first, by the rule 20261211054201_email_addresses_lowercased applies and
-- explains: the account whose owner proved the address keeps it, the oldest
-- one when that settles nothing, and every other one moves to a sub-address of
-- the same inbox tagged with its public ID, with a counter after the tag when
-- another account holds that one, or to its public ID at
-- letter-case-collision.invalid when the address has no room for a tag. An
-- email change under way follows its account, unless another transaction holds
-- it: that one is passed over rather than waited for, as waiting on a second
-- table under the lock could close a cycle with a transaction waiting for it.
-- Every remaining address found is then lowercased with the case mapping of
-- the builtin pg_c_utf8 collation.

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
    FROM users
    WHERE email <> lower(email COLLATE pg_c_utf8);
    IF found IS NULL THEN
        RETURN;
    END IF;

    LOCK TABLE users IN EXCLUSIVE MODE;

    FOR moved IN
        SELECT id, tenant_id, public_id, email
        FROM (
            SELECT
                held.id,
                held.tenant_id,
                held.public_id,
                held.email,
                row_number() OVER (
                    PARTITION BY held.tenant_id, lower(held.email COLLATE pg_c_utf8)
                    ORDER BY held.email_verified_at IS NULL, held.created_at, held.id
                ) AS rank
            FROM users AS held
            WHERE held.tenant_id IS NOT NULL
                AND EXISTS (
                    SELECT 1
                    FROM users AS stored
                    WHERE stored.id = ANY (found)
                        AND stored.tenant_id = held.tenant_id
                        AND canonical_email(stored.email) = canonical_email(held.email)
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
                RAISE EXCEPTION 'no free address left for user %', moved.id;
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
                FROM users
                WHERE tenant_id = moved.tenant_id
                    AND canonical_email(email) = canonical_email(candidate)
                    AND lower(email COLLATE pg_c_utf8) = lower(candidate COLLATE pg_c_utf8)
            );
            attempt := attempt + 1;
        END LOOP;

        UPDATE users SET email = candidate WHERE id = moved.id;
        UPDATE user_email_change_tokens
        SET current_email = candidate
        WHERE id IN (
            SELECT id
            FROM user_email_change_tokens
            WHERE user_id = moved.id
                AND completed_at IS NULL
                AND current_email = moved.email
            FOR UPDATE SKIP LOCKED
        );
    END LOOP;

    UPDATE users
    SET email = lower(email COLLATE pg_c_utf8)
    WHERE id = ANY (found)
        AND email <> lower(email COLLATE pg_c_utf8);
END
$$;
