ALTER TABLE tenant_email_rejection_settings
    DROP CONSTRAINT tenant_email_rejection_settings_revision_positive_check,
    DROP COLUMN revision;

ALTER TABLE tenant_crawler_settings
    DROP CONSTRAINT tenant_crawler_settings_revision_positive_check,
    DROP COLUMN revision;
