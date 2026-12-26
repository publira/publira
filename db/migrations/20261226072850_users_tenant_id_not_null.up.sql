-- COLUMN: users tenant_id
-- The validated users_tenant_id_not_null_check proves that no row holds NULL,
-- so SET NOT NULL takes its ACCESS EXCLUSIVE lock without reading the table.
-- The check is dropped after it, together with the two that refused an icon to
-- a user without a tenant, as NOT NULL now says what each of them did.
ALTER TABLE ONLY users
    ALTER COLUMN tenant_id SET NOT NULL;

ALTER TABLE ONLY users
    DROP CONSTRAINT users_tenant_id_not_null_check,
    DROP CONSTRAINT users_icon_image_id_tenant_check,
    DROP CONSTRAINT users_icon_preset_id_tenant_check;

-- INDEX: idx_users_tenant_id_email, idx_users_tenant_id_canonical_email
-- The indexes the two previous migrations built take the place and the names of
-- the partial ones in one transaction, because the server tells an address that
-- is taken from any other unique violation by the name
-- idx_users_tenant_id_email. Dropping an index and renaming one read no rows,
-- so neither holds the lock taken above for long.
DROP INDEX idx_users_tenant_id_email;
ALTER INDEX idx_users_tenant_id_email_whole RENAME TO idx_users_tenant_id_email;

DROP INDEX idx_users_tenant_id_canonical_email;
ALTER INDEX idx_users_tenant_id_canonical_email_whole RENAME TO idx_users_tenant_id_canonical_email;
