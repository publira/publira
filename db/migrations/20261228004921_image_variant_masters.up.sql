-- An upload in a wide gamut or a high dynamic range is stored a second time, as
-- a master that keeps the colours its variants are brought out of, so that
-- renditions can be made of it later. Each variant names the master it was cut
-- from and the part of it, in the master's pixels, that it shows; variants of
-- one upload name the same object. The object is in the store the variant's
-- storage_provider names.
--
-- All of the columns are NULL for a variant no master was kept of: one in sRGB,
-- one stored before this migration, and one the previous release writes.

-- COLUMN: series_image_variants master_*
ALTER TABLE ONLY series_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: series_image_variants series_image_variants_master_check
ALTER TABLE ONLY series_image_variants
    ADD CONSTRAINT series_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

-- COLUMN: label_image_variants master_*
ALTER TABLE ONLY label_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: label_image_variants label_image_variants_master_check
ALTER TABLE ONLY label_image_variants
    ADD CONSTRAINT label_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

-- COLUMN: genre_image_variants master_*
ALTER TABLE ONLY genre_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: genre_image_variants genre_image_variants_master_check
ALTER TABLE ONLY genre_image_variants
    ADD CONSTRAINT genre_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

-- COLUMN: episode_image_variants master_*
ALTER TABLE ONLY episode_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: episode_image_variants episode_image_variants_master_check
ALTER TABLE ONLY episode_image_variants
    ADD CONSTRAINT episode_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

-- COLUMN: episode_eye_catch_image_variants master_*
ALTER TABLE ONLY episode_eye_catch_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: episode_eye_catch_image_variants episode_eye_catch_image_variants_master_check
ALTER TABLE ONLY episode_eye_catch_image_variants
    ADD CONSTRAINT episode_eye_catch_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

-- COLUMN: volume_cover_image_variants master_*
ALTER TABLE ONLY volume_cover_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: volume_cover_image_variants volume_cover_image_variants_master_check
ALTER TABLE ONLY volume_cover_image_variants
    ADD CONSTRAINT volume_cover_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;

-- COLUMN: campaign_banner_image_variants master_*
ALTER TABLE ONLY campaign_banner_image_variants
    ADD COLUMN master_object_key text,
    ADD COLUMN master_content_type character varying(255),
    ADD COLUMN master_x integer,
    ADD COLUMN master_y integer,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer;

-- CONSTRAINT: campaign_banner_image_variants campaign_banner_image_variants_master_check
ALTER TABLE ONLY campaign_banner_image_variants
    ADD CONSTRAINT campaign_banner_image_variants_master_check CHECK (((num_nonnulls(master_object_key, master_content_type, master_x, master_y, master_width, master_height) = ANY (ARRAY[0, 6])) AND (master_x >= 0) AND (master_y >= 0) AND (master_width > 0) AND (master_height > 0))) NOT VALID;
