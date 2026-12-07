-- INDEX: access_tickets idx_access_tickets_tenant_user_id
-- What the cascade from a deleted account finds its access tickets by. The
-- indexes that lead with the reader are partial on revoked_at, which the
-- cascade's lookup does not name, so without it deleting an account walks every
-- ticket of the tenant.
--
-- CONCURRENTLY, so building it does not block the tickets readers keep
-- unlocking, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_access_tickets_tenant_user_id ON access_tickets USING btree (tenant_id, user_id);
