-- name: LockProviderPayment :exec
-- Serializes the writes about one payment of a provider for the rest of the
-- transaction: recording a subscription payment and applying the refund or the
-- dispute held for it, against matching a refund or a dispute to it or holding
-- one. Without it, one matched while the payment's insert is uncommitted finds
-- nothing and is held, and the insert finds nothing held, so it is never
-- applied.
SELECT pg_advisory_xact_lock(hashtextextended(
    'provider-payment:' || sqlc.arg('tenant_id')::uuid::text || ':' || sqlc.arg('provider')::text || ':' || sqlc.arg('provider_payment_id')::text,
    0
));

-- name: RecordSubscriptionPayment :one
-- Records an invoice Stripe reports paid, on the subscription and the plan it
-- is recorded on. A redelivered notification of the same invoice matches the
-- row already here and records nothing, which the caller reads as an empty
-- result.
INSERT INTO subscription_payments (
    id,
    tenant_id,
    subscription_id,
    plan_id,
    stripe_invoice_id,
    stripe_payment_intent_id,
    amount,
    currency,
    period_start,
    period_end,
    paid_at,
    is_test
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('subscription_id'),
    sqlc.arg('plan_id'),
    sqlc.arg('stripe_invoice_id'),
    sqlc.narg('stripe_payment_intent_id'),
    sqlc.arg('amount'),
    sqlc.arg('currency'),
    sqlc.arg('period_start'),
    sqlc.arg('period_end'),
    sqlc.arg('paid_at'),
    sqlc.arg('is_test')
)
ON CONFLICT (tenant_id, stripe_invoice_id) DO NOTHING
RETURNING *;

-- name: RecordRefundOnSubscriptionPayment :one
-- Records what Stripe has refunded against one subscription payment, matched
-- by the PaymentIntent the refund notification names, by the rules
-- RecordRefundOnPurchase applies to a purchase: the total only grows, and one
-- reported with no amount or in another currency than the payment's is a
-- refund of all of it. Nothing matches a PaymentIntent no payment here was
-- paid through, or a payment of a subscription another provider sold.
UPDATE subscription_payments sp
SET refunded_amount = LEAST(
        sp.amount,
        GREATEST(
            COALESCE(sp.refunded_amount, 0),
            COALESCE(
                CASE
                    WHEN sqlc.narg('currency')::text = sp.currency THEN sqlc.narg('refunded_amount')::integer
                END,
                sp.amount
            )
        )
    )
FROM subscriptions s
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.stripe_payment_intent_id = sqlc.arg('stripe_payment_intent_id')::text
    AND s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    AND s.provider = sqlc.arg('provider')::text
RETURNING sp.*;

-- name: RecordFailedRefundOnSubscriptionPayment :one
-- Records that a refund of a subscription payment failed after Stripe
-- accepted it, taking the total that stays refunded from Stripe as it now
-- stands, the one place a recorded amount goes down. A total of nothing is
-- still recorded as an amount, so that royalty_uncarried_subscription_refunds
-- finds the payment and the next close puts back what a closed statement took
-- off for the refund. Nothing matches a PaymentIntent no payment here was paid
-- through, a payment of a subscription another provider sold, or a total in a
-- currency other than the payment's.
UPDATE subscription_payments sp
SET refunded_amount = LEAST(sp.amount, sqlc.arg('refunded_amount')::integer)
FROM subscriptions s
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.stripe_payment_intent_id = sqlc.arg('stripe_payment_intent_id')::text
    AND sp.currency = sqlc.arg('currency')::text
    AND s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    AND s.provider = sqlc.arg('provider')::text
RETURNING sp.*;

