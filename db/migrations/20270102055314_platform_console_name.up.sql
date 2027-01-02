-- COLUMN: platform_config console_name
-- The name an operator gives the Platform Console, or NULL for the one every
-- install starts with.
ALTER TABLE ONLY platform_config
    ADD COLUMN console_name text;
