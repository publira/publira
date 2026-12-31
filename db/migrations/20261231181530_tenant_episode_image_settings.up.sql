-- TABLE: tenant_episode_image_settings
-- Whether a tenant's episode pages leave the image routes as shuffled tiles. A
-- tenant without a row has them delivered whole.
CREATE TABLE tenant_episode_image_settings (
    tenant_id uuid NOT NULL,
    pages_shuffled boolean DEFAULT false NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_episode_image_settings_revision_positive_check CHECK ((revision > 0))
);

-- CONSTRAINT: tenant_episode_image_settings tenant_episode_image_settings_pkey
ALTER TABLE ONLY tenant_episode_image_settings
    ADD CONSTRAINT tenant_episode_image_settings_pkey PRIMARY KEY (tenant_id);

-- FK CONSTRAINT: tenant_episode_image_settings tenant_episode_image_settings_tenant_id_fkey
ALTER TABLE ONLY tenant_episode_image_settings
    ADD CONSTRAINT tenant_episode_image_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ROW SECURITY: tenant_episode_image_settings
ALTER TABLE tenant_episode_image_settings ENABLE ROW LEVEL SECURITY;

-- POLICY: tenant_episode_image_settings tenant_episode_image_settings_tenant_isolation
CREATE POLICY tenant_episode_image_settings_tenant_isolation ON tenant_episode_image_settings USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));
