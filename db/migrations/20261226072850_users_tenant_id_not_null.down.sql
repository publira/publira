ALTER INDEX idx_users_tenant_id_canonical_email RENAME TO idx_users_tenant_id_canonical_email_whole;
CREATE INDEX idx_users_tenant_id_canonical_email ON users USING btree (tenant_id, canonical_email(email)) WHERE (tenant_id IS NOT NULL);

ALTER INDEX idx_users_tenant_id_email RENAME TO idx_users_tenant_id_email_whole;
CREATE UNIQUE INDEX idx_users_tenant_id_email ON users USING btree (tenant_id, email) WHERE (tenant_id IS NOT NULL);

ALTER TABLE ONLY users
    ADD CONSTRAINT users_icon_preset_id_tenant_check CHECK (((icon_preset_id IS NULL) OR (tenant_id IS NOT NULL))),
    ADD CONSTRAINT users_icon_image_id_tenant_check CHECK (((icon_image_id IS NULL) OR (tenant_id IS NOT NULL))),
    ADD CONSTRAINT users_tenant_id_not_null_check CHECK ((tenant_id IS NOT NULL));

ALTER TABLE ONLY users
    ALTER COLUMN tenant_id DROP NOT NULL;
