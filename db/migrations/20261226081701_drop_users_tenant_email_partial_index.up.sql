-- The partial index that idx_users_tenant_id_email took the place of.
--
-- CONCURRENTLY, so that neither dropping it nor building it again on the way
-- down blocks writes to users, which is also why this statement is the whole
-- file.
DROP INDEX CONCURRENTLY IF EXISTS idx_users_tenant_id_email_partial;
