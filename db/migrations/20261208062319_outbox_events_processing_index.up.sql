-- INDEX: outbox_events idx_outbox_events_processing_updated_at
-- What the stale reclaim reads: the rows a worker claimed and left in
-- processing longer than the grace period. Done and dead rows are never
-- deleted, so without it every reclaim walks the whole table. Partial,
-- because only the rows of the attempts running right now are processing.
--
-- CONCURRENTLY, so building it does not block the outbox writes every
-- producing transaction makes, which is also why this statement is the whole
-- file.
CREATE INDEX CONCURRENTLY idx_outbox_events_processing_updated_at ON outbox_events USING btree (updated_at) WHERE ((status)::text = 'processing'::text);
