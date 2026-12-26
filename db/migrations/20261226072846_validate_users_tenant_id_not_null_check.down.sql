-- A validated constraint cannot be marked NOT VALID again, so it is recreated
-- as the previous migration left it.
ALTER TABLE ONLY users
    DROP CONSTRAINT users_tenant_id_not_null_check,
    ADD CONSTRAINT users_tenant_id_not_null_check CHECK ((tenant_id IS NOT NULL)) NOT VALID;
