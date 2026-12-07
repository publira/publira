-- INDEX: store_purchase_intents idx_store_purchase_intents_tenant_user_id
-- What the cascade from a deleted account finds its store purchase intents by.
-- The indexes that lead with the reader are partial on consumed_at, which the
-- cascade's lookup does not name, so without it deleting an account walks every
-- intent of the tenant.
--
-- CONCURRENTLY, so building it does not block the intents readers keep opening
-- at checkout, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_store_purchase_intents_tenant_user_id ON store_purchase_intents USING btree (tenant_id, user_id);
