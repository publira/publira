-- Turns the Platform Console's password sign-in off, leaving Google and
-- Microsoft as the ways in. A row that turns it off keeps a client to sign in
-- through.
ALTER TABLE platform_sign_in_config
    ADD COLUMN password_sign_in_disabled boolean DEFAULT false NOT NULL;

-- migration-lock: the table holds a single row.
ALTER TABLE platform_sign_in_config
    ADD CONSTRAINT platform_sign_in_config_password_off_requires_client CHECK (((NOT password_sign_in_disabled) OR (google_client_id IS NOT NULL) OR (microsoft_client_id IS NOT NULL)));
