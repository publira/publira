ALTER TABLE tenant_analytics_settings
    ADD COLUMN enforce_script_csp boolean NOT NULL DEFAULT false;
