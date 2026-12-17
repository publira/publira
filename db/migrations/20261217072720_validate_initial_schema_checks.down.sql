-- A validated constraint cannot be marked NOT VALID again, so each is recreated
-- as 20261217072719_initial_schema_checks left it.
ALTER TABLE ONLY platform_audit_logs
    DROP CONSTRAINT platform_audit_logs_outcome_check,
    ADD CONSTRAINT platform_audit_logs_outcome_check CHECK (((outcome)::text = ANY (ARRAY['success'::text, 'failure'::text]))) NOT VALID,
    DROP CONSTRAINT platform_audit_logs_actor_role_check,
    ADD CONSTRAINT platform_audit_logs_actor_role_check CHECK (((actor_role)::text = ANY (ARRAY['platform_super_admin'::text, 'platform_operator'::text, 'platform_auditor'::text, 'system'::text]))) NOT VALID;

ALTER TABLE ONLY audit_logs
    DROP CONSTRAINT audit_logs_outcome_check,
    ADD CONSTRAINT audit_logs_outcome_check CHECK (((outcome)::text = ANY (ARRAY['success'::text, 'failure'::text]))) NOT VALID,
    DROP CONSTRAINT audit_logs_actor_role_check,
    ADD CONSTRAINT audit_logs_actor_role_check CHECK (((actor_role)::text = ANY (ARRAY['tenant_admin'::text, 'tenant_editor'::text, 'tenant_auditor'::text, 'system'::text, 'api_key'::text]))) NOT VALID;

ALTER TABLE ONLY platform_user_roles
    DROP CONSTRAINT platform_user_roles_role_check,
    ADD CONSTRAINT platform_user_roles_role_check CHECK (((role)::text = ANY (ARRAY['platform_super_admin'::text, 'platform_operator'::text, 'platform_auditor'::text]))) NOT VALID;

ALTER TABLE ONLY tenant_user_roles
    DROP CONSTRAINT tenant_user_roles_role_check,
    ADD CONSTRAINT tenant_user_roles_role_check CHECK (((role)::text = ANY (ARRAY['tenant_admin'::text, 'tenant_editor'::text, 'tenant_auditor'::text]))) NOT VALID;

ALTER TABLE ONLY purchases
    DROP CONSTRAINT purchases_refunded_amount_check,
    ADD CONSTRAINT purchases_refunded_amount_check CHECK (((refunded_amount >= 0) AND (refunded_amount <= price_at_purchase))) NOT VALID,
    DROP CONSTRAINT purchases_price_at_purchase_check,
    ADD CONSTRAINT purchases_price_at_purchase_check CHECK ((price_at_purchase >= 0)) NOT VALID;

ALTER TABLE ONLY episode_listings
    DROP CONSTRAINT episode_listings_price_check,
    ADD CONSTRAINT episode_listings_price_check CHECK ((price >= 0)) NOT VALID;
