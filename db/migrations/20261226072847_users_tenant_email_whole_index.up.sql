-- INDEX: idx_users_tenant_id_email_whole
-- idx_users_tenant_id_email without its WHERE (tenant_id IS NOT NULL), which
-- leaves nothing out once no user is without a tenant.
-- 20261226072850_users_tenant_id_not_null puts it in the place of that index,
-- under its name.
--
-- CONCURRENTLY, so building it does not block the sign-ups readers keep
-- making, which is also why this statement is the whole file.
CREATE UNIQUE INDEX CONCURRENTLY idx_users_tenant_id_email_whole ON users USING btree (tenant_id, email);
