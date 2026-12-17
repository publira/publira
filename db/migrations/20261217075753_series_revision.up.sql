-- Version a series so a save from the console can state which version it was
-- made from.
--
-- UpdateSeries writes the title, the publication, the credits and their
-- shares, the genres, and the tags as the request holds them. Without a
-- version, a save from a screen read before another one committed silently
-- reverts that other save. Every UpdateSeries bumps this counter, and one that
-- states a stale one is refused. series.updated_at cannot serve: the eye-catch
-- writes and a deleted translation move it too, for the sitemap.
ALTER TABLE ONLY series
    ADD COLUMN revision bigint DEFAULT 1 NOT NULL,
    ADD CONSTRAINT series_revision_positive_check CHECK ((revision > 0));
