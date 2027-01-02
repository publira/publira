-- The earlier schema refuses a Stripe subscription recorded as a test one, so
-- the rollback refuses too rather than turning it into a live one. Clear
-- is_test on those subscriptions, or delete them, first.
DO $$
DECLARE
    tests bigint;
BEGIN
    SELECT count(*) INTO tests FROM subscriptions WHERE provider = 'stripe' AND is_test;
    IF tests > 0 THEN
        RAISE EXCEPTION
            'cannot keep is_test to the stores again: % Stripe subscription(s) are recorded as test ones',
            tests;
    END IF;
END
$$;

ALTER TABLE ONLY subscriptions
    DROP CONSTRAINT subscriptions_provider_check,
    ADD CONSTRAINT subscriptions_provider_check CHECK (((provider = ANY (ARRAY['stripe'::text, 'app_store'::text, 'google_play'::text])) AND ((provider = 'stripe'::text) = (stripe_customer_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (stripe_subscription_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (stripe_price_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (store_subscription_id IS NULL)) AND ((provider = 'stripe'::text) = (store_product_id IS NULL)) AND ((NOT is_test) OR (provider <> 'stripe'::text)))) NOT VALID;

ALTER TABLE ONLY subscriptions
    VALIDATE CONSTRAINT subscriptions_provider_check;

ALTER TABLE subscriptions
    DROP COLUMN ended_at;
