ALTER TABLE ONLY campaign_banner_image_variants
    DROP CONSTRAINT campaign_banner_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;

ALTER TABLE ONLY volume_cover_image_variants
    DROP CONSTRAINT volume_cover_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;

ALTER TABLE ONLY episode_eye_catch_image_variants
    DROP CONSTRAINT episode_eye_catch_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;

ALTER TABLE ONLY episode_image_variants
    DROP CONSTRAINT episode_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;

ALTER TABLE ONLY genre_image_variants
    DROP CONSTRAINT genre_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;

ALTER TABLE ONLY label_image_variants
    DROP CONSTRAINT label_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;

ALTER TABLE ONLY series_image_variants
    DROP CONSTRAINT series_image_variants_master_check,
    DROP COLUMN master_object_key,
    DROP COLUMN master_content_type,
    DROP COLUMN master_x,
    DROP COLUMN master_y,
    DROP COLUMN master_width,
    DROP COLUMN master_height;
