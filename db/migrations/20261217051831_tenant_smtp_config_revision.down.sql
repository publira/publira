ALTER TABLE ONLY tenant_smtp_config
    DROP CONSTRAINT IF EXISTS tenant_smtp_config_revision_positive_check,
    DROP COLUMN IF EXISTS revision;
