-- INDEX: platform_user_signed_out_sessions idx_platform_user_signed_out_sessions_platform_user_id
-- What the cascade from a deleted operator finds their signed-out sessions by,
-- so deleting an operator does not scan every session still short of its
-- expiry.
--
-- CONCURRENTLY, so building it does not block the sign-outs operators keep
-- recording, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_platform_user_signed_out_sessions_platform_user_id ON platform_user_signed_out_sessions USING btree (platform_user_id);
