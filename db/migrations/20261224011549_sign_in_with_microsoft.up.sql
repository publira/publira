-- Sign in with Microsoft: what a tenant configures for it, and the provider
-- value of the accounts linked through it.

-- TABLE: tenant_microsoft_sign_in_config
-- The application (client) ID of the tenant's Microsoft Entra app
-- registration, which the storefront and the app both sign in with, and the
-- registration's client secret. The secret is stored only as a secretcrypto
-- envelope, next to a masked hint so a read never decrypts.
CREATE TABLE tenant_microsoft_sign_in_config (
    tenant_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    client_id text,
    client_secret_encrypted text,
    client_secret_hint text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_microsoft_sign_in_config_client_id_check CHECK (((client_id IS NULL) OR (client_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'::text))),
    CONSTRAINT tenant_microsoft_sign_in_config_secret_envelope_check CHECK (((client_secret_encrypted IS NULL) OR (client_secret_encrypted LIKE 'enc:%'::text))),
    CONSTRAINT tenant_microsoft_sign_in_config_enabled_requires_client CHECK (((NOT enabled) OR (client_id IS NOT NULL)))
);

-- CONSTRAINT: tenant_microsoft_sign_in_config tenant_microsoft_sign_in_config_pkey
ALTER TABLE ONLY tenant_microsoft_sign_in_config
    ADD CONSTRAINT tenant_microsoft_sign_in_config_pkey PRIMARY KEY (tenant_id);

-- FK CONSTRAINT: tenant_microsoft_sign_in_config tenant_microsoft_sign_in_config_tenant_id_fkey
ALTER TABLE ONLY tenant_microsoft_sign_in_config
    ADD CONSTRAINT tenant_microsoft_sign_in_config_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ROW SECURITY: tenant_microsoft_sign_in_config
ALTER TABLE tenant_microsoft_sign_in_config ENABLE ROW LEVEL SECURITY;

-- POLICY: tenant_microsoft_sign_in_config tenant_microsoft_sign_in_config_tenant_isolation
CREATE POLICY tenant_microsoft_sign_in_config_tenant_isolation ON tenant_microsoft_sign_in_config USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));

-- COLUMN: user_identities provider
-- `microsoft` is a Microsoft account, whose subject is the tid and oid of its
-- ID token joined by a colon: its sub differs between two app registrations.
-- Added NOT VALID so this file does not scan the table under its ACCESS
-- EXCLUSIVE lock; the next migration validates it.
ALTER TABLE ONLY user_identities
    DROP CONSTRAINT user_identities_provider_check,
    ADD CONSTRAINT user_identities_provider_check CHECK ((provider = ANY (ARRAY['apple'::text, 'google'::text, 'microsoft'::text]))) NOT VALID;
