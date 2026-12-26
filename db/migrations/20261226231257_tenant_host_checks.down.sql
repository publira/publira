ALTER TABLE ONLY tenants
    DROP CONSTRAINT tenants_image_domain_normalized_check,
    DROP CONSTRAINT tenants_admin_domain_normalized_check,
    DROP CONSTRAINT tenants_domain_normalized_check;
