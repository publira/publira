-- CONSTRAINT: tenants tenants_domain_normalized_check
-- CONSTRAINT: tenants tenants_admin_domain_normalized_check
-- CONSTRAINT: tenants tenants_image_domain_normalized_check
-- A tenant's hosts are stored in the one form
-- 20261224022857_tenant_hosts_undotted brought them into, without upper-case
-- ASCII letters and without a trailing dot, before a port as well, and any
-- other form is refused.
--
-- That migration left a host claimed twice as it was stored, for the operator
-- to say which claim keeps it. While one is left, this stops before it changes
-- anything: a constraint added beside such a row, NOT VALID or not, would
-- refuse every later write to it, a suspension included.
DO $$
DECLARE
    unsettled text;
BEGIN
    SELECT string_agg(DISTINCT t.public_id, ', ' ORDER BY t.public_id) INTO unsettled
    FROM tenants t
    CROSS JOIN LATERAL (VALUES (t.domain::text), (t.admin_domain::text), (t.image_domain::text)) AS h(stored)
    WHERE h.stored <> lower(regexp_replace(h.stored, '\.+(:[0-9]+)?$', '\1') COLLATE "C");
    IF unsettled IS NOT NULL THEN
        RAISE EXCEPTION 'tenants with a host in upper case or with a trailing dot: %. Give each host to one tenant as "Settle a host claimed twice" on the Upgrading page of the documentation describes', unsettled
            USING ERRCODE = 'check_violation';
    END IF;
END
$$;

-- Added NOT VALID so this file takes its ACCESS EXCLUSIVE lock without scanning
-- the table under it; the next migration validates them.
ALTER TABLE ONLY tenants
    ADD CONSTRAINT tenants_domain_normalized_check CHECK (((domain)::text = lower(regexp_replace((domain)::text, '\.+(:[0-9]+)?$'::text, '\1'::text) COLLATE "C"))) NOT VALID,
    ADD CONSTRAINT tenants_admin_domain_normalized_check CHECK (((admin_domain)::text = lower(regexp_replace((admin_domain)::text, '\.+(:[0-9]+)?$'::text, '\1'::text) COLLATE "C"))) NOT VALID,
    ADD CONSTRAINT tenants_image_domain_normalized_check CHECK ((image_domain = lower(regexp_replace(image_domain, '\.+(:[0-9]+)?$'::text, '\1'::text) COLLATE "C"))) NOT VALID;
