-- Fails once two tenants hold a purchase with the same checkout id, which the
-- up migration exists to allow.
CREATE UNIQUE INDEX purchases_provider_checkout_id_key ON purchases USING btree (provider, provider_checkout_id);

ALTER TABLE ONLY purchases
    ADD CONSTRAINT purchases_provider_checkout_id_key UNIQUE USING INDEX purchases_provider_checkout_id_key;
