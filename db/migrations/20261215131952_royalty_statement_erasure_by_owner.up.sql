-- FUNCTION: royalty_statements_refuse_changes
-- A closed statement is what a publisher pays from, so no role may rewrite or
-- remove one, the platform role that bypasses RLS included. Only the owner of
-- the table gets a change through, and no role Publira's processes connect as
-- owns these tables, so a role that holds a privilege on them is refused here
-- as well. The owner's change gets through in two cases.
--
-- One is a referential action — a deleted creator nulling its reference, a
-- deleted tenant taking its statements along. PostgreSQL runs it inside the
-- foreign key's own trigger, so it arrives nested one level deeper, as the
-- owner of the table it changes.
--
-- The other is the delete of a statement of a tenant marked for deletion,
-- which the worker makes in batches through erase_tenant_royalty_statements,
-- a SECURITY DEFINER function that runs as the owner, before it deletes the
-- tenant row, so the row's own delete does not have to take every statement
-- with it in one statement.
CREATE OR REPLACE FUNCTION royalty_statements_refuse_changes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF current_user = (
        SELECT pg_catalog.pg_get_userbyid(c.relowner)
        FROM pg_catalog.pg_class c
        WHERE c.oid = TG_RELID
    ) THEN
        IF pg_trigger_depth() > 1 THEN
            IF TG_OP = 'DELETE' THEN
                RETURN OLD;
            END IF;
            RETURN NEW;
        END IF;
        IF TG_OP = 'DELETE' AND EXISTS (
            SELECT 1
            FROM public.tenants t
            WHERE t.id = OLD.tenant_id
                AND t.deletion_requested_at IS NOT NULL
        ) THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'a closed royalty statement cannot be changed'
        USING ERRCODE = 'restrict_violation';
END;
$$;
