-- Brings every host a tenant stores into the form the server writes one in: in
-- lower case, as the "C" collation lowers ASCII letters alone, and without the
-- trailing dot of a fully qualified name, which comes before a port when there
-- is one. The release before resolves a request that names the dotted host to a
-- tenant stored without the dot, so it goes on serving every tenant this
-- moves.
--
-- A host claimed twice in that form stays as stored: by two tenants, each as
-- its domain, its console host, which is admin.{domain} when it stores none,
-- or its image host, or by one tenant as two of its own. Only one of them can
-- answer the host, and which one is the operator's to say. A domain also stays
-- when the console host it implies is claimed twice, because moving the one
-- moves the other. A claim is the same in either form, so the order hosts are
-- moved in decides nothing. A host with nothing but dots before its port has
-- no name to keep, and stays too.
--
-- The lock is the one every write of a host takes, in a statement of its own
-- so that the update sees what the write that held it before committed.
SELECT pg_advisory_xact_lock(hashtextextended('tenant_hosts', 0));

WITH claims AS (
    SELECT t.id,
        c.field,
        c.host,
        c.host !~ '^(:|$)' AND count(*) OVER (PARTITION BY c.host) = 1 AS free
    FROM tenants t
    CROSS JOIN LATERAL (
        SELECT v.field,
            lower(regexp_replace(v.stored, '\.+(:[0-9]+)?$', '\1') COLLATE "C") AS host
        FROM (
            VALUES
                ('domain', t.domain::text),
                ('admin_domain', t.admin_domain::text),
                ('implied_console', CASE WHEN t.admin_domain IS NULL THEN 'admin.' || t.domain END),
                ('image_domain', t.image_domain::text)
        ) AS v(field, stored)
        WHERE v.stored IS NOT NULL
    ) c
),
moved AS (
    SELECT id,
        max(host) FILTER (WHERE field = 'domain') AS domain,
        bool_and(free) FILTER (WHERE field IN ('domain', 'implied_console')) AS domain_free,
        max(host) FILTER (WHERE field = 'admin_domain' AND free) AS admin_domain,
        max(host) FILTER (WHERE field = 'image_domain' AND free) AS image_domain
    FROM claims
    GROUP BY id
)
UPDATE tenants t
SET domain = CASE WHEN m.domain_free THEN m.domain ELSE t.domain END,
    admin_domain = COALESCE(m.admin_domain, t.admin_domain),
    image_domain = COALESCE(m.image_domain, t.image_domain)
FROM moved m
WHERE m.id = t.id
    AND (
        (m.domain_free AND m.domain <> t.domain)
        OR m.admin_domain <> t.admin_domain
        OR m.image_domain <> t.image_domain
    );
