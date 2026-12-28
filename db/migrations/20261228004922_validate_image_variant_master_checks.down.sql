-- A validated constraint cannot be marked NOT VALID again, so each is recreated
-- as 20261228004921_image_variant_masters left it.
ALTER TABLE ONLY series_image_variants
    DROP CONSTRAINT series_image_variants_master_check,
    ADD CONSTRAINT series_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

ALTER TABLE ONLY label_image_variants
    DROP CONSTRAINT label_image_variants_master_check,
    ADD CONSTRAINT label_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

ALTER TABLE ONLY genre_image_variants
    DROP CONSTRAINT genre_image_variants_master_check,
    ADD CONSTRAINT genre_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

ALTER TABLE ONLY episode_image_variants
    DROP CONSTRAINT episode_image_variants_master_check,
    ADD CONSTRAINT episode_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

ALTER TABLE ONLY episode_eye_catch_image_variants
    DROP CONSTRAINT episode_eye_catch_image_variants_master_check,
    ADD CONSTRAINT episode_eye_catch_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

ALTER TABLE ONLY volume_cover_image_variants
    DROP CONSTRAINT volume_cover_image_variants_master_check,
    ADD CONSTRAINT volume_cover_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

ALTER TABLE ONLY campaign_banner_image_variants
    DROP CONSTRAINT campaign_banner_image_variants_master_check,
    ADD CONSTRAINT campaign_banner_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;
