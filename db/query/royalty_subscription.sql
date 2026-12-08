-- The subscription lines of a royalty statement: the payments a tenant month
-- counts, each shared among the episodes of its plan its subscriber finished
-- in the period it paid for, as subscription_payment_episode_parts divides
-- it.
--
-- ListRoyaltySubscriptionPaymentsForPeriod answers which payments those are,
-- and every other query here takes its answer, read in the same snapshot, as
-- payment_ids. A partial refund stays shared and is carried as
-- refunded_amount, divided over the parts by episode_part_of_purchase_amount
-- as a purchase's is. A payment no part of which falls on anyone is in no line
-- and in no total: it is the tenant's revenue alone.

-- name: ListRoyaltySubscriptionLinesForPeriod :many
-- Computes the subscription lines of one tenant month: every credit on an
-- episode a payment the month counts was shared to, with the parts of those
-- payments that fall on it. sale_count is how many payments did. It
-- is what a close writes and what a preview shows, so the two cannot
-- disagree, and its columns and order are those of ListRoyaltyLinesForPeriod,
-- its cut by the payments' tax rates included.
SELECT
    ec.creator_id,
    c.public_id AS creator_public_id,
    c.name AS creator_name,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    ec.role_id,
    r.public_id AS role_public_id,
    r.name AS role_name,
    count(*)::integer AS sale_count,
    sum(pp.price)::bigint AS gross_amount,
    sum(part.refunded_amount)::bigint AS refunded_amount,
    ec.share_bps,
    ((sum(pp.price) - sum(part.refunded_amount)) * ec.share_bps / 10000)::bigint AS payout_amount,
    sp.tax_rate_bps
FROM subscription_payments sp
JOIN subscription_payment_episode_parts pp ON pp.tenant_id = sp.tenant_id
    AND pp.subscription_payment_id = sp.id
    AND pp.subscription_payment_id = ANY(sqlc.arg('payment_ids')::uuid[])
CROSS JOIN LATERAL (
    SELECT episode_part_of_purchase_amount(COALESCE(sp.refunded_amount, 0), pp.price, sp.amount) AS refunded_amount
) part
JOIN episodes e ON e.tenant_id = pp.tenant_id AND e.id = pp.episode_id
CROSS JOIN LATERAL episode_translation_for(e.id, '') et
JOIN series s ON s.tenant_id = e.tenant_id AND s.id = e.series_id
CROSS JOIN LATERAL series_translation_for(s.id, '') str
JOIN episode_creators ec ON ec.tenant_id = pp.tenant_id AND ec.episode_id = pp.episode_id
JOIN creators c ON c.tenant_id = ec.tenant_id AND c.id = ec.creator_id
LEFT JOIN creator_roles r ON r.tenant_id = ec.tenant_id AND r.id = ec.role_id
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.id = ANY(sqlc.arg('payment_ids')::uuid[])
GROUP BY
    s.id, s.public_id, str.title,
    e.id, e.public_id, et.title, e.order_index,
    ec.creator_id, c.public_id, c.name,
    ec.role_id, r.public_id, r.name,
    ec.display_order, ec.share_bps,
    sp.tax_rate_bps
ORDER BY str.title, s.id, e.order_index, e.id, ec.display_order, ec.creator_id, ec.role_id NULLS FIRST, sp.tax_rate_bps NULLS FIRST;

-- name: ListRoyaltySubscriptionPaymentsForPeriod :many
-- The payments a tenant month counts. A payment falls at the later of the end
-- of its period and when it was recorded, so that one paid after its period
-- ended falls in a month still open when it was recorded; the month counts
-- those that fall within the bounds GetRoyaltyMonthBounds answers for it, and
-- the payments of earlier closed months recorded after those were closed, as
-- royalty_late_subscription_payments finds them. Only a later month counts
-- those, as only a later month carries a closed month's refunds.
--
-- A payment counts while it is paid in currency, the tenant's, was not made
-- in Stripe's test mode, which paid the tenant nothing, is not refunded in
-- full, and is not lost to a dispute, which is no sale, as a payment refunded
-- in full is. One a statement has already counted is left out, and so is one
-- a close of the previous release left unshared without writing it down: that
-- release counted a payment in the month its period ends in, which may be
-- earlier than the one it falls in now.
SELECT sp.id
FROM subscription_payments sp
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND COALESCE(sp.refunded_amount, 0) < sp.amount
    AND sp.dispute_lost_at IS NULL
    AND NOT sp.is_test
    AND sp.currency = sqlc.arg('currency')::text
    AND GREATEST(sp.period_end, sp.created_at) >= sqlc.arg('starts_at')::timestamptz
    AND GREATEST(sp.period_end, sp.created_at) < sqlc.arg('ends_at')::timestamptz
    AND NOT EXISTS (
        SELECT 1
        FROM royalty_statement_subscription_payments rssp
        WHERE rssp.tenant_id = sp.tenant_id
            AND rssp.subscription_payment_id = sp.id
    )
    AND NOT EXISTS (
        SELECT 1
        FROM royalty_subscription_payments_left_unshared u
        WHERE u.tenant_id = sp.tenant_id
            AND u.subscription_payment_id = sp.id
    )
