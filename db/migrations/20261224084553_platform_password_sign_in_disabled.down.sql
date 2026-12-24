ALTER TABLE platform_sign_in_config
    DROP CONSTRAINT IF EXISTS platform_sign_in_config_password_off_requires_client;

ALTER TABLE platform_sign_in_config
    DROP COLUMN IF EXISTS password_sign_in_disabled;
