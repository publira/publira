-- Google and Microsoft sign-in to the Platform Console: the platform's clients,
-- the provider accounts linked to operators, and the nonces already spent.
--
-- An operator set up through a provider has no password. platform_users keeps
-- password_hash NOT NULL and stores an empty string for one, because the
-- previous release reads the column into a string and would fail on a NULL; an
-- empty hash matches no password there either.

-- TABLE: platform_sign_in_config
-- A client is registered while its client ID is set. The secrets are stored
-- only as secretcrypto envelopes, next to a masked hint so a read never
-- decrypts.
CREATE TABLE platform_sign_in_config (
    singleton boolean DEFAULT true NOT NULL,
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
    CONSTRAINT platform_sign_in_config_singleton_check CHECK (singleton),
    CONSTRAINT platform_sign_in_config_revision_positive_check CHECK ((revision > 0)),
    CONSTRAINT platform_sign_in_config_google_client_id_check CHECK (((google_client_id IS NULL) OR (google_client_id ~ '^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$'::text))),
    CONSTRAINT platform_sign_in_config_google_secret_envelope_check CHECK (((google_client_secret_encrypted IS NULL) OR (google_client_secret_encrypted LIKE 'enc:%'::text))),
    CONSTRAINT platform_sign_in_config_google_secret_requires_client CHECK (((google_client_secret_encrypted IS NULL) OR (google_client_id IS NOT NULL))),
    CONSTRAINT platform_sign_in_config_microsoft_client_id_check CHECK (((microsoft_client_id IS NULL) OR (microsoft_client_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'::text))),
    CONSTRAINT platform_sign_in_config_microsoft_directory_id_check CHECK (((microsoft_directory_id IS NULL) OR (microsoft_directory_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'::text))),
    CONSTRAINT platform_sign_in_config_microsoft_client_names_directory CHECK (((microsoft_client_id IS NULL) = (microsoft_directory_id IS NULL))),
    CONSTRAINT platform_sign_in_config_microsoft_secret_envelope_check CHECK (((microsoft_client_secret_encrypted IS NULL) OR (microsoft_client_secret_encrypted LIKE 'enc:%'::text))),
    CONSTRAINT platform_sign_in_config_microsoft_secret_requires_client CHECK (((microsoft_client_secret_encrypted IS NULL) OR (microsoft_client_id IS NOT NULL)))
);

-- CONSTRAINT: platform_sign_in_config platform_sign_in_config_pkey
ALTER TABLE ONLY platform_sign_in_config
    ADD CONSTRAINT platform_sign_in_config_pkey PRIMARY KEY (singleton);

-- TABLE: platform_user_identities
-- subject is what the server recognizes the provider account by: Google's sub,
-- and Microsoft's tid and oid joined by a colon.
CREATE TABLE platform_user_identities (
    id uuid NOT NULL,
    platform_user_id uuid NOT NULL,
    provider text NOT NULL,
    subject text NOT NULL,
    email_at_link text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_user_identities_provider_check CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text]))),
    CONSTRAINT platform_user_identities_subject_check CHECK ((btrim(subject) <> ''::text))
);

-- CONSTRAINT: platform_user_identities platform_user_identities_pkey
ALTER TABLE ONLY platform_user_identities
    ADD CONSTRAINT platform_user_identities_pkey PRIMARY KEY (id);

-- CONSTRAINT: platform_user_identities platform_user_identities_provider_subject_key
-- One provider account signs in to one operator.
ALTER TABLE ONLY platform_user_identities
    ADD CONSTRAINT platform_user_identities_provider_subject_key UNIQUE (provider, subject);

-- CONSTRAINT: platform_user_identities platform_user_identities_user_provider_key
-- An operator links one account per provider, which is what unlinking names.
ALTER TABLE ONLY platform_user_identities
    ADD CONSTRAINT platform_user_identities_user_provider_key UNIQUE (platform_user_id, provider);

-- FK CONSTRAINT: platform_user_identities platform_user_identities_platform_user_id_fkey
ALTER TABLE ONLY platform_user_identities
    ADD CONSTRAINT platform_user_identities_platform_user_id_fkey FOREIGN KEY (platform_user_id) REFERENCES platform_users(id) ON DELETE CASCADE;

-- TABLE: platform_sign_in_nonces
CREATE TABLE platform_sign_in_nonces (
    nonce_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

-- CONSTRAINT: platform_sign_in_nonces platform_sign_in_nonces_pkey
ALTER TABLE ONLY platform_sign_in_nonces
    ADD CONSTRAINT platform_sign_in_nonces_pkey PRIMARY KEY (nonce_hash);

-- INDEX: idx_platform_sign_in_nonces_expires_at
CREATE INDEX idx_platform_sign_in_nonces_expires_at ON platform_sign_in_nonces USING btree (expires_at);
