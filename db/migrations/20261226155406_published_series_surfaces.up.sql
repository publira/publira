-- VIEW: series_surfaces
-- One row per series and surface it may be shown on. A read names its surface
-- ('web' or 'app') and keeps the series that have a row for it.
--
-- series is read once and joined to the two surfaces, rather than read in one
-- branch of a UNION ALL per surface. An EXISTS on such a union reads every
-- series of the tenant before it answers for one, while the join is looked up
-- by the series' primary key, so a query that lists a page or counts a label's
-- series reads only those.
--
-- security_invoker keeps the row-level security of series the caller's own;
-- without it the view would run with the rights of the role that applies
-- migrations, which bypasses RLS.
CREATE OR REPLACE VIEW series_surfaces WITH (security_invoker = true) AS
SELECT s.id AS series_id,
    s.tenant_id,
    v.surface
FROM series s
    JOIN (
        SELECT 'web'::text AS surface
        UNION ALL
        SELECT 'app'::text AS surface
    ) v ON s.availability = ANY (ARRAY['all'::text, v.surface]);

-- VIEW: published_series_surfaces
-- One row per series and surface on which a reader can open it now: the series
-- is public, its publication time has passed, and it is shown on that surface.
-- A read that answers one surface keeps the rows for it; a read that asks
-- whether a reader can open the series anywhere asks for any row.
--
-- It is to a series what published_episode_surfaces is to an episode: the rule
-- is held here so that a query does not spell it out again and drift from the
-- others.
--
-- security_invoker is declared for the reason series_surfaces declares it.
CREATE VIEW published_series_surfaces WITH (security_invoker = true) AS
SELECT ss.series_id,
    ss.tenant_id,
    ss.surface
FROM series_surfaces ss
    JOIN series s ON s.tenant_id = ss.tenant_id
        AND s.id = ss.series_id
WHERE s.is_published = true
    AND s.published_at IS NOT NULL
    AND s.published_at <= NOW();
