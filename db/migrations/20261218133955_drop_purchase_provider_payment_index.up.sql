-- INDEX: idx_purchases_provider_payment_id
-- A payment is one purchase of its tenant, which
-- idx_purchases_tenant_provider_payment_id keeps, and every lookup by the
-- payment names the tenant beside it. Keyed by the provider's ids alone, this
-- one refused a payment of a tenant that carried an id another tenant already
-- holds.
--
-- CONCURRENTLY, so dropping it does not block the purchases a storefront keeps
-- writing, which is also why this statement is the whole file.
DROP INDEX CONCURRENTLY idx_purchases_provider_payment_id;
