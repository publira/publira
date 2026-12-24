-- Every release still running writes tenant_id itself, so the trigger that gave
-- an entry the tenant its target names has none left to fill. It still fired
-- for an entry whose tenant is unknown, and compared the target with
-- users.id::text, which no index serves.
DROP TRIGGER platform_audit_logs_fill_tenant ON platform_audit_logs;

DROP FUNCTION platform_audit_logs_fill_tenant();

DROP FUNCTION platform_audit_log_target_tenant(text, text);
