-- The default recorded the Stripe subscriptions of a release whose insert named
-- no provider. Every insert names one now, and one that forgets it is refused
-- rather than recorded as Stripe's.
ALTER TABLE subscriptions
    ALTER COLUMN provider DROP DEFAULT;
