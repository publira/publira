-- INDEX: genres idx_genres_tenant_id_eye_catch_image_id
-- What finds the genre electing an eye-catch image when that image row is
-- deleted and the foreign key clears the election, so the orphan sweep does
-- not scan the tenant's genres once per image row it deletes. Partial, because
-- most genres elect none.
--
-- CONCURRENTLY, so building it does not block the genres staff keep editing,
-- which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_genres_tenant_id_eye_catch_image_id ON genres USING btree (tenant_id, eye_catch_image_id) WHERE (eye_catch_image_id IS NOT NULL);
