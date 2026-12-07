-- INDEX: episode_reads idx_episode_reads_tenant_episode_id
-- What the cascade from a deleted episode finds its reads by. Every other index
-- on the table leads with the reader, so without it deleting an episode walks
-- every read of the tenant while the episode row stays locked.
--
-- CONCURRENTLY, so building it does not block the reads readers keep
-- recording, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_episode_reads_tenant_episode_id ON episode_reads USING btree (tenant_id, episode_id);
