-- The checks come first: validating them scans the table, which goes on beside
-- reads and writes only while DROP NOT NULL has not taken its lock yet.
ALTER TABLE ONLY users
    VALIDATE CONSTRAINT users_icon_preset_id_tenant_check;

ALTER TABLE ONLY users
    VALIDATE CONSTRAINT users_icon_image_id_tenant_check;

ALTER TABLE ONLY users
    VALIDATE CONSTRAINT users_tenant_id_not_null_check;

ALTER INDEX idx_users_tenant_id_canonical_email RENAME TO idx_users_tenant_id_canonical_email_whole;
ALTER INDEX idx_users_tenant_id_canonical_email_partial RENAME TO idx_users_tenant_id_canonical_email;

ALTER INDEX idx_users_tenant_id_email RENAME TO idx_users_tenant_id_email_whole;
ALTER INDEX idx_users_tenant_id_email_partial RENAME TO idx_users_tenant_id_email;

ALTER TABLE ONLY users
    ALTER COLUMN tenant_id DROP NOT NULL;
