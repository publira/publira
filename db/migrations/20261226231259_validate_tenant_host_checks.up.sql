-- Validates the CHECK constraints 20261226231257_tenant_host_checks added NOT
-- VALID. It is a file of its own because golang-migrate runs one file as one
-- transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE,
-- which lets reads and writes go on while it scans the table.
ALTER TABLE ONLY tenants
    VALIDATE CONSTRAINT tenants_domain_normalized_check,
    VALIDATE CONSTRAINT tenants_admin_domain_normalized_check,
    VALIDATE CONSTRAINT tenants_image_domain_normalized_check;
