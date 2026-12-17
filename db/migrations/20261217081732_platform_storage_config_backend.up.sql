-- Let the saved object store be a Google Cloud Storage bucket reached through
-- Cloud Storage's own API, beside an S3-compatible one.
--
-- backend says which API the row addresses. Every row saved before this names
-- an S3-compatible store, which the default keeps.
--
-- A Cloud Storage bucket has no region to sign for, no endpoint, and no path
-- style, so those columns hold NULL and false on it, and region is no longer
-- NOT NULL. That NULL is also what keeps the release before from reading such
-- a row as an S3 configuration: it reads region into a value that cannot hold
-- NULL, so it refuses the row rather than sending a Cloud Storage bucket's
-- objects to an S3 endpoint, and its own saves, which always state a region,
-- are refused by the checks below rather than leaving S3 values on a row that
-- names Cloud Storage.
ALTER TABLE ONLY platform_storage_config
    ADD COLUMN backend text DEFAULT 's3'::text NOT NULL,
    -- The JSON key of the service account requests are signed as, sealed with
    -- the installation's secret encryption keys. NULL signs with the
    -- credential each process finds for itself through Application Default
    -- Credentials.
    ADD COLUMN service_account_key_encrypted text,
    ALTER COLUMN region DROP NOT NULL,
    ADD CONSTRAINT platform_storage_config_backend_check CHECK ((backend = ANY (ARRAY['s3'::text, 'gcs'::text]))),
    ADD CONSTRAINT platform_storage_config_service_account_key_not_blank_check CHECK (((service_account_key_encrypted IS NULL) OR (btrim(service_account_key_encrypted) <> ''))),
    -- Each backend holds its own values and none of the other's, so a row
    -- never carries a credential or an address that nothing reads.
    ADD CONSTRAINT platform_storage_config_s3_values_check CHECK (((backend <> 's3'::text) OR ((region IS NOT NULL) AND (service_account_key_encrypted IS NULL)))),
    ADD CONSTRAINT platform_storage_config_gcs_values_check CHECK (((backend <> 'gcs'::text) OR ((region IS NULL) AND (endpoint IS NULL) AND (NOT force_path_style) AND (access_key_id IS NULL) AND (secret_access_key_encrypted IS NULL))));
