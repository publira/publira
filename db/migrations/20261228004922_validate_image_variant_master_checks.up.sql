-- Validates the CHECK constraints 20261228004921_image_variant_masters added NOT
-- VALID. It is a file of its own because golang-migrate runs one file as one
-- transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE,
-- which lets reads and writes go on while it scans the tables.
ALTER TABLE ONLY series_image_variants
    VALIDATE CONSTRAINT series_image_variants_master_check;

ALTER TABLE ONLY label_image_variants
    VALIDATE CONSTRAINT label_image_variants_master_check;

ALTER TABLE ONLY genre_image_variants
    VALIDATE CONSTRAINT genre_image_variants_master_check;

ALTER TABLE ONLY episode_image_variants
    VALIDATE CONSTRAINT episode_image_variants_master_check;

ALTER TABLE ONLY episode_eye_catch_image_variants
    VALIDATE CONSTRAINT episode_eye_catch_image_variants_master_check;

ALTER TABLE ONLY volume_cover_image_variants
    VALIDATE CONSTRAINT volume_cover_image_variants_master_check;

ALTER TABLE ONLY campaign_banner_image_variants
    VALIDATE CONSTRAINT campaign_banner_image_variants_master_check;
