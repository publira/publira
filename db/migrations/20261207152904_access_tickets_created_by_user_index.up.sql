-- INDEX: access_tickets idx_access_tickets_tenant_id_created_by_user_id
-- What finds the tickets a staff member granted when their account is deleted
-- and the foreign key clears created_by_user_id. Every account deletion runs
-- that lookup, a reader's too, so without it each one walks every ticket of the
-- tenant. Partial, because most tickets are not granted by staff.
--
-- CONCURRENTLY, so building it does not block the tickets readers keep
-- unlocking, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_access_tickets_tenant_id_created_by_user_id ON access_tickets USING btree (tenant_id, created_by_user_id) WHERE (created_by_user_id IS NOT NULL);
