-- INDEX: idx_subscription_payments_tenant_counted_at
-- The payments that fall in a month, which its statement counts: a payment
-- falls at the later of the end of its period and when it was recorded. Alone
-- in its migration, and CONCURRENTLY, so it waits for no lock a webhook's
-- writes hold.
CREATE INDEX CONCURRENTLY idx_subscription_payments_tenant_counted_at ON subscription_payments USING btree (tenant_id, GREATEST(period_end, created_at));
