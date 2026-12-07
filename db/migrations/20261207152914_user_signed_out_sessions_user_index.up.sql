-- INDEX: user_signed_out_sessions idx_user_signed_out_sessions_tenant_user_id
-- What the cascade from a deleted account finds its signed-out sessions by, so
-- deleting an account does not scan every session still short of its expiry.
--
-- CONCURRENTLY, so building it does not block the sign-outs readers keep
-- recording, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_user_signed_out_sessions_tenant_user_id ON user_signed_out_sessions USING btree (tenant_id, user_id);
