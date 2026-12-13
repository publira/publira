ALTER TABLE tenant_email_rejection_settings
    ADD COLUMN revision bigint DEFAULT 1 NOT NULL,
    ADD CONSTRAINT tenant_email_rejection_settings_revision_positive_check CHECK (revision > 0);

ALTER TABLE tenant_crawler_settings
    ADD COLUMN revision bigint DEFAULT 1 NOT NULL,
    ADD CONSTRAINT tenant_crawler_settings_revision_positive_check CHECK (revision > 0);
