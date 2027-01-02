-- name: RecordSubscriptionFromStripe :one
-- Writes a subscription as Stripe reports it now. A subscription already here
-- takes the new state, and keeps the reader it was recorded for: the account
-- may have been deleted since, which leaves user_id NULL rather than naming
-- whoever the metadata says. A reader whose account no longer exists is
-- recorded as NULL too.
INSERT INTO subscriptions (
        id,
        tenant_id,
        user_id,
        plan_id,
        provider,
        stripe_customer_id,
        stripe_subscription_id,
        stripe_price_id,
        status,
        current_period_end,
        cancel_at_period_end,
        ended_at,
        is_test
    )
VALUES (
        sqlc.arg('id'),
        sqlc.arg('tenant_id'),
        (
            SELECT u.id
            FROM users u
            WHERE u.tenant_id = sqlc.arg('tenant_id')
                AND u.id = sqlc.arg('user_id')
        ),
        sqlc.arg('plan_id'),
        'stripe',
        sqlc.arg('stripe_customer_id')::text,
        sqlc.arg('stripe_subscription_id')::text,
        sqlc.arg('stripe_price_id')::text,
        sqlc.arg('status'),
        sqlc.narg('current_period_end'),
        sqlc.arg('cancel_at_period_end'),
        sqlc.narg('ended_at'),
        sqlc.arg('is_test')
    ) ON CONFLICT (tenant_id, stripe_subscription_id) DO
UPDATE
SET plan_id = EXCLUDED.plan_id,
    stripe_customer_id = EXCLUDED.stripe_customer_id,
    stripe_price_id = EXCLUDED.stripe_price_id,
    status = EXCLUDED.status,
    current_period_end = EXCLUDED.current_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    ended_at = EXCLUDED.ended_at,
    is_test = EXCLUDED.is_test,
    updated_at = NOW()
RETURNING id,
    user_id,
    plan_id,
    status,
    current_period_end;

-- name: GetMySubscription :one
-- The reader's latest subscription that is not over, or failing that the
-- latest one that is, whoever bills it.
SELECT s.id,
    s.plan_id,
    s.provider,
    s.status,
    s.current_period_end,
    s.cancel_at_period_end,
    s.created_at
FROM subscriptions s
WHERE s.tenant_id = $1
    AND s.user_id = $2
ORDER BY (s.status IN ('canceled', 'incomplete_expired')) ASC,
    s.updated_at DESC,
    s.id DESC
LIMIT 1;

-- name: GetMySubscriptionByID :one
-- One subscription of the reader's, shaped as GetMySubscription answers it.
SELECT s.id,
    s.plan_id,
    s.provider,
    s.status,
    s.current_period_end,
    s.cancel_at_period_end,
    s.created_at
FROM subscriptions s
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.user_id = sqlc.arg('user_id')::uuid
    AND s.id = sqlc.arg('id');

-- name: ListReaderSubscriptionsDesc :many
-- The subscriptions one reader holds or has held, as staff look them up, newest
-- first. idx_subscriptions_tenant_user_updated_at narrows the scan to one
-- reader's rows, which are few, so sorting them needs no index of its own.
--
-- cursor rules: proto/README.md.
SELECT s.id,
    s.plan_id,
    sp.name AS plan_name,
    s.provider,
    COALESCE(s.stripe_subscription_id, s.store_subscription_id)::text AS provider_subscription_id,
    s.status,
    s.created_at,
    s.current_period_end,
    s.cancel_at_period_end,
    s.ended_at,
    s.is_test
