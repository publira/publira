-- INDEX: store_subscription_intents idx_store_subscription_intents_tenant_user_id
-- What the cascade from a deleted account finds its store subscription intents
-- by. The index that leads with the reader is partial on consumed_at, which the
-- cascade's lookup does not name, so without it deleting an account walks every
-- intent of the tenant.
--
-- CONCURRENTLY, so building it does not block the intents readers keep opening
-- at checkout, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_store_subscription_intents_tenant_user_id ON store_subscription_intents USING btree (tenant_id, user_id);
