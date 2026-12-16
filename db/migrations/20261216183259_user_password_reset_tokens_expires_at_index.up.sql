-- INDEX: user_password_reset_tokens idx_user_password_reset_tokens_expires_at
-- What the MFA challenge purge finds the links past their retention by, so a
-- chunk of it does not scan every link an account was ever sent.
--
-- CONCURRENTLY, so building it does not block the password reset requests that
-- keep writing links, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_user_password_reset_tokens_expires_at ON user_password_reset_tokens USING btree (expires_at);
