-- INDEX: episode_comments idx_episode_comments_tenant_id_hidden_by
-- What finds the comments a moderator hid when their account is deleted and the
-- foreign key clears hidden_by. Every account deletion runs that lookup, a
-- reader's too, so without it each one walks every comment of the tenant.
-- Partial, because most comments are never hidden.
--
-- CONCURRENTLY, so building it does not block the comments readers keep
-- posting, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_episode_comments_tenant_id_hidden_by ON episode_comments USING btree (tenant_id, hidden_by) WHERE (hidden_by IS NOT NULL);
