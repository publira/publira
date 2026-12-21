ALTER TABLE ONLY platform_config
    DROP CONSTRAINT IF EXISTS platform_config_help_link_base_url_check,
    DROP CONSTRAINT IF EXISTS platform_config_help_link_mode_check,
    DROP COLUMN IF EXISTS help_link_base_url,
    DROP COLUMN IF EXISTS help_link_mode;
