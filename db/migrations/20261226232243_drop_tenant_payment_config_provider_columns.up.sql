-- A tenant's payment providers and their credentials are kept in
-- tenant_payment_providers alone, and tenant_payment_config keeps the tenant
-- currency. Its provider, enabled, credentials_encrypted, and credential_hints
-- columns were a copy of the tenant's first provider for releases whose server
-- named them. The previous release names none of them, so the copy goes, with
-- the two triggers that kept it. The CHECK constraints on the two credential
-- columns go with their columns.
--
-- tenant_payment_config is locked first: a save writes the currency there
-- before it writes the provider, so the two never wait for each other.

-- TRIGGER: tenant_payment_config tenant_payment_config_write_providers
DROP TRIGGER tenant_payment_config_write_providers ON tenant_payment_config;

-- TRIGGER: tenant_payment_providers tenant_payment_providers_write_config
DROP TRIGGER tenant_payment_providers_write_config ON tenant_payment_providers;

DROP FUNCTION tenant_payment_config_write_providers();
DROP FUNCTION tenant_payment_providers_write_config();

ALTER TABLE tenant_payment_config
    DROP COLUMN provider,
    DROP COLUMN enabled,
    DROP COLUMN credentials_encrypted,
    DROP COLUMN credential_hints;
