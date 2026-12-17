-- The console's revenue statistics: what a tenant's purchases earned over a
-- period of its own days, net of what went back to the readers.
--
-- Every query counts the same purchases: those made within the period, which
-- runs from the tenant's midnight of start_date to its midnight after
-- end_date in time_zone, paid in currency, the tenant's, and not made in a
-- store's sandbox or a payment provider's test mode, which paid the tenant
-- nothing. A purchase in another currency cannot be added to theirs. What went
-- back on a purchase is purchase_returned_amount, taken off the day the
-- purchase was made, so a refund leaves the sale counted and its money not.
--
-- A purchase of a pack of coins is left out. Its money is counted as its
-- coins are spent, on the purchase each spend paid for, at what the coins
-- spent were paid for, and a refund of the pack is taken off those purchases.
--
-- A subscription payment is counted on the day it was paid, beside the
-- purchases rather than among them, under the same terms: paid in currency
-- and not in Stripe's test mode. What went back on it is
-- purchase_returned_amount of its amount, the whole of it once a dispute of
-- the payment was lost and otherwise its refunded_amount, taken off the day
-- it was paid. A payment belongs to no series, so only the totals and the
-- days count it.
--
-- A tip is a purchase too, counted among them at what the reader gave, and
-- tip_amount is the part of gross_amount tips account for. It is read from
-- idx_purchases_tenant_purchased_at_tips, which holds the tips alone.
--
-- The tax of a purchase is the tax what the tenant kept of it includes, at
-- the rate the purchase recorded: tax_included of its price less what went
-- back on it, which is the tax_amount it recorded while nothing has gone back,
-- and nothing for a purchase made without a rate. A part of a purchase, an
-- episode's or a series', is taxed the same way on its own net. A subscription
-- payment's tax is worked out alike from its own rate.
--
-- The range of the period is read from idx_purchases_tenant_purchased_at_id_sales_tax,
-- which carries every column GetRevenueTotals and ListRevenueByDay read, so
-- those two answer from the index alone. The series and episode reports join
-- each purchase to its parts in purchase_episode_parts, and narrow the parts
-- to the period too, which is what keeps them from reading the parts of every
-- purchase the tenant ever made.

-- name: GetRevenueTotals :one
SELECT
    count(*)::bigint AS purchase_count,
    COALESCE(sum(p.price_at_purchase), 0)::bigint AS gross_amount,
    COALESCE(sum(purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at)), 0)::bigint AS refunded_amount,
    COALESCE(sum(tax_included(p.price_at_purchase - purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at), p.tax_rate_bps)), 0)::bigint AS tax_amount,
    (
        SELECT COALESCE(sum(sp.amount), 0)
        FROM subscription_payments sp
        WHERE sp.tenant_id = sqlc.arg('tenant_id')
            AND NOT sp.is_test
            AND sp.currency = sqlc.arg('currency')::text
            AND sp.paid_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
            AND sp.paid_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    )::bigint AS subscription_amount,
    (
        SELECT COALESCE(sum(purchase_returned_amount(sp.amount, sp.refunded_amount, sp.dispute_lost_at)), 0)
        FROM subscription_payments sp
        WHERE sp.tenant_id = sqlc.arg('tenant_id')
            AND NOT sp.is_test
            AND sp.currency = sqlc.arg('currency')::text
            AND sp.paid_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
            AND sp.paid_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    )::bigint AS subscription_refunded_amount,
    (
        SELECT COALESCE(sum(tax_included(sp.amount - purchase_returned_amount(sp.amount, sp.refunded_amount, sp.dispute_lost_at), sp.tax_rate_bps)), 0)
        FROM subscription_payments sp
        WHERE sp.tenant_id = sqlc.arg('tenant_id')
            AND NOT sp.is_test
            AND sp.currency = sqlc.arg('currency')::text
            AND sp.paid_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
            AND sp.paid_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    )::bigint AS subscription_tax_amount,
    (
        SELECT COALESCE(sum(tp.price_at_purchase), 0)
        FROM purchases tp
        WHERE tp.tenant_id = sqlc.arg('tenant_id')
            AND tp.kind = 'tip'
            AND NOT tp.is_test
            AND tp.currency = sqlc.arg('currency')::text
            AND tp.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
            AND tp.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    )::bigint AS tip_amount
