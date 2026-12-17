-- INDEX: platform_user_password_reset_tokens idx_platform_user_password_reset_tokens_expires_at
-- What the MFA challenge purge finds the expired operator password reset
-- links by, so a chunk of it does not scan every link an operator was sent.
--
-- CONCURRENTLY, so building it does not block the password reset requests
-- that keep writing rows, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_platform_user_password_reset_tokens_expires_at ON platform_user_password_reset_tokens USING btree (expires_at);
