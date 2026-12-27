-- A validated constraint cannot be marked NOT VALID again, so each is recreated
-- as 20261226231257_tenant_host_checks left it.
ALTER TABLE ONLY tenants
    DROP CONSTRAINT tenants_domain_normalized_check,
    DROP CONSTRAINT tenants_admin_domain_normalized_check,
    DROP CONSTRAINT tenants_image_domain_normalized_check,
    ADD CONSTRAINT tenants_domain_normalized_check CHECK (((domain)::text = lower(regexp_replace((domain)::text, '\.+(:[0-9]+)?$'::text, '\1'::text) COLLATE "C"))) NOT VALID,
    ADD CONSTRAINT tenants_admin_domain_normalized_check CHECK (((admin_domain)::text = lower(regexp_replace((admin_domain)::text, '\.+(:[0-9]+)?$'::text, '\1'::text) COLLATE "C"))) NOT VALID,
    ADD CONSTRAINT tenants_image_domain_normalized_check CHECK ((image_domain = lower(regexp_replace(image_domain, '\.+(:[0-9]+)?$'::text, '\1'::text) COLLATE "C"))) NOT VALID;
