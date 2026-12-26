CREATE UNIQUE INDEX CONCURRENTLY idx_users_tenant_id_email_partial ON users USING btree (tenant_id, email) WHERE (tenant_id IS NOT NULL);
