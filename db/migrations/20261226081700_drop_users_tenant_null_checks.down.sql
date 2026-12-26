-- NOT VALID, so that the scan is not made under the ACCESS EXCLUSIVE lock this
-- takes. The next down migration validates them.
ALTER TABLE ONLY users
    ADD CONSTRAINT users_icon_preset_id_tenant_check CHECK (((icon_preset_id IS NULL) OR (tenant_id IS NOT NULL))) NOT VALID,
    ADD CONSTRAINT users_icon_image_id_tenant_check CHECK (((icon_image_id IS NULL) OR (tenant_id IS NOT NULL))) NOT VALID,
    ADD CONSTRAINT users_tenant_id_not_null_check CHECK ((tenant_id IS NOT NULL)) NOT VALID;
