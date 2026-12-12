-- CONSTRAINT: users users_email_lowercase_check
-- CONSTRAINT: platform_users platform_users_email_lowercase_check
-- An address is stored in the one form emailaddress.Normalize answers,
-- lowercased with the case mapping of the builtin pg_c_utf8 collation, the one
-- Go's strings.ToLower applies, and any other form is refused. The lookups
-- still match an address in any case; with one form stored, comparing it
-- exactly becomes possible.
--
-- Added NOT VALID so this file takes its ACCESS EXCLUSIVE locks without
-- scanning either table; the next migration validates them under a lock that
-- lets reads and writes go on. The two migrations before left no address in
-- another form, and no process an install runs beside this release writes one.
ALTER TABLE ONLY users
    ADD CONSTRAINT users_email_lowercase_check CHECK (((email)::text = lower((email)::text COLLATE pg_c_utf8))) NOT VALID;

ALTER TABLE ONLY platform_users
    ADD CONSTRAINT platform_users_email_lowercase_check CHECK (((email)::text = lower((email)::text COLLATE pg_c_utf8))) NOT VALID;
