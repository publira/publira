-- The partial index that idx_users_tenant_id_canonical_email took the place of,
-- dropped CONCURRENTLY in a file of its own as the one before it is.
DROP INDEX CONCURRENTLY IF EXISTS idx_users_tenant_id_canonical_email_partial;
