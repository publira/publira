-- INDEX: platform_user_mfa_used_challenges idx_platform_user_mfa_used_challenges_platform_user_id
-- What the cascade from a deleted operator finds their used challenges by, so
-- deleting an operator does not scan every challenge still short of its expiry.
--
-- CONCURRENTLY, so building it does not block the sign-ins that keep spending
-- challenges, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_platform_user_mfa_used_challenges_platform_user_id ON platform_user_mfa_used_challenges USING btree (platform_user_id);
