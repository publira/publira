-- TRIGGER: tenant_payment_config tenant_payment_config_write_providers
CREATE OR REPLACE TRIGGER tenant_payment_config_write_providers
    AFTER INSERT OR UPDATE OF provider, enabled, credentials_encrypted, credential_hints ON tenant_payment_config
    FOR EACH ROW
    EXECUTE FUNCTION tenant_payment_config_write_providers();

-- COLUMN: tenant_payment_config provider
ALTER TABLE tenant_payment_config
    ALTER COLUMN provider DROP DEFAULT;
