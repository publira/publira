-- INDEX: store_purchase_intents idx_store_purchase_intents_tenant_id_episode_id
-- What the cascade from a deleted episode finds its store purchase intents by.
-- Every other index on the table leads with the reader, so without it deleting
-- an episode walks every intent of the tenant while the episode row stays
-- locked. Partial, because the intent of a coin pack names no episode.
--
-- CONCURRENTLY, so building it does not block the intents readers keep opening
-- at checkout, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_store_purchase_intents_tenant_id_episode_id ON store_purchase_intents USING btree (tenant_id, episode_id) WHERE (episode_id IS NOT NULL);
