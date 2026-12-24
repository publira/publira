-- INDEX: idx_platform_user_email_change_tokens_current_token
-- platform_user_email_change_tokens_current_email_token_hash_key,
-- the unique index on current_email_token_hash, answers every lookup by it, so this
-- one only makes each write maintain a second index.
--
-- CONCURRENTLY, so dropping it does not block reads or writes of the table,
-- which is also why this statement is the whole file.
DROP INDEX CONCURRENTLY IF EXISTS idx_platform_user_email_change_tokens_current_token;
