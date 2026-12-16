-- INDEX: user_email_verification_tokens idx_user_email_verification_tokens_expires_at
-- What the MFA challenge purge finds the links past their retention by, so a
-- chunk of it does not scan every link a reader was ever sent.
--
-- CONCURRENTLY, so building it does not block the sign-ups that keep writing
-- links, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_user_email_verification_tokens_expires_at ON user_email_verification_tokens USING btree (expires_at);