FROM purchases p
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND NOT p.is_test
    AND p.coin_pack_id IS NULL
    AND p.currency = sqlc.arg('currency')::text
    AND p.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    AND p.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text);

-- name: ListRevenueByDay :many
-- Every day of the period in order, a day nothing sold on included, so a
-- chart of it has no gap to fill. The days are generated as timestamps without
-- a zone, so the session's own zone cannot move one onto the day before.
WITH sales AS (
    SELECT
        (p.purchased_at AT TIME ZONE sqlc.arg('time_zone')::text)::date AS sale_date,
        count(*)::bigint AS purchase_count,
        sum(p.price_at_purchase)::bigint AS gross_amount,
        sum(purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at))::bigint AS refunded_amount,
        COALESCE(sum(tax_included(p.price_at_purchase - purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at), p.tax_rate_bps)), 0)::bigint AS tax_amount
    FROM purchases p
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND NOT p.is_test
        AND p.coin_pack_id IS NULL
        AND p.currency = sqlc.arg('currency')::text
        AND p.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY 1
),
subscriptions AS (
    SELECT
        (sp.paid_at AT TIME ZONE sqlc.arg('time_zone')::text)::date AS paid_date,
        sum(sp.amount)::bigint AS subscription_amount,
        sum(purchase_returned_amount(sp.amount, sp.refunded_amount, sp.dispute_lost_at))::bigint AS subscription_refunded_amount,
        COALESCE(sum(tax_included(sp.amount - purchase_returned_amount(sp.amount, sp.refunded_amount, sp.dispute_lost_at), sp.tax_rate_bps)), 0)::bigint AS subscription_tax_amount
    FROM subscription_payments sp
    WHERE sp.tenant_id = sqlc.arg('tenant_id')
        AND NOT sp.is_test
        AND sp.currency = sqlc.arg('currency')::text
        AND sp.paid_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND sp.paid_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY 1
),
tips AS (
    SELECT
        (tp.purchased_at AT TIME ZONE sqlc.arg('time_zone')::text)::date AS tip_date,
        sum(tp.price_at_purchase)::bigint AS tip_amount
    FROM purchases tp
    WHERE tp.tenant_id = sqlc.arg('tenant_id')
        AND tp.kind = 'tip'
        AND NOT tp.is_test
        AND tp.currency = sqlc.arg('currency')::text
        AND tp.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND tp.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY 1
)
SELECT
    d.day::date AS sale_date,
    COALESCE(s.purchase_count, 0)::bigint AS purchase_count,
    COALESCE(s.gross_amount, 0)::bigint AS gross_amount,
    COALESCE(s.refunded_amount, 0)::bigint AS refunded_amount,
    COALESCE(sub.subscription_amount, 0)::bigint AS subscription_amount,
    COALESCE(sub.subscription_refunded_amount, 0)::bigint AS subscription_refunded_amount,
    COALESCE(s.tax_amount, 0)::bigint AS tax_amount,
    COALESCE(sub.subscription_tax_amount, 0)::bigint AS subscription_tax_amount,
    COALESCE(t.tip_amount, 0)::bigint AS tip_amount
FROM generate_series(
    sqlc.arg('start_date')::date::timestamp,
    sqlc.arg('end_date')::date::timestamp,
    interval '1 day'
) AS d(day)
LEFT JOIN sales s ON s.sale_date = d.day::date
LEFT JOIN subscriptions sub ON sub.paid_date = d.day::date
LEFT JOIN tips t ON t.tip_date = d.day::date
ORDER BY d.day;

