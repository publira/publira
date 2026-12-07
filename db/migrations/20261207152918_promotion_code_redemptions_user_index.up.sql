-- INDEX: promotion_code_redemptions idx_promotion_code_redemptions_tenant_id_user_id
-- What finds an account's redemptions when the account is deleted and the
-- foreign key clears user_id. Every other index on the table leads with the
-- promotion code or the purchase, so without it deleting an account walks every
-- redemption of the tenant. Partial, so the redemptions a deleted account left
-- behind are not in it.
--
-- CONCURRENTLY, so building it does not block the redemptions readers keep
-- making, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_promotion_code_redemptions_tenant_id_user_id ON promotion_code_redemptions USING btree (tenant_id, user_id) WHERE (user_id IS NOT NULL);
