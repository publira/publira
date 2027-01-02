ALTER TABLE platform_sign_in_config
    DROP COLUMN IF EXISTS provider_mfa_accepted;

ALTER TABLE tenant_console_sign_in_config
    DROP COLUMN IF EXISTS provider_mfa_accepted;
