-- A validated constraint cannot be marked NOT VALID again, so each is recreated
-- as 20261212154234_email_lowercase_checks left it.
ALTER TABLE ONLY platform_users
    DROP CONSTRAINT platform_users_email_lowercase_check,
    ADD CONSTRAINT platform_users_email_lowercase_check CHECK (((email)::text = lower((email)::text COLLATE pg_c_utf8))) NOT VALID;

ALTER TABLE ONLY users
    DROP CONSTRAINT users_email_lowercase_check,
    ADD CONSTRAINT users_email_lowercase_check CHECK (((email)::text = lower((email)::text COLLATE pg_c_utf8))) NOT VALID;
