-- The server reads and writes a tenant's payment providers in
-- tenant_payment_providers alone, and only the tenant currency in
-- tenant_payment_config, so it creates that row naming no provider. The
-- provider, enabled, credentials_encrypted, and credential_hints columns stay,
-- and the two triggers go on keeping them the tenant's first provider, for the
-- previous release, which still selects them and names the first two when it
-- creates the row; the release after this one drops the triggers, their
-- functions, and the four columns.

-- COLUMN: tenant_payment_config provider
-- The empty string is a row that names no provider yet, rather than NULL,
-- which the previous release cannot read. Adding the provider then fills it in
-- (tenant_payment_providers_write_config).
ALTER TABLE tenant_payment_config
    ALTER COLUMN provider SET DEFAULT '';

-- TRIGGER: tenant_payment_config tenant_payment_config_write_providers
-- A row that names no provider has none to carry over to
-- tenant_payment_providers.
CREATE OR REPLACE TRIGGER tenant_payment_config_write_providers
    AFTER INSERT OR UPDATE OF provider, enabled, credentials_encrypted, credential_hints ON tenant_payment_config
    FOR EACH ROW
    WHEN (NEW.provider <> '')
    EXECUTE FUNCTION tenant_payment_config_write_providers();