-- name: ApplyUnappliedRefundToSubscriptionPayment :one
-- Writes a refund held because its notification overtook the payment's onto
-- the payment, by the rules RecordRefundOnSubscriptionPayment uses. Nothing
-- matches when no refund is held for the PaymentIntent, which is the ordinary
-- case. The held row is left for the caller to release once this has
-- committed, as ApplyUnappliedRefundToPurchase leaves it.
WITH held AS (
    SELECT r.provider,
        r.refunded_amount,
        r.currency
    FROM unapplied_refunds r
    WHERE r.tenant_id = sqlc.arg('tenant_id')
        AND r.provider = sqlc.arg('provider')::text
        AND r.provider_payment_id = sqlc.arg('stripe_payment_intent_id')::text
)
UPDATE subscription_payments sp
SET refunded_amount = LEAST(
        sp.amount,
        GREATEST(
            COALESCE(sp.refunded_amount, 0),
            COALESCE(
                CASE
                    WHEN held.currency = sp.currency THEN held.refunded_amount
                END,
                sp.amount
            )
        )
    )
FROM held,
    subscriptions s
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.stripe_payment_intent_id = sqlc.arg('stripe_payment_intent_id')::text
    AND s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    AND s.provider = held.provider
RETURNING sp.*;

-- name: GetSubscriptionPaymentIDByPaymentIntent :one
-- The subscription payment paid through a PaymentIntent. No row is a
-- PaymentIntent no payment of a subscription the provider sold was paid
-- through, which is an open dispute the caller holds until the payment is
-- recorded.
SELECT sp.id
FROM subscription_payments sp
JOIN subscriptions s
    ON s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.stripe_payment_intent_id = sqlc.arg('stripe_payment_intent_id')::text
    AND s.provider = sqlc.arg('provider')::text;

-- name: RecordLostDisputeOnSubscriptionPayment :one
-- Records that the dispute of the subscription payment was lost: the reader's
-- bank has returned the money, so the payment counts as refunded in full and
-- is no longer a sale on a royalty statement. A repeated delivery leaves the
-- instant already stored. Nothing matches a PaymentIntent no payment here was
-- paid through, or a payment of a subscription another provider sold. The
-- subscription itself is left as Stripe holds it.
UPDATE subscription_payments sp
SET dispute_lost_at = COALESCE(sp.dispute_lost_at, NOW())
FROM subscriptions s
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.stripe_payment_intent_id = sqlc.arg('stripe_payment_intent_id')::text
    AND s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    AND s.provider = sqlc.arg('provider')::text
RETURNING sp.*;

-- name: ApplyUnappliedDisputeToSubscriptionPayment :one
-- Writes a dispute held because its notification overtook the payment's onto
-- the payment. Held as lost, it sets dispute_lost_at from that instant, by
-- the rule RecordLostDisputeOnSubscriptionPayment uses; held open, it changes
-- the payment not at all. Nothing matches when no dispute is held, which is
-- the ordinary case. The held row is deleted by the caller in the same
-- transaction.
UPDATE subscription_payments sp
SET dispute_lost_at = COALESCE(sp.dispute_lost_at, d.lost_at)
FROM unapplied_disputes d,
    subscriptions s
WHERE d.tenant_id = sp.tenant_id
    AND d.provider = sqlc.arg('provider')::text
    AND d.provider_payment_id = sp.stripe_payment_intent_id
    AND s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    AND s.provider = d.provider
    AND sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.stripe_payment_intent_id = sqlc.arg('stripe_payment_intent_id')::text
RETURNING sp.*;

-- name: GetSubscriptionPaymentMailForTenant :one
-- What the mail of a paid invoice of a subscription, the one that started it
-- or one that renewed it, says about the payment it was recorded as, read by
-- the outbox worker, which connects past RLS and therefore names the tenant
-- itself. The plan is the one the payment was recorded on, under
-- the name it has when the mail is sent. The reader is joined within the
-- tenant, so an account deleted since answers no address rather than no row.
SELECT
    sp.id,
    sp.amount,
    sp.currency,
    sp.period_start,
    sp.period_end,
    sp.is_test,
    pl.name AS plan_name,
    u.email AS reader_email
FROM subscription_payments sp
JOIN subscriptions s
    ON s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
JOIN subscription_plans pl
    ON pl.tenant_id = sp.tenant_id
    AND pl.id = sp.plan_id
LEFT JOIN users u
    ON u.tenant_id = s.tenant_id
    AND u.id = s.user_id
WHERE sp.tenant_id = sqlc.arg('tenant_id')::uuid
    AND sp.id = sqlc.arg('id')::uuid;
