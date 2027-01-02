-- Fills in ended_at and is_test for the subscriptions recorded before either
-- was, in a migration of its own so the updates do not hold the ACCESS
-- EXCLUSIVE lock the column's addition takes.

-- A store subscription's period ends where the subscription does, and so does
-- the period of a Stripe one that was set to cancel at its end and recorded
-- canceled only after it. When any other Stripe subscription was canceled is
-- not recorded, so it keeps NULL rather than a guess.
UPDATE subscriptions
SET ended_at = current_period_end
WHERE status = 'canceled'
    AND current_period_end IS NOT NULL
    AND (
        provider <> 'stripe'
        OR (
            cancel_at_period_end
            AND current_period_end <= updated_at
        )
    );

-- Stripe's test mode and its live mode share no subscription, so one paid in
-- test mode is a test one.
UPDATE subscriptions s
SET is_test = true
WHERE s.provider = 'stripe'
    AND EXISTS (
        SELECT 1
        FROM subscription_payments sp
        WHERE sp.tenant_id = s.tenant_id
            AND sp.subscription_id = s.id
            AND sp.is_test
    );