UNION ALL
SELECT l.subscription_payment_id
FROM royalty_late_subscription_payments l
WHERE l.tenant_id = sqlc.arg('tenant_id')
    AND l.currency = sqlc.arg('currency')::text
    AND l.period < sqlc.arg('period')::date;

-- name: GetRoyaltySubscriptionTotalsForPeriod :one
-- Totals the month's shared payments once each, however many episodes and
-- creators a payment is shared to.
SELECT
    COALESCE(sum(sp.amount), 0)::bigint AS total_gross,
    COALESCE(sum(COALESCE(sp.refunded_amount, 0)), 0)::bigint AS total_refunded
FROM subscription_payments sp
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.id = ANY(sqlc.arg('payment_ids')::uuid[])
    AND EXISTS (
        SELECT 1
        FROM subscription_payment_episode_parts pp
        WHERE pp.tenant_id = sp.tenant_id
            AND pp.subscription_payment_id = sp.id
    );

-- name: InsertRoyaltyStatementSubscriptionParts :exec
-- Writes down the parts the month's payments were shared by, as the lines
-- were computed from them in the same snapshot, so a refund carried later is
-- divided the way the close divided the payment.
INSERT INTO royalty_statement_subscription_parts (
    tenant_id,
    statement_id,
    subscription_payment_id,
    episode_id,
    price
)
SELECT
    sp.tenant_id,
    sqlc.arg('statement_id')::uuid AS statement_id,
    pp.subscription_payment_id,
    pp.episode_id,
    pp.price
FROM subscription_payments sp
JOIN subscription_payment_episode_parts pp ON pp.tenant_id = sp.tenant_id
    AND pp.subscription_payment_id = sp.id
    AND pp.subscription_payment_id = ANY(sqlc.arg('payment_ids')::uuid[])
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.id = ANY(sqlc.arg('payment_ids')::uuid[]);

-- name: InsertRoyaltyStatementSubscriptionPayments :exec
-- Writes down what a statement counted of each subscription payment, as
-- InsertRoyaltyStatementPurchases does of each purchase: every payment it
-- counts as a sale of its own, and the change it carries of each payment
-- ListRoyaltyAdjustmentLinesForPeriod adjusts. Both halves read the payments
-- as they stood before this statement, which is the snapshot the lines were
-- computed in.
--
-- A payment the statement shared with no one is written down as counted with
-- nothing, sale_count 0, so that no later close takes it for one recorded too
-- late to be counted: the episodes a payment is shared among are fixed by the
-- first close that counts it, and one it shared with no one stays so.
INSERT INTO royalty_statement_subscription_payments (
    tenant_id,
    subscription_payment_id,
    statement_id,
    sale_count,
    gross_amount,
    refunded_amount
)
SELECT
    sp.tenant_id,
    sp.id AS subscription_payment_id,
    sqlc.arg('statement_id')::uuid AS statement_id,
    CASE WHEN shared.shared THEN 1 ELSE 0 END AS sale_count,
    CASE WHEN shared.shared THEN sp.amount ELSE 0 END AS gross_amount,
    CASE WHEN shared.shared THEN COALESCE(sp.refunded_amount, 0) ELSE 0 END AS refunded_amount
FROM subscription_payments sp
CROSS JOIN LATERAL (
    SELECT EXISTS (
        SELECT 1
        FROM subscription_payment_episode_parts pp
        WHERE pp.tenant_id = sp.tenant_id
            AND pp.subscription_payment_id = sp.id
    ) AS shared
) shared
WHERE sp.tenant_id = sqlc.arg('tenant_id')
    AND sp.id = ANY(sqlc.arg('payment_ids')::uuid[])
UNION ALL
SELECT
    u.tenant_id,
    u.subscription_payment_id,
    sqlc.arg('statement_id')::uuid AS statement_id,
    u.sale_count,
    u.gross_amount::integer AS gross_amount,
    u.refunded_amount::integer AS refunded_amount
FROM royalty_uncarried_subscription_refunds u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND u.currency = sqlc.arg('currency')::text
    AND u.period < sqlc.arg('period')::date;
