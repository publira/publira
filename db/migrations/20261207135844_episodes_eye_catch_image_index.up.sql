-- INDEX: episodes idx_episodes_tenant_id_eye_catch_image_id
-- What finds the episode electing an eye-catch image when that image row is
-- deleted and the foreign key clears the election. Without it each image row
-- the orphan sweep deletes is a scan of every episode of the tenant. Partial,
-- because most episodes elect none.
--
-- CONCURRENTLY, so building it does not block the episodes staff keep
-- editing, which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_episodes_tenant_id_eye_catch_image_id ON episodes USING btree (tenant_id, eye_catch_image_id) WHERE (eye_catch_image_id IS NOT NULL);
