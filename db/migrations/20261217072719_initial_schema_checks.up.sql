-- The amounts, roles, and audit outcomes of the initial schema get the CHECK
-- constraints the tables created since already carry, so the database refuses
-- a negative price or a role nobody grants rather than storing it. The server
-- refuses such values before it writes them, and every release that has
-- written to these columns wrote only what the constraints accept.
--
-- Added NOT VALID so this file takes its ACCESS EXCLUSIVE locks without
-- scanning a table; the next migration validates them under a lock that lets
-- reads and writes go on.

-- CONSTRAINT: episode_listings episode_listings_price_check
-- Zero is a free episode.
ALTER TABLE ONLY episode_listings
    ADD CONSTRAINT episode_listings_price_check CHECK ((price >= 0)) NOT VALID;

-- CONSTRAINT: purchases purchases_price_at_purchase_check
-- Zero is a purchase that took no payment, such as one paid with coins granted
-- without one.
--
-- CONSTRAINT: purchases purchases_refunded_amount_check
-- A refund takes back at most what the purchase was paid. price_at_purchase is
-- what the reader paid, tax included, so it is the bound.
ALTER TABLE ONLY purchases
    ADD CONSTRAINT purchases_price_at_purchase_check CHECK ((price_at_purchase >= 0)) NOT VALID,
    DROP CONSTRAINT purchases_refunded_amount_check,
    ADD CONSTRAINT purchases_refunded_amount_check CHECK (((refunded_amount >= 0) AND (refunded_amount <= price_at_purchase))) NOT VALID;

-- CONSTRAINT: tenant_user_roles tenant_user_roles_role_check
-- The roles server/internal/auth names for a tenant's staff. A misspelled one
-- would grant nothing, since every query compares the column to these.
ALTER TABLE ONLY tenant_user_roles
    ADD CONSTRAINT tenant_user_roles_role_check CHECK (((role)::text = ANY (ARRAY['tenant_admin'::text, 'tenant_editor'::text, 'tenant_auditor'::text]))) NOT VALID;

-- CONSTRAINT: platform_user_roles platform_user_roles_role_check
-- The roles server/internal/auth names for the platform's operators.
ALTER TABLE ONLY platform_user_roles
    ADD CONSTRAINT platform_user_roles_role_check CHECK (((role)::text = ANY (ARRAY['platform_super_admin'::text, 'platform_operator'::text, 'platform_auditor'::text]))) NOT VALID;

-- CONSTRAINT: audit_logs audit_logs_actor_role_check
-- A staff member's role, or 'system' and 'api_key', the two actors that are
-- not an account.
--
-- CONSTRAINT: audit_logs audit_logs_outcome_check
ALTER TABLE ONLY audit_logs
    ADD CONSTRAINT audit_logs_actor_role_check CHECK (((actor_role)::text = ANY (ARRAY['tenant_admin'::text, 'tenant_editor'::text, 'tenant_auditor'::text, 'system'::text, 'api_key'::text]))) NOT VALID,
    ADD CONSTRAINT audit_logs_outcome_check CHECK (((outcome)::text = ANY (ARRAY['success'::text, 'failure'::text]))) NOT VALID;

-- CONSTRAINT: platform_audit_logs platform_audit_logs_actor_role_check
-- An operator's role, or 'system' for a change made from publiractl.
--
-- CONSTRAINT: platform_audit_logs platform_audit_logs_outcome_check
ALTER TABLE ONLY platform_audit_logs
    ADD CONSTRAINT platform_audit_logs_actor_role_check CHECK (((actor_role)::text = ANY (ARRAY['platform_super_admin'::text, 'platform_operator'::text, 'platform_auditor'::text, 'system'::text]))) NOT VALID,
    ADD CONSTRAINT platform_audit_logs_outcome_check CHECK (((outcome)::text = ANY (ARRAY['success'::text, 'failure'::text]))) NOT VALID;
