-- FUNCTION: royalty_statements_refuse_changes
-- A closed statement is what a publisher pays from, so no role may rewrite or
-- remove one, the platform role that bypasses RLS included. Two changes are
-- let through.
--
-- One is a referential action — a deleted creator nulling its reference, a
-- deleted tenant taking its statements along. PostgreSQL runs it inside the
-- foreign key's own trigger, so it arrives nested one level deeper, and as the
-- owner of the table it changes. Both are asked for: a statement nested inside
-- any other trigger arrives deeper too, but as the role that fired it, and no
-- role Publira's processes connect as owns these tables.
--
-- The other is the delete of a statement of a tenant marked for deletion,
-- which the worker makes in batches through erase_tenant_royalty_statements
-- before it deletes the tenant row, so the row's own delete does not have to
-- take every statement with it in one statement.
CREATE OR REPLACE FUNCTION royalty_statements_refuse_changes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF pg_trigger_depth() > 1 AND current_user = (
        SELECT pg_catalog.pg_get_userbyid(c.relowner)
        FROM pg_catalog.pg_class c
        WHERE c.oid = TG_RELID
    ) THEN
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
    RAISE EXCEPTION 'a closed royalty statement cannot be changed'
        USING ERRCODE = 'restrict_violation';
END;
$$;

-- FUNCTION: erase_tenant_royalty_statements
-- Deletes up to batch_size rows of a tenant's royalty statements from one of
-- the tables a statement is kept in, for the worker's erasure of a tenant
-- marked for deletion, and answers how many it deleted. The worker names the
-- tables in the order their foreign keys ask for, as it does every other
-- table it erases, and this refuses a table that is not one of them and a
-- tenant no operator asked to delete.
--
-- SECURITY DEFINER so that no role Publira's processes connect as needs DELETE
-- on these tables: it runs as the role that applied the migrations, which owns
-- them and is outside their row-level security. The baseline seed takes
-- EXECUTE from PUBLIC and grants it to the maintenance role alone, and the
-- search path ends with pg_temp, with every table named with its schema, so a
-- temporary table of the same name cannot take the delete.
CREATE FUNCTION erase_tenant_royalty_statements(target_tenant_id uuid, target_table text, batch_size integer) RETURNS bigint
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $$
DECLARE
    erased bigint;
BEGIN
    IF target_table IS NULL OR target_table <> ALL (ARRAY[
        'royalty_statements',
        'royalty_statement_lines',
        'royalty_statement_purchases',
        'royalty_statement_subscription_payments',
        'royalty_statement_subscription_parts',
        'royalty_statement_creator_subtotals'
    ]) THEN
        RAISE EXCEPTION '% does not keep royalty statements', target_table
            USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.tenants t
        WHERE t.id = target_tenant_id
            AND t.deletion_requested_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'tenant % is not marked for deletion', target_tenant_id
            USING ERRCODE = 'restrict_violation';
    END IF;
    EXECUTE format(
        'DELETE FROM public.%1$I WHERE ctid = ANY (ARRAY(SELECT s.ctid FROM public.%1$I s WHERE s.tenant_id = $1 LIMIT $2))',
        target_table
    ) USING target_tenant_id, batch_size;
    GET DIAGNOSTICS erased = ROW_COUNT;
    RETURN erased;
END;
$$;
