-- FUNCTION: platform_audit_log_target_tenant
CREATE FUNCTION platform_audit_log_target_tenant(target_type text, target_id text) RETURNS uuid
    LANGUAGE sql
    STABLE
    SECURITY INVOKER
    AS $$
    SELECT CASE target_type
        WHEN 'tenant' THEN (SELECT t.id FROM tenants t WHERE t.id::text = target_id)
        WHEN 'tenant_admin_invitation' THEN (SELECT i.tenant_id FROM tenant_admin_invitations i WHERE i.id::text = target_id)
        WHEN 'user' THEN (SELECT u.tenant_id FROM users u WHERE u.id::text = target_id)
    END;
$$;

-- FUNCTION: platform_audit_logs_fill_tenant
CREATE FUNCTION platform_audit_logs_fill_tenant() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY INVOKER
    AS $$
BEGIN
    NEW.tenant_id := platform_audit_log_target_tenant(NEW.target_type, NEW.target_id);
    RETURN NEW;
END;
$$;

-- TRIGGER: platform_audit_logs platform_audit_logs_fill_tenant
CREATE TRIGGER platform_audit_logs_fill_tenant
    BEFORE INSERT ON platform_audit_logs
    FOR EACH ROW
    WHEN (NEW.tenant_id IS NULL AND NEW.target_type IN ('tenant', 'tenant_admin_invitation', 'user'))
    EXECUTE FUNCTION platform_audit_logs_fill_tenant();
