CREATE INDEX CONCURRENTLY idx_users_tenant_id_canonical_email_partial ON users USING btree (tenant_id, canonical_email(email)) WHERE (tenant_id IS NOT NULL);
