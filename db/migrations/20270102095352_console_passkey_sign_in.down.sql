-- The older schema refuses a console sign-in that names no account.
DO $$
DECLARE
    ceremonies bigint;
BEGIN
    SELECT count(*) INTO ceremonies
    FROM user_webauthn_ceremonies
    WHERE user_id IS NULL
        AND relying_party = 'admin_console';
    IF ceremonies > 0 THEN
        RAISE EXCEPTION '% sign-ins to a tenant console with a passkey are still open; each expires after five minutes, and publiractl job purge-mfa-challenges then removes them', ceremonies;
    END IF;
END
$$;

ALTER TABLE ONLY user_webauthn_ceremonies
    DROP CONSTRAINT user_webauthn_ceremonies_user_id_check,
    ADD CONSTRAINT user_webauthn_ceremonies_user_id_check CHECK (((user_id IS NOT NULL) OR ((relying_party = 'site'::text) AND (ceremony = 'authentication'::text))));

ALTER TABLE user_webauthn_credentials
    DROP COLUMN sign_in_credentials_version;
