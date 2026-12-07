-- INDEX: user_mfa_used_challenges idx_user_mfa_used_challenges_tenant_user_id
-- What the cascade from a deleted account finds its used challenges by, so
-- deleting an account does not scan every challenge still short of its expiry.
--
-- CONCURRENTLY, so building it does not block the sign-ins that keep spending
-- challenges, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_user_mfa_used_challenges_tenant_user_id ON user_mfa_used_challenges USING btree (tenant_id, user_id);