-- name: ListSeriesRevenueDesc :many
-- Each series that sold in the period, highest net first. A purchase is a sale
-- of the series its episodes belong to at what its parts there add up to, and
-- what went back on it is divided by the same proportion, so a purchase of a
-- volume or of the rest of a series, whose episodes are all of one series,
-- gives the series exactly what it gave the totals.
WITH parts AS (
    SELECT
        e.series_id,
        p.price_at_purchase,
        purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at) AS returned_amount,
        p.tax_rate_bps,
        p.kind,
        sum(pp.price)::integer AS price
    FROM purchases p
    JOIN purchase_episode_parts pp ON pp.tenant_id = p.tenant_id
        AND pp.purchase_id = p.id
        AND pp.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND pp.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    JOIN episodes e ON e.tenant_id = pp.tenant_id AND e.id = pp.episode_id
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND NOT p.is_test
        AND p.coin_pack_id IS NULL
        AND p.currency = sqlc.arg('currency')::text
        AND p.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY e.series_id, p.id
),
revenue AS (
    SELECT
        parts.series_id,
        count(*)::bigint AS purchase_count,
        sum(parts.price)::bigint AS gross_amount,
        sum(episode_part_of_purchase_amount(parts.returned_amount, parts.price, parts.price_at_purchase))::bigint AS refunded_amount,
        COALESCE(sum(tax_included(parts.price - episode_part_of_purchase_amount(parts.returned_amount, parts.price, parts.price_at_purchase), parts.tax_rate_bps)), 0)::bigint AS tax_amount,
        COALESCE(sum(parts.price) FILTER (WHERE parts.kind = 'tip'), 0)::bigint AS tip_amount
    FROM parts
    GROUP BY parts.series_id
)
SELECT
    r.series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    r.purchase_count,
    r.gross_amount,
    r.refunded_amount,
    (r.gross_amount - r.refunded_amount)::bigint AS net_amount,
    r.tax_amount,
    r.tip_amount
FROM revenue r
JOIN series s ON s.tenant_id = sqlc.arg('tenant_id') AND s.id = r.series_id
CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE (
        sqlc.narg('cursor_series_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.series_id) <= (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_series_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.series_id) < (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_series_id')::uuid
            )
        )
    )
ORDER BY r.gross_amount - r.refunded_amount DESC, r.series_id DESC
LIMIT sqlc.arg('limit');

-- name: ListSeriesRevenueAsc :many
-- ListSeriesRevenueDesc walked the other way, to build a previous page. The
-- order it describes is the same one.
WITH parts AS (
    SELECT
        e.series_id,
        p.price_at_purchase,
        purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at) AS returned_amount,
        p.tax_rate_bps,
        p.kind,
        sum(pp.price)::integer AS price
    FROM purchases p
    JOIN purchase_episode_parts pp ON pp.tenant_id = p.tenant_id
        AND pp.purchase_id = p.id
        AND pp.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND pp.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    JOIN episodes e ON e.tenant_id = pp.tenant_id AND e.id = pp.episode_id
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND NOT p.is_test
        AND p.coin_pack_id IS NULL
        AND p.currency = sqlc.arg('currency')::text
        AND p.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY e.series_id, p.id
),
revenue AS (
    SELECT
        parts.series_id,
        count(*)::bigint AS purchase_count,
        sum(parts.price)::bigint AS gross_amount,
        sum(episode_part_of_purchase_amount(parts.returned_amount, parts.price, parts.price_at_purchase))::bigint AS refunded_amount,
        COALESCE(sum(tax_included(parts.price - episode_part_of_purchase_amount(parts.returned_amount, parts.price, parts.price_at_purchase), parts.tax_rate_bps)), 0)::bigint AS tax_amount,
        COALESCE(sum(parts.price) FILTER (WHERE parts.kind = 'tip'), 0)::bigint AS tip_amount
    FROM parts
    GROUP BY parts.series_id
)
SELECT
    r.series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    r.purchase_count,
    r.gross_amount,
    r.refunded_amount,
    (r.gross_amount - r.refunded_amount)::bigint AS net_amount,
    r.tax_amount,
    r.tip_amount
FROM revenue r
JOIN series s ON s.tenant_id = sqlc.arg('tenant_id') AND s.id = r.series_id
CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE (
        sqlc.narg('cursor_series_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.series_id) >= (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_series_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.series_id) > (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_series_id')::uuid
            )
        )
    )
ORDER BY r.gross_amount - r.refunded_amount ASC, r.series_id ASC
LIMIT sqlc.arg('limit');

