ALTER TABLE ONLY platform_audit_logs
    DROP CONSTRAINT platform_audit_logs_outcome_check,
    DROP CONSTRAINT platform_audit_logs_actor_role_check;

ALTER TABLE ONLY audit_logs
    DROP CONSTRAINT audit_logs_outcome_check,
    DROP CONSTRAINT audit_logs_actor_role_check;

ALTER TABLE ONLY platform_user_roles
    DROP CONSTRAINT platform_user_roles_role_check;

ALTER TABLE ONLY tenant_user_roles
    DROP CONSTRAINT tenant_user_roles_role_check;

ALTER TABLE ONLY purchases
    DROP CONSTRAINT purchases_refunded_amount_check,
    ADD CONSTRAINT purchases_refunded_amount_check CHECK ((refunded_amount >= 0)),
    DROP CONSTRAINT purchases_price_at_purchase_check;

ALTER TABLE ONLY episode_listings
    DROP CONSTRAINT episode_listings_price_check;
