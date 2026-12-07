-- INDEX: coin_grants idx_coin_grants_tenant_id_user_id
-- What finds an account's coin grants when the account is deleted and the
-- foreign key clears user_id. The index that leads with the reader is partial
-- on the coins left, which that lookup does not name, so without it deleting an
-- account walks every grant of the tenant. Partial, so the grants a deleted
-- account left behind are not in it.
--
-- CONCURRENTLY, so building it does not block the grants readers keep buying
-- and spending, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_coin_grants_tenant_id_user_id ON coin_grants USING btree (tenant_id, user_id) WHERE (user_id IS NOT NULL);
