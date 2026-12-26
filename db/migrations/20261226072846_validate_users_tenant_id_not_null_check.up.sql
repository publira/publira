-- Validates the constraint the previous migration added NOT VALID. It is a
-- file of its own because golang-migrate runs one file as one transaction:
-- validated alongside the ADD CONSTRAINT, the scan of users would still be held
-- under that statement's ACCESS EXCLUSIVE lock. On its own, VALIDATE CONSTRAINT
-- takes SHARE UPDATE EXCLUSIVE on users, which lets reads and writes go on.
--
-- A user without a tenant, which only a write made by hand can have left, fails
-- it. Nothing says which tenant such a row was meant for, or that it can be
-- deleted, so it is left for the operator to settle.
ALTER TABLE ONLY users
    VALIDATE CONSTRAINT users_tenant_id_not_null_check;
