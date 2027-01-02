-- A validated constraint cannot be marked NOT VALID again, so it is recreated
-- as the previous migration left it.
ALTER TABLE ONLY subscriptions
    DROP CONSTRAINT subscriptions_provider_check,
    ADD CONSTRAINT subscriptions_provider_check CHECK (((provider = ANY (ARRAY['stripe'::text, 'app_store'::text, 'google_play'::text])) AND ((provider = 'stripe'::text) = (stripe_customer_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (stripe_subscription_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (stripe_price_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (store_subscription_id IS NULL)) AND ((provider = 'stripe'::text) = (store_product_id IS NULL)))) NOT VALID;
