-- When a subscription ended, and whether a Stripe one is a test one, which the
-- console shows staff on the reader's page.
--
-- Both statements change the catalog alone: the column is nullable, so no row
-- is rewritten, and the CHECK constraint is added NOT VALID and validated by
-- the next migration. The one after it fills both in for the rows already here.

-- COLUMN: subscriptions ended_at
-- When the subscription ended, as Stripe or the store that bills it reports
-- it: the moment a subscription canceled at once stopped, which
-- current_period_end does not say. NULL while it goes on, for one that ended
-- with no end reported, and for one the previous release recorded the end of.
ALTER TABLE subscriptions
    ADD COLUMN ended_at timestamp with time zone;

-- CONSTRAINT: subscriptions subscriptions_provider_check
-- The same rule on whose ids a subscription names, without the clause that
-- kept is_test to the stores: Stripe says which of its subscriptions are in
-- test mode, and they are recorded as test ones like a store's. The previous
-- release's insert names no is_test for a Stripe subscription, which satisfies
-- this as well.
ALTER TABLE ONLY subscriptions
    DROP CONSTRAINT subscriptions_provider_check,
    ADD CONSTRAINT subscriptions_provider_check CHECK (((provider = ANY (ARRAY['stripe'::text, 'app_store'::text, 'google_play'::text])) AND ((provider = 'stripe'::text) = (stripe_customer_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (stripe_subscription_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (stripe_price_id IS NOT NULL)) AND ((provider = 'stripe'::text) = (store_subscription_id IS NULL)) AND ((provider = 'stripe'::text) = (store_product_id IS NULL)))) NOT VALID;
