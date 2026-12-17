-- A tenant's domain, admin domain, and image domain are stored from this
-- release on in the one form a request names them in: in lower case and
-- without the trailing dot of a fully qualified name. The web apps lower-case
-- the host of a request before looking a tenant up and compare it exactly, so
-- a host stored in another form reaches no request, and the hosts already
-- stored are brought into that form here. Only ASCII letters are lowered, as
-- the "C" collation does: a host a request can name is ASCII.
--
-- A tenant whose hosts would then equal a host another tenant serves, as its
-- domain, its console host, or its image host, keeps them as stored. Only one
-- tenant can answer a host, and when the other one stores it in the form a
-- request names, that is the tenant answering it today, whose site moving
-- this one onto it would take; an operator gives one of the two another host
-- instead. The lock is the one every write of a host takes, so no tenant takes
-- a host while it is being compared.
DO $$
DECLARE
    t record;
    next_domain text;
    next_admin_domain text;
    next_image_domain text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_hosts', 0));
    FOR t IN SELECT id, domain, admin_domain, image_domain FROM tenants ORDER BY created_at, id LOOP
        next_domain := lower(rtrim(t.domain, '.') COLLATE "C");
        next_admin_domain := lower(rtrim(t.admin_domain, '.') COLLATE "C");
        next_image_domain := lower(rtrim(t.image_domain, '.') COLLATE "C");
        CONTINUE WHEN next_domain = t.domain
            AND next_admin_domain IS NOT DISTINCT FROM t.admin_domain
            AND next_image_domain IS NOT DISTINCT FROM t.image_domain;
        CONTINUE WHEN next_domain = '' OR next_admin_domain = '' OR next_image_domain = '';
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
                AND taken.host IN (next_domain, COALESCE(next_admin_domain, 'admin.' || next_domain), next_image_domain)
        );
        UPDATE tenants
        SET domain = next_domain,
            admin_domain = next_admin_domain,
            image_domain = next_image_domain
        WHERE id = t.id;
    END LOOP;
END
$$;
