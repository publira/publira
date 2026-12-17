-- A tenant's domain, admin domain, and image domain are stored from this
-- release on in the one form a request names them in: in lower case and
-- without the trailing dot of a fully qualified name. The web apps lower-case
-- the host of a request before looking a tenant up and compare it exactly, so
-- a host stored with an upper-case letter reaches no request, and the hosts
-- already stored are lowered here. Only ASCII letters are lowered, as the "C"
-- collation does: a host a request can name is ASCII.
--
-- A trailing dot is kept. A browser sends it in the host of a request for the
-- dotted name, so a tenant stored with one is reached by those requests today
-- and would stop being reached without it.
--
-- A tenant keeps its hosts as stored when, once lowered, they would equal a
-- host another tenant serves, as its domain, its console host, or its image
-- host, or when two of its own would become one, compared as the host check
-- compares them: without letter case or a trailing dot. Only one tenant can
-- answer a host, and when the other one stores it in the form a request names,
-- that is the tenant answering it today, whose site moving this one onto it
-- would take; and a tenant whose site and console answered on one host would
-- have its console's image requests served as its site's. An operator gives
-- one of them another host instead. The lock is the one every write of a host
-- takes, so no tenant takes a host while it is being compared.
DO $$
DECLARE
    t record;
    next_domain text;
    next_admin_domain text;
    next_image_domain text;
    site_host text;
    console_host text;
    image_host text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_hosts', 0));
    FOR t IN SELECT id, domain, admin_domain, image_domain FROM tenants ORDER BY created_at, id LOOP
        next_domain := lower(t.domain COLLATE "C");
        next_admin_domain := lower(t.admin_domain COLLATE "C");
        next_image_domain := lower(t.image_domain COLLATE "C");
        CONTINUE WHEN next_domain = t.domain
            AND next_admin_domain IS NOT DISTINCT FROM t.admin_domain
            AND next_image_domain IS NOT DISTINCT FROM t.image_domain;
        site_host := rtrim(next_domain, '.');
        console_host := rtrim(COALESCE(next_admin_domain, 'admin.' || next_domain), '.');
        image_host := rtrim(next_image_domain, '.');
        CONTINUE WHEN site_host = console_host OR image_host IN (site_host, console_host);
        CONTINUE WHEN EXISTS (
            SELECT 1
            FROM tenants o
            CROSS JOIN LATERAL (
                VALUES
                    (lower(rtrim(o.domain, '.') COLLATE "C")),
                    (lower(rtrim(COALESCE(o.admin_domain, 'admin.' || o.domain), '.') COLLATE "C")),
                    (lower(rtrim(o.image_domain, '.') COLLATE "C"))
            ) AS taken(host)
            WHERE o.id <> t.id
                AND taken.host IN (site_host, console_host, image_host)
        );
        UPDATE tenants
        SET domain = next_domain,
            admin_domain = next_admin_domain,
            image_domain = next_image_domain
        WHERE id = t.id;
    END LOOP;
END
$$;
