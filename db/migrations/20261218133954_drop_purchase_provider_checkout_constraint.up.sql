-- CONSTRAINT: purchases purchases_provider_checkout_id_key
-- A checkout is one purchase of its tenant, which
-- purchases_tenant_provider_checkout_id_key keeps. Keyed by the provider's ids
-- alone, this one refused a checkout of a tenant that carried ids another
-- tenant already holds, and the release before no longer names it as a
-- conflict target. Dropping the constraint drops its index with it.
ALTER TABLE ONLY purchases
    DROP CONSTRAINT purchases_provider_checkout_id_key;
