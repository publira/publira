ALTER TABLE ONLY platform_users
    DROP CONSTRAINT platform_users_email_lowercase_check;

ALTER TABLE ONLY users
    DROP CONSTRAINT users_email_lowercase_check;
