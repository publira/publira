-- INDEX: platform_user_email_change_tokens idx_platform_user_email_change_tokens_expires_at
-- What the MFA challenge purge finds the expired operator email change
-- requests by, so a chunk of it does not scan every change of address an
-- operator ever asked for.
--
-- CONCURRENTLY, so building it does not block the email change requests that
-- keep writing rows, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_platform_user_email_change_tokens_expires_at ON platform_user_email_change_tokens USING btree (expires_at);
