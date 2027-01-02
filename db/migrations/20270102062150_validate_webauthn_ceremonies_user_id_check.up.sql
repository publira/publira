-- Validates the CHECK constraint 20270102062149_console_passkey_sign_in added NOT
-- VALID. It is a file of its own because golang-migrate runs one file as one
-- transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE,
-- which lets reads and writes go on while it scans the table.
ALTER TABLE ONLY user_webauthn_ceremonies
    VALIDATE CONSTRAINT user_webauthn_ceremonies_user_id_check;
