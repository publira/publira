-- INDEX: idx_purchases_tenant_provider_payment_id
-- The lookup a refund or a dispute arrives by, which names the tenant beside
-- the provider's payment. Unique because one checkout has one payment behind
-- it, so a second purchase of the tenant claiming the same one would be a
-- duplicate entitlement for one payment; another tenant's payment is another
-- payment, whatever its id.
--
-- CONCURRENTLY, so building it does not block the purchases a storefront keeps
-- writing, which is also why this statement is the whole file.
CREATE UNIQUE INDEX CONCURRENTLY idx_purchases_tenant_provider_payment_id ON purchases USING btree (tenant_id, provider, provider_payment_id);
