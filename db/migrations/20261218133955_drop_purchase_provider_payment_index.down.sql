CREATE UNIQUE INDEX CONCURRENTLY idx_purchases_provider_payment_id ON purchases USING btree (provider, provider_payment_id);
