DROP VIEW published_series_surfaces;

CREATE OR REPLACE VIEW series_surfaces WITH (security_invoker = true) AS
SELECT s.id AS series_id,
    s.tenant_id,
    'web'::text AS surface
FROM series s
WHERE s.availability = ANY (ARRAY['all'::text, 'web'::text])
UNION ALL
SELECT s.id AS series_id,
    s.tenant_id,
    'app'::text AS surface
FROM series s
WHERE s.availability = ANY (ARRAY['all'::text, 'app'::text]);
