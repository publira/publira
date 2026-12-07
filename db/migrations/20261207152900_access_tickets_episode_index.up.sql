-- INDEX: access_tickets idx_access_tickets_tenant_episode_id
-- What the cascade from a deleted episode finds its access tickets by. Every
-- other index on the table leads with the reader, the public ID, or the time
-- staff granted a ticket, so without it deleting an episode walks every ticket
-- of the tenant while the episode row stays locked.
--
-- CONCURRENTLY, so building it does not block the tickets readers keep
-- unlocking, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_access_tickets_tenant_episode_id ON access_tickets USING btree (tenant_id, episode_id);
