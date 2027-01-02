-- Passkeys on the tenant console: a member of staff signs in with one alone, as
-- a reader does on the site.

-- COLUMN: user_webauthn_credentials sign_in_credentials_version
-- The users.credentials_version a console passkey signs its account in alone at:
-- the one the account's password was given at beside the passkey, when it was
-- registered at a sign-in with it or was the second factor of one. At any other version,
-- and while this is NULL, the passkey is a second factor only. The console
-- registers an account's first one on a session, so without the password a
-- stolen session would become a way in that outlasts it, and a password that is
-- changed or reset takes the sign-in away from a passkey added with the old one.
-- The passkeys registered before this column start out as second factors only.
-- The site asks for its proof when it registers one, and does not read it.
-- migration-lock: adding a nullable column without a default rewrites no row.
ALTER TABLE user_webauthn_credentials
    ADD COLUMN sign_in_credentials_version integer;

-- CONSTRAINT: user_webauthn_ceremonies user_webauthn_ceremonies_user_id_check
-- A sign-in to the console names no account until the authenticator answers
-- either, so an authentication has no user_id on either relying party. Added NOT
-- VALID so this file does not scan the table under its ACCESS EXCLUSIVE lock;
-- the next migration validates it.
ALTER TABLE ONLY user_webauthn_ceremonies
    DROP CONSTRAINT user_webauthn_ceremonies_user_id_check,
    ADD CONSTRAINT user_webauthn_ceremonies_user_id_check CHECK (((user_id IS NOT NULL) OR (ceremony = 'authentication'::text))) NOT VALID;
