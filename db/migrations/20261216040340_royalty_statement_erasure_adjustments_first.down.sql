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
    EXECUTE format(
        'DELETE FROM public.%1$I WHERE ctid = ANY (ARRAY(SELECT s.ctid FROM public.%1$I s WHERE s.tenant_id = $1 LIMIT $2))',
        target_table
    ) USING target_tenant_id, batch_size;
    GET DIAGNOSTICS erased = ROW_COUNT;
    RETURN erased;
END;
$$;
