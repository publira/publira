-- FUNCTION: erase_tenant_royalty_statements
-- Deletes up to batch_size rows of a tenant's royalty statements from one of
-- the tables a statement is kept in, for the worker's erasure of a tenant
-- marked for deletion, and answers how many it deleted. The worker names the
-- tables in the order their foreign keys ask for, as it does every other
-- table it erases, and this refuses a table that is not one of them and a
-- tenant no operator asked to delete.
--
-- An adjustment line references the line it adjusts in the same table,
-- through a foreign key that takes no action on a delete, and the worker's
-- order cannot place a table before itself. A batch of royalty_statement_lines
-- therefore takes only lines no other line of the tenant adjusts: the
-- adjustments go in the batches before the lines they adjust, at any batch
-- size, and idx_royalty_statement_lines_adjusted_line answers the check.
--
-- SECURITY DEFINER so that no role Publira's processes connect as needs DELETE
-- on these tables: it runs as the role that applied the migrations, which owns
-- them and is outside their row-level security. The baseline seed takes
-- EXECUTE from PUBLIC and grants it to the maintenance role alone, and the
-- search path ends with pg_temp, with every table named with its schema, so a
-- temporary table of the same name cannot take the delete.
CREATE OR REPLACE FUNCTION erase_tenant_royalty_statements(target_tenant_id uuid, target_table text, batch_size integer) RETURNS bigint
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
    IF target_table = 'royalty_statement_lines' THEN
        DELETE FROM public.royalty_statement_lines
        WHERE ctid = ANY (ARRAY(
            SELECT l.ctid
            FROM public.royalty_statement_lines l
            WHERE l.tenant_id = target_tenant_id
                AND NOT EXISTS (
                    SELECT 1
                    FROM public.royalty_statement_lines a
                    WHERE a.tenant_id = l.tenant_id
                        AND a.adjusted_statement_id = l.statement_id
                        AND a.adjusted_line_number = l.line_number
                )
            LIMIT batch_size
        ));
    ELSE
        EXECUTE format(
            'DELETE FROM public.%1$I WHERE ctid = ANY (ARRAY(SELECT s.ctid FROM public.%1$I s WHERE s.tenant_id = $1 LIMIT $2))',
            target_table
        ) USING target_tenant_id, batch_size;
    END IF;
    GET DIAGNOSTICS erased = ROW_COUNT;
    RETURN erased;
END;
$$;
