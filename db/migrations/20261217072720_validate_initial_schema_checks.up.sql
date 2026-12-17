-- Validates the CHECK constraints 20261217072719_initial_schema_checks added
-- NOT VALID. It is a file of its own because golang-migrate runs one file as
-- one transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE
-- EXCLUSIVE, which lets reads and writes go on while it scans each table.
ALTER TABLE ONLY episode_listings
    VALIDATE CONSTRAINT episode_listings_price_check;

ALTER TABLE ONLY purchases
    VALIDATE CONSTRAINT purchases_price_at_purchase_check;

ALTER TABLE ONLY purchases
    VALIDATE CONSTRAINT purchases_refunded_amount_check;

ALTER TABLE ONLY tenant_user_roles
    VALIDATE CONSTRAINT tenant_user_roles_role_check;

ALTER TABLE ONLY platform_user_roles
    VALIDATE CONSTRAINT platform_user_roles_role_check;

ALTER TABLE ONLY audit_logs
    VALIDATE CONSTRAINT audit_logs_actor_role_check;

ALTER TABLE ONLY audit_logs
    VALIDATE CONSTRAINT audit_logs_outcome_check;

ALTER TABLE ONLY platform_audit_logs
    VALIDATE CONSTRAINT platform_audit_logs_actor_role_check;

ALTER TABLE ONLY platform_audit_logs
    VALIDATE CONSTRAINT platform_audit_logs_outcome_check;