FROM subscriptions s
    JOIN subscription_plans sp ON sp.tenant_id = s.tenant_id
    AND sp.id = s.plan_id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.user_id = sqlc.arg('user_id')::uuid
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) <= (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) < (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY s.created_at DESC,
    s.id DESC
LIMIT sqlc.arg('limit');

-- name: ListReaderSubscriptionsAsc :many
-- The previous-page half of ListReaderSubscriptionsDesc. The handler reverses
-- the returned rows to preserve its order.
SELECT s.id,
    s.plan_id,
    sp.name AS plan_name,
    s.provider,
    COALESCE(s.stripe_subscription_id, s.store_subscription_id)::text AS provider_subscription_id,
    s.status,
    s.created_at,
    s.current_period_end,
    s.cancel_at_period_end,
    s.ended_at,
    s.is_test
FROM subscriptions s
    JOIN subscription_plans sp ON sp.tenant_id = s.tenant_id
    AND sp.id = s.plan_id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.user_id = sqlc.arg('user_id')::uuid
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) >= (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) > (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY s.created_at ASC,
    s.id ASC
LIMIT sqlc.arg('limit');

-- name: UserHoldsLiveSubscription :one
-- Whether the reader holds a subscription Stripe or a store will go on
-- billing, which a second one would run beside. A reader whose first payment
-- failed starts again.
SELECT EXISTS (
        SELECT 1
        FROM billed_subscriptions
        WHERE tenant_id = $1
            AND user_id = $2
    ) AS holds;

-- name: ListLapsedBilledSubscriptionsForUser :many
-- The reader's subscriptions still recorded as billed whose paid period has
-- passed. Only a notification writes a subscription again, and the one that
-- ends it may never arrive, so a start reads these again from whoever bills
-- them before UserHoldsLiveSubscription refuses the reader on one. The columns
-- are read from the table: billed_subscriptions keeps the columns it was
-- created with, which predate the stores'.
SELECT s.provider,
    s.stripe_subscription_id,
    s.store_subscription_id,
    s.is_test
FROM billed_subscriptions b
    JOIN subscriptions s ON s.tenant_id = b.tenant_id
    AND s.id = b.id
WHERE b.tenant_id = sqlc.arg('tenant_id')
    AND b.user_id = sqlc.arg('user_id')::uuid
    AND b.current_period_end <= NOW()
ORDER BY b.created_at,
    b.id;

-- name: GetLatestStripeCustomerIDForUser :one
-- The Stripe customer the reader last subscribed as, which a later checkout
-- and the billing portal name, so the reader's invoices stay on one customer.
-- A subscription a store bills names no Stripe customer, so it is passed over
-- rather than answered as the latest.
SELECT stripe_customer_id::text
FROM subscriptions
WHERE tenant_id = $1
    AND user_id = $2
    AND stripe_customer_id IS NOT NULL
ORDER BY created_at DESC,
    id DESC
LIMIT 1;

-- name: LockSubscriptionForTenant :exec
-- Serializes the notifications about one subscription, so a read of it from
-- Stripe and the write of what was read are never split by another delivery
-- that read it later and wrote first.
SELECT pg_advisory_xact_lock(
        hashtextextended(
            'subscription:' || sqlc.arg('tenant_id')::uuid::text || ':' || sqlc.arg('stripe_subscription_id')::text,
            0
        )
    );

-- name: LockSubscriptionsOfUser :exec
-- Serializes recording a reader's subscriptions with deleting the reader's
-- account. The deletion reads which subscriptions to cancel and then takes the
-- reader off them, and a subscription recorded for the reader in between would
-- be left billing for no one with nothing queued to cancel it.
SELECT pg_advisory_xact_lock(
        hashtextextended(
            'subscription-reader:' || sqlc.arg('tenant_id')::uuid::text || ':' || sqlc.arg('user_id')::uuid::text,
            0
        )
    );

-- name: LockSubscriptionCheckoutsOfUser :exec
-- Serializes one reader's subscription checkouts, so two requests cannot each
-- find no open checkout and each start one.
SELECT pg_advisory_xact_lock(
        hashtextextended(
            'subscription-checkout:' || sqlc.arg('tenant_id')::uuid::text || ':' || sqlc.arg('user_id')::uuid::text,
            0
        )
    );

-- name: GetSubscriptionCheckoutForUser :one
SELECT plan_id,
    stripe_checkout_session_id
FROM subscription_checkouts
WHERE tenant_id = $1
    AND user_id = $2;

-- name: RecordSubscriptionCheckout :exec
-- Makes checkout the reader's latest, in place of the one before.
INSERT INTO subscription_checkouts (
        tenant_id,
        user_id,
        plan_id,
        stripe_checkout_session_id
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('user_id'),
        sqlc.arg('plan_id'),
        sqlc.arg('stripe_checkout_session_id')
    ) ON CONFLICT (tenant_id, user_id) DO
UPDATE
SET plan_id = EXCLUDED.plan_id,
    stripe_checkout_session_id = EXCLUDED.stripe_checkout_session_id,
    created_at = NOW();

-- name: SubscriptionHasEnded :one
-- Whether the subscription is recorded and over. One not recorded yet has not
-- ended as far as the reader's next checkout is concerned: Stripe's
-- notification about it is still on its way.
SELECT EXISTS (
        SELECT 1
        FROM subscriptions
        WHERE tenant_id = sqlc.arg('tenant_id')
            AND stripe_subscription_id = sqlc.arg('stripe_subscription_id')::text
            AND status IN ('canceled', 'incomplete_expired')
    ) AS ended;

-- name: ListBilledStripeSubscriptionIDsForUser :many
-- The subscriptions of the reader Stripe will go on billing, which closing the
-- account cancels. A subscription billed by another provider is not Stripe's
-- to cancel and names no Stripe subscription.
SELECT stripe_subscription_id::text
FROM billed_subscriptions
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
    AND stripe_subscription_id IS NOT NULL
ORDER BY created_at,
    id;

-- name: GetStripeSubscriptionStatusForTenant :one
-- The status a Stripe subscription is recorded in before a notification writes
-- it again, so the change can be told: no row for one not recorded yet.
SELECT id,
    status
FROM subscriptions
WHERE tenant_id = sqlc.arg('tenant_id')
    AND stripe_subscription_id = sqlc.arg('stripe_subscription_id')::text;

-- name: GetSubscriptionMailForTenant :one
-- What a mail about a subscription that carries its own facts says beside
-- them, read by the outbox worker, which connects past RLS and therefore names
-- the tenant itself: the plan the event was recorded on, under the name it has
-- when the mail is sent, and the reader's address. The reader is joined within
-- the tenant, so an account deleted since answers no address rather than no
-- row.
SELECT pl.name AS plan_name,
    u.email AS reader_email
FROM subscriptions s
JOIN subscription_plans pl
    ON pl.tenant_id = s.tenant_id
    AND pl.id = sqlc.arg('plan_id')::uuid
LEFT JOIN users u
    ON u.tenant_id = s.tenant_id
    AND u.id = s.user_id
WHERE s.tenant_id = sqlc.arg('tenant_id')::uuid
    AND s.id = sqlc.arg('id')::uuid;
