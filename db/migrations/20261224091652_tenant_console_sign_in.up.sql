-- The Google and Microsoft clients a tenant's staff sign in to the tenant
-- console with, in place of the ones its readers sign in to the site with.

-- TABLE: tenant_console_sign_in_config
-- A client is registered while its client ID is set. The secrets are stored
-- only as secretcrypto envelopes, next to a masked hint so a read never
-- decrypts.
CREATE TABLE tenant_console_sign_in_config (
    tenant_id uuid NOT NULL,
    google_client_id text,
    google_client_secret_encrypted text,
    google_client_secret_hint text,
    microsoft_client_id text,
    microsoft_directory_id text,
    microsoft_client_secret_encrypted text,
    microsoft_client_secret_hint text,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_console_sign_in_config_revision_positive_check CHECK ((revision > 0)),
    CONSTRAINT tenant_console_sign_in_config_google_client_id_check CHECK (((google_client_id IS NULL) OR (google_client_id ~ '^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$'::text))),
    CONSTRAINT tenant_console_sign_in_config_google_secret_envelope_check CHECK (((google_client_secret_encrypted IS NULL) OR (google_client_secret_encrypted LIKE 'enc:%'::text))),
    CONSTRAINT tenant_console_sign_in_config_google_secret_requires_client CHECK (((google_client_secret_encrypted IS NULL) OR (google_client_id IS NOT NULL))),
    CONSTRAINT tenant_console_sign_in_config_microsoft_client_id_check CHECK (((microsoft_client_id IS NULL) OR (microsoft_client_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'::text))),
    CONSTRAINT tenant_console_sign_in_config_microsoft_directory_id_check CHECK (((microsoft_directory_id IS NULL) OR (microsoft_directory_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'::text))),
    CONSTRAINT tenant_console_sign_in_config_microsoft_names_directory CHECK (((microsoft_client_id IS NULL) = (microsoft_directory_id IS NULL))),
    CONSTRAINT tenant_console_sign_in_config_microsoft_secret_envelope_check CHECK (((microsoft_client_secret_encrypted IS NULL) OR (microsoft_client_secret_encrypted LIKE 'enc:%'::text))),
    CONSTRAINT tenant_console_sign_in_config_microsoft_secret_requires_client CHECK (((microsoft_client_secret_encrypted IS NULL) OR (microsoft_client_id IS NOT NULL)))
);

-- CONSTRAINT: tenant_console_sign_in_config tenant_console_sign_in_config_pkey
ALTER TABLE ONLY tenant_console_sign_in_config
    ADD CONSTRAINT tenant_console_sign_in_config_pkey PRIMARY KEY (tenant_id);

-- FK CONSTRAINT: tenant_console_sign_in_config tenant_console_sign_in_config_tenant_id_fkey
ALTER TABLE ONLY tenant_console_sign_in_config
    ADD CONSTRAINT tenant_console_sign_in_config_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ROW SECURITY: tenant_console_sign_in_config
ALTER TABLE tenant_console_sign_in_config ENABLE ROW LEVEL SECURITY;

-- POLICY: tenant_console_sign_in_config tenant_console_sign_in_config_tenant_isolation
CREATE POLICY tenant_console_sign_in_config_tenant_isolation ON tenant_console_sign_in_config USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));
