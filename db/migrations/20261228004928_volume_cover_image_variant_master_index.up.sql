-- INDEX: idx_volume_cover_image_variants_master_object_key
-- The orphan image sweep asks of every object in the bucket whether a variant
-- names it as its master.
--
-- CONCURRENTLY, so building it does not block uploads, which is also why this
-- statement is the whole file.
CREATE INDEX CONCURRENTLY idx_volume_cover_image_variants_master_object_key ON volume_cover_image_variants USING btree (master_object_key) WHERE (master_object_key IS NOT NULL);
