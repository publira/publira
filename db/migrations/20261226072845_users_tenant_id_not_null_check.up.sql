-- CONSTRAINT: users users_tenant_id_not_null_check
-- Every account belongs to a tenant: a platform operator is a row of
-- platform_users, and no release has created a user without a tenant. The
-- column allowed NULL all the same, and a row stored that way was shown to no
-- one by users_tenant_isolation and left out of the unique index on the
-- address.
--
-- 20261226072850_users_tenant_id_not_null declares the column NOT NULL. That
-- alone would read every row under the ACCESS EXCLUSIVE lock it takes, so this
-- check is added first and validated by the next migration, and the NOT NULL
-- then rests on it instead of reading the table.
ALTER TABLE ONLY users
    ADD CONSTRAINT users_tenant_id_not_null_check CHECK ((tenant_id IS NOT NULL)) NOT VALID;
