-- COLUMN: users tenant_id
-- The validated users_tenant_id_not_null_check proves that no row holds NULL,
-- so SET NOT NULL takes its ACCESS EXCLUSIVE lock without reading the table.
ALTER TABLE ONLY users
    ALTER COLUMN tenant_id SET NOT NULL;

-- INDEX: idx_users_tenant_id_email, idx_users_tenant_id_canonical_email
-- The indexes the two previous migrations built take the names of the partial
-- ones, which later migrations drop. The server tells an address that is taken
-- from any other unique violation by the name idx_users_tenant_id_email. Until
-- the partial index is dropped, PostgreSQL checks it first and reports its new
-- name, so an account created with a taken address in that time is still
-- refused, only without the address being named as the reason.
ALTER INDEX idx_users_tenant_id_email RENAME TO idx_users_tenant_id_email_partial;
ALTER INDEX idx_users_tenant_id_email_whole RENAME TO idx_users_tenant_id_email;

ALTER INDEX idx_users_tenant_id_canonical_email RENAME TO idx_users_tenant_id_canonical_email_partial;
ALTER INDEX idx_users_tenant_id_canonical_email_whole RENAME TO idx_users_tenant_id_canonical_email;
