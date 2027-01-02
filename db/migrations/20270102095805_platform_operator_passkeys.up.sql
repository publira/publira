-- Passkeys on the Platform Console: WebAuthn credentials an operator signs in
-- with, alone or after the password, the ceremonies that register and assert
-- them, and the failure counter both of an operator's second factors share.
-- They are the platform console's counterparts of user_webauthn_credentials,
-- user_webauthn_ceremonies and user_mfa_lockouts, keyed to platform_users
-- instead of a tenant's users. Like every platform_ table they carry no
-- row-level security.

-- TABLE: platform_user_webauthn_credentials
-- One row per registered credential. rp_id is the host the Platform Console was
-- served on when it was registered, and a credential answers only that one.
CREATE TABLE platform_user_webauthn_credentials (
    id uuid NOT NULL,
    public_id character varying(12) NOT NULL,
    platform_user_id uuid NOT NULL,
    rp_id text NOT NULL,
    credential_id bytea NOT NULL,
    -- The COSE_Key the authenticator returned at registration.
    public_key bytea NOT NULL,
    -- The last signature counter accepted. An authenticator that keeps no
    -- counter reports zero every time, which is accepted while this is zero.
    sign_count bigint DEFAULT 0 NOT NULL,
    aaguid uuid NOT NULL,
    transports text[] DEFAULT '{}'::text[] NOT NULL,
    backup_eligible boolean NOT NULL,
    backed_up boolean NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    -- The platform_users.credentials_version the passkey signs its operator in
    -- alone at: the one the password was given at beside the passkey, when it
    -- was registered at a sign-in with it or was the second step of one. At any
    -- other version, and while this is NULL, the passkey is a second factor only, so
    -- a stolen session cannot register a way in that outlasts it, and a changed
    -- password takes the sign-in away from a passkey added with the old one.
    sign_in_credentials_version integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT platform_user_webauthn_credentials_name_check CHECK ((char_length(name) <= 64)),
    CONSTRAINT platform_user_webauthn_credentials_sign_count_check CHECK ((sign_count >= 0))
);

-- CONSTRAINT: platform_user_webauthn_credentials platform_user_webauthn_credentials_pkey
ALTER TABLE ONLY platform_user_webauthn_credentials
    ADD CONSTRAINT platform_user_webauthn_credentials_pkey PRIMARY KEY (id);

-- CONSTRAINT: platform_user_webauthn_credentials platform_user_webauthn_credentials_public_id_key
ALTER TABLE ONLY platform_user_webauthn_credentials
    ADD CONSTRAINT platform_user_webauthn_credentials_public_id_key UNIQUE (public_id);

-- CONSTRAINT: platform_user_webauthn_credentials platform_user_webauthn_credentials_credential_id_key
ALTER TABLE ONLY platform_user_webauthn_credentials
    ADD CONSTRAINT platform_user_webauthn_credentials_credential_id_key UNIQUE (credential_id);

-- FK CONSTRAINT: platform_user_webauthn_credentials platform_user_webauthn_credentials_platform_user_id_fkey
ALTER TABLE ONLY platform_user_webauthn_credentials
    ADD CONSTRAINT platform_user_webauthn_credentials_platform_user_id_fkey FOREIGN KEY (platform_user_id) REFERENCES platform_users(id) ON DELETE CASCADE;

-- INDEX: idx_platform_user_webauthn_credentials_user_rp_id_created_at
CREATE INDEX idx_platform_user_webauthn_credentials_user_rp_id_created_at ON platform_user_webauthn_credentials USING btree (platform_user_id, rp_id, created_at);

-- TABLE: platform_user_webauthn_ceremonies
-- The server's half of a registration or an assertion between its begin and
-- its finish, found by the challenge the response carries and spent by deleting
-- its row. A sign-in with a passkey alone names no operator until the
-- authenticator answers, so its row has no platform_user_id and names the
-- origin it was begun from by source_digest, a SHA-256 digest, which is what
-- bounds how many of them that origin can leave open. A row outlives its expiry
-- only until `job purge-mfa-challenges` deletes it.
CREATE TABLE platform_user_webauthn_ceremonies (
    challenge text NOT NULL,
    platform_user_id uuid,
    ceremony text NOT NULL,
    rp_id text NOT NULL,
    source_digest bytea,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_user_webauthn_ceremonies_ceremony_check CHECK ((ceremony = ANY (ARRAY['registration'::text, 'authentication'::text]))),
    CONSTRAINT platform_user_webauthn_ceremonies_platform_user_id_check CHECK (((platform_user_id IS NOT NULL) OR (ceremony = 'authentication'::text))),
    CONSTRAINT platform_user_webauthn_ceremonies_source_digest_check CHECK (((source_digest IS NULL) = (platform_user_id IS NOT NULL)))
);

-- CONSTRAINT: platform_user_webauthn_ceremonies platform_user_webauthn_ceremonies_pkey
ALTER TABLE ONLY platform_user_webauthn_ceremonies
    ADD CONSTRAINT platform_user_webauthn_ceremonies_pkey PRIMARY KEY (challenge);

-- FK CONSTRAINT: platform_user_webauthn_ceremonies platform_user_webauthn_ceremonies_platform_user_id_fkey
ALTER TABLE ONLY platform_user_webauthn_ceremonies
    ADD CONSTRAINT platform_user_webauthn_ceremonies_platform_user_id_fkey FOREIGN KEY (platform_user_id) REFERENCES platform_users(id) ON DELETE CASCADE;

-- INDEX: idx_platform_user_webauthn_ceremonies_user_ceremony
CREATE INDEX idx_platform_user_webauthn_ceremonies_user_ceremony ON platform_user_webauthn_ceremonies USING btree (platform_user_id, ceremony);

-- INDEX: idx_platform_user_webauthn_ceremonies_expires_at
CREATE INDEX idx_platform_user_webauthn_ceremonies_expires_at ON platform_user_webauthn_ceremonies USING btree (expires_at);

-- TABLE: platform_user_mfa_lockouts
-- The refused second-factor attempts of an operator and the lock they start,
-- kept apart from platform_user_mfa_totp because an operator whose only factor
-- is a passkey has no row there. An operator with no failure since the last
-- success has no row here.
CREATE TABLE platform_user_mfa_lockouts (
    platform_user_id uuid NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

-- CONSTRAINT: platform_user_mfa_lockouts platform_user_mfa_lockouts_pkey
ALTER TABLE ONLY platform_user_mfa_lockouts
    ADD CONSTRAINT platform_user_mfa_lockouts_pkey PRIMARY KEY (platform_user_id);

-- FK CONSTRAINT: platform_user_mfa_lockouts platform_user_mfa_lockouts_platform_user_id_fkey
ALTER TABLE ONLY platform_user_mfa_lockouts
    ADD CONSTRAINT platform_user_mfa_lockouts_platform_user_id_fkey FOREIGN KEY (platform_user_id) REFERENCES platform_users(id) ON DELETE CASCADE;

-- platform_user_mfa_totp.failed_attempts and locked_until stay: the release
-- before this one still counts on them while its processes run, and only the
-- release after this one can drop them.
INSERT INTO platform_user_mfa_lockouts (platform_user_id, failed_attempts, locked_until)
SELECT platform_user_id, failed_attempts, locked_until
FROM platform_user_mfa_totp
WHERE failed_attempts > 0
    OR locked_until IS NOT NULL;
