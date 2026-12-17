-- A Cloud Storage row has no region, which the column cannot go back to
-- allowing until the row is gone, and nothing before this migration can read
-- it: it is deleted, which leaves the installation with no object store saved.
DELETE FROM platform_storage_config WHERE backend = 'gcs';

ALTER TABLE ONLY platform_storage_config
    DROP CONSTRAINT platform_storage_config_gcs_values_check,
    DROP CONSTRAINT platform_storage_config_s3_values_check,
    DROP CONSTRAINT platform_storage_config_service_account_key_not_blank_check,
    DROP CONSTRAINT platform_storage_config_backend_check,
    ALTER COLUMN region SET NOT NULL,
    DROP COLUMN service_account_key_encrypted,
    DROP COLUMN backend;
