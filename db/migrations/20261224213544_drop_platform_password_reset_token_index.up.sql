-- INDEX: idx_platform_user_password_reset_tokens_token_hash
-- platform_user_password_reset_tokens_token_hash_key,
-- the unique index on token_hash, answers every lookup by it, so this
-- one only makes each write maintain a second index.
--
-- CONCURRENTLY, so dropping it does not block reads or writes of the table,
-- which is also why this statement is the whole file.
DROP INDEX CONCURRENTLY IF EXISTS idx_platform_user_password_reset_tokens_token_hash;
