-- A validated constraint cannot be marked NOT VALID again, so it is recreated
-- as 20270102095352_console_passkey_sign_in left it.
ALTER TABLE ONLY user_webauthn_ceremonies
    DROP CONSTRAINT user_webauthn_ceremonies_user_id_check,
    ADD CONSTRAINT user_webauthn_ceremonies_user_id_check CHECK (((user_id IS NOT NULL) OR (ceremony = 'authentication'::text))) NOT VALID;
