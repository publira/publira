-- Validates the CHECK constraints 20261212154234_email_lowercase_checks added
-- NOT VALID. It is a file of its own because golang-migrate runs one file as
-- one transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE
-- EXCLUSIVE, which lets reads and writes go on while it scans each table.
ALTER TABLE ONLY users
    VALIDATE CONSTRAINT users_email_lowercase_check;

ALTER TABLE ONLY platform_users
    VALIDATE CONSTRAINT platform_users_email_lowercase_check;
