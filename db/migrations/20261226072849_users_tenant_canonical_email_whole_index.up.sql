-- INDEX: idx_users_tenant_id_canonical_email_whole
-- idx_users_tenant_id_canonical_email without its WHERE (tenant_id IS NOT
-- NULL), built beside it for the same reason as the index of the previous
-- migration and put in its place by the next one.
--
-- CONCURRENTLY, so building it does not block the sign-ups readers keep
-- making, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_users_tenant_id_canonical_email_whole ON users USING btree (tenant_id, canonical_email(email));
