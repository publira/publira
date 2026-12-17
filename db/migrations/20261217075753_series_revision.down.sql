ALTER TABLE ONLY series
    DROP CONSTRAINT IF EXISTS series_revision_positive_check,
    DROP COLUMN IF EXISTS revision;
