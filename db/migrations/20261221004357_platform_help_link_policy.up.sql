-- COLUMN: platform_config help_link_mode, help_link_base_url
-- Where the Platform Console's Help links lead: Publira's own documentation
-- ('official'), the documentation under help_link_base_url ('custom'), or
-- nowhere ('disabled'). The base is kept only beside 'custom', which cannot be
-- saved without one. A platform set up before this column has chosen nothing,
-- and the default gives it the official documentation the console linked to
-- before the choice existed; the previous release's INSERT names neither
-- column and lands on the same default.
-- migration-lock: platform_config holds a single row, so the check scans one.
ALTER TABLE ONLY platform_config
    ADD COLUMN help_link_mode text DEFAULT 'official'::text NOT NULL,
    ADD COLUMN help_link_base_url text,
    ADD CONSTRAINT platform_config_help_link_mode_check CHECK ((help_link_mode = ANY (ARRAY['official'::text, 'custom'::text, 'disabled'::text]))),
    ADD CONSTRAINT platform_config_help_link_base_url_check CHECK (((help_link_mode = 'custom'::text) = (help_link_base_url IS NOT NULL AND btrim(help_link_base_url) <> ''::text)));