-- name: ListEpisodeRevenueDesc :many
-- Each episode that sold in the period, highest net first. A purchase is a
-- sale of each episode it paid for at the part of its price that episode
-- accounts for, and what went back on it is divided the way a royalty
-- statement divides a refund.
WITH revenue AS (
    SELECT
        pp.episode_id,
        count(*)::bigint AS purchase_count,
        sum(pp.price)::bigint AS gross_amount,
        sum(episode_part_of_purchase_amount(
            purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at),
            pp.price,
            p.price_at_purchase
        ))::bigint AS refunded_amount,
        COALESCE(sum(tax_included(
            pp.price - episode_part_of_purchase_amount(
                purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at),
                pp.price,
                p.price_at_purchase
            ),
            p.tax_rate_bps
        )), 0)::bigint AS tax_amount,
        COALESCE(sum(pp.price) FILTER (WHERE p.kind = 'tip'), 0)::bigint AS tip_amount
    FROM purchases p
    JOIN purchase_episode_parts pp ON pp.tenant_id = p.tenant_id
        AND pp.purchase_id = p.id
        AND pp.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND pp.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND NOT p.is_test
        AND p.coin_pack_id IS NULL
        AND p.currency = sqlc.arg('currency')::text
        AND p.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY pp.episode_id
)
SELECT
    r.episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    r.purchase_count,
    r.gross_amount,
    r.refunded_amount,
    (r.gross_amount - r.refunded_amount)::bigint AS net_amount,
    r.tax_amount,
    r.tip_amount
FROM revenue r
JOIN episodes e ON e.tenant_id = sqlc.arg('tenant_id') AND e.id = r.episode_id
CROSS JOIN LATERAL episode_translation_for(e.id, '') et
JOIN series s ON s.tenant_id = e.tenant_id AND s.id = e.series_id
CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE (
        sqlc.narg('cursor_episode_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.episode_id) <= (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_episode_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.episode_id) < (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_episode_id')::uuid
            )
        )
    )
ORDER BY r.gross_amount - r.refunded_amount DESC, r.episode_id DESC
LIMIT sqlc.arg('limit');

-- name: ListEpisodeRevenueAsc :many
-- ListEpisodeRevenueDesc walked the other way, to build a previous page. The
-- order it describes is the same one.
WITH revenue AS (
    SELECT
        pp.episode_id,
        count(*)::bigint AS purchase_count,
        sum(pp.price)::bigint AS gross_amount,
        sum(episode_part_of_purchase_amount(
            purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at),
            pp.price,
            p.price_at_purchase
        ))::bigint AS refunded_amount,
        COALESCE(sum(tax_included(
            pp.price - episode_part_of_purchase_amount(
                purchase_returned_amount(p.price_at_purchase, p.refunded_amount, p.dispute_lost_at),
                pp.price,
                p.price_at_purchase
            ),
            p.tax_rate_bps
        )), 0)::bigint AS tax_amount,
        COALESCE(sum(pp.price) FILTER (WHERE p.kind = 'tip'), 0)::bigint AS tip_amount
    FROM purchases p
    JOIN purchase_episode_parts pp ON pp.tenant_id = p.tenant_id
        AND pp.purchase_id = p.id
        AND pp.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND pp.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND NOT p.is_test
        AND p.coin_pack_id IS NULL
        AND p.currency = sqlc.arg('currency')::text
        AND p.purchased_at >= (sqlc.arg('start_date')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
        AND p.purchased_at < ((sqlc.arg('end_date')::date + 1)::timestamp AT TIME ZONE sqlc.arg('time_zone')::text)
    GROUP BY pp.episode_id
)
SELECT
    r.episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    r.purchase_count,
    r.gross_amount,
    r.refunded_amount,
    (r.gross_amount - r.refunded_amount)::bigint AS net_amount,
    r.tax_amount,
    r.tip_amount
FROM revenue r
JOIN episodes e ON e.tenant_id = sqlc.arg('tenant_id') AND e.id = r.episode_id
CROSS JOIN LATERAL episode_translation_for(e.id, '') et
JOIN series s ON s.tenant_id = e.tenant_id AND s.id = e.series_id
CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE (
        sqlc.narg('cursor_episode_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.episode_id) >= (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_episode_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.gross_amount - r.refunded_amount, r.episode_id) > (
                sqlc.narg('cursor_net_amount')::bigint,
                sqlc.narg('cursor_episode_id')::uuid
            )
        )
    )
ORDER BY r.gross_amount - r.refunded_amount ASC, r.episode_id ASC
LIMIT sqlc.arg('limit');
