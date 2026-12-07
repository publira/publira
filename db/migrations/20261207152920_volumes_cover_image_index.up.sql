-- INDEX: volumes idx_volumes_tenant_id_cover_image_id
-- What finds the volume electing a cover image when that image row is deleted
-- and the foreign key clears the election. Without it each cover image row the
-- orphan sweep deletes is a scan of every volume of the tenant. Partial,
-- because most volumes elect none.
--
-- CONCURRENTLY, so building it does not block the volumes staff keep editing,
-- which is also why this statement is the whole file.
CREATE INDEX CONCURRENTLY idx_volumes_tenant_id_cover_image_id ON volumes USING btree (tenant_id, cover_image_id) WHERE (cover_image_id IS NOT NULL);
