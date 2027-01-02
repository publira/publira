-- INDEX: idx_episode_listings_tenant_in_review
-- The tenant's episodes waiting for a review decision, in the order of the time
-- they are to be published. idx_episode_listings_tenant_publication holds them
-- in the same order, but behind every episode the tenant has published, which
-- a read of the earliest ones would walk past first.
--
-- CONCURRENTLY, so building it does not block the editors scheduling and the
-- worker publishing episodes, which is also why this statement is the whole
-- file.
CREATE INDEX CONCURRENTLY idx_episode_listings_tenant_in_review ON episode_listings USING btree (tenant_id, scheduled_at, episode_id) WHERE (status = 'scheduled' AND review_state = 'in_review');
