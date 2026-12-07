-- INDEX: episode_reading_positions idx_episode_reading_positions_tenant_episode_id
-- What the cascade from a deleted episode finds its reading positions by. The
-- other indexes on the table lead with the reader or the time a position
-- moved, so without it deleting an episode walks every position of the tenant
-- while the episode row stays locked.
--
-- CONCURRENTLY, so building it does not block the positions readers keep
-- saving, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_episode_reading_positions_tenant_episode_id ON episode_reading_positions USING btree (tenant_id, episode_id);
