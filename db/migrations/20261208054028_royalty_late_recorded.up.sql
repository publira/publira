-- A month's statement counts the sales and the subscription payments that fall
-- within it, and a later close never looks back at the months before its own
-- but for their refunds. A purchase is dated by the start of the transaction
-- that records it, so one whose transaction began before its month ended and
-- committed after the close was in no statement; so was a subscription
-- payment recorded after the month its period ends in was closed. The views
-- here find them, and the next close of a later month counts them as sales of
-- its own.
--
-- Each close writes down every purchase and payment it counts, so "in no
-- statement" is the absence of a row in royalty_statement_purchases or
-- royalty_statement_subscription_payments, but for the subscription payments
-- a close before this one left unshared, which it did not write down.

-- COLUMN: royalty_statements records_unshared_payments
-- Whether the close wrote down every subscription payment it counted, the
-- ones it shared with no one included. A close before this column, or by the
-- previous release, wrote down only the ones it shared, and leaves it false.
ALTER TABLE royalty_statements
    ADD COLUMN records_unshared_payments boolean DEFAULT false NOT NULL;

-- VIEW: royalty_subscription_payments_left_unshared
-- Each subscription payment a close that did not write down the payments it
-- shared with no one counted and shared with no one. Such a close counted the
-- payments whose period ends within its bounds, in its currency, that were
-- recorded before it began; one of those it has no row for, it shared with
-- no one, and it stays so.
CREATE VIEW royalty_subscription_payments_left_unshared WITH (security_invoker = true) AS
SELECT
    sp.tenant_id,
    sp.id AS subscription_payment_id
FROM royalty_statements rs
JOIN subscription_payments sp ON sp.tenant_id = rs.tenant_id
    AND sp.period_end >= rs.starts_at
    AND sp.period_end < rs.ends_at
    AND sp.currency = rs.currency
    AND sp.created_at < rs.closed_at
WHERE NOT rs.records_unshared_payments
    AND NOT EXISTS (
        SELECT 1
        FROM royalty_statement_subscription_payments rssp
        WHERE rssp.tenant_id = sp.tenant_id
            AND rssp.subscription_payment_id = sp.id
    );

-- VIEW: royalty_uncarried_refunds
-- Each purchase a statement has counted whose net, its royalty basis less the
-- part of it its refund takes back, has fallen since, with the change still
-- to be carried and the statement that counted it as a sale. That is the
-- statement of the month it was sold in, unless it was recorded after that
-- month was closed, and then the statement that counted it late, whose lines
-- hold it. A purchase counts as a sale while it is neither refunded in full
-- nor lost to a dispute, the rule the month's own lines apply, so a lost
-- dispute is carried as a full refund is. A close carries the rows of
-- statements of earlier months than its own, and a preview shows the same
-- rows, so the two cannot disagree.
--
-- The basis and the refund are purchase_royalty_basis and
-- purchase_royalty_refunded_amount, as the month's own lines count them, so a
-- refund of a purchase a promotion code discounted takes back the share of
-- the line the reader was refunded of what they paid.
--
-- A purchase of a pack of coins is not a sale and has no row: what is
-- refunded of its money is carried by the purchases its coins paid for.
--
-- A row names no episode, since a purchase of a volume pays for several;
-- royalty_uncarried_episode_refunds divides it over them, starting from
-- counted_refunded_amount, what the statements have counted refunded of the
-- purchase so far.
--
-- Only a purchase with a refund or a lost dispute on it can have a row, which
-- is what keeps a close from summing every purchase the tenant ever sold.
CREATE OR REPLACE VIEW royalty_uncarried_refunds WITH (security_invoker = true) AS
SELECT
    p.tenant_id,
    p.id AS purchase_id,
    p.currency,
    rs.id AS statement_id,
    rs.period,
    (cur.sale_count - counted.sale_count)::integer AS sale_count,
    (cur.gross_amount - counted.gross_amount)::bigint AS gross_amount,
    (cur.refunded_amount - counted.refunded_amount)::bigint AS refunded_amount,
    counted.refunded_amount::bigint AS counted_refunded_amount
FROM purchases p
JOIN royalty_statement_purchases sale ON sale.tenant_id = p.tenant_id
    AND sale.purchase_id = p.id
    AND sale.sale_count = 1
JOIN royalty_statements rs ON rs.tenant_id = sale.tenant_id
    AND rs.id = sale.statement_id
CROSS JOIN LATERAL (
    SELECT
        sum(rsp.sale_count) AS sale_count,
        sum(rsp.gross_amount) AS gross_amount,
        sum(rsp.refunded_amount) AS refunded_amount
    FROM royalty_statement_purchases rsp
    WHERE rsp.tenant_id = p.tenant_id
        AND rsp.purchase_id = p.id
) counted
CROSS JOIN LATERAL (
    SELECT
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN 1 ELSE 0 END AS sale_count,
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN purchase_royalty_basis(p.list_price, p.price_at_purchase) ELSE 0 END AS gross_amount,
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase) ELSE 0 END AS refunded_amount
) cur
WHERE (p.refunded_amount IS NOT NULL OR p.dispute_lost_at IS NOT NULL)
    AND p.coin_pack_id IS NULL
    AND cur.gross_amount - cur.refunded_amount < counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_late_purchases
-- Each sale that falls within a closed statement's bounds, in its currency,
-- and that no statement has counted: one recorded after that statement was
-- closed. A sale is what the month's own lines count as one: not refunded in
-- full, not lost to a dispute, not a test, and not a pack of coins. period is
-- the closed month the sale falls in, which a close compares with its own to
-- count only the sales of earlier months, as it carries only their refunds.
--
-- Unlike royalty_uncarried_refunds, this reads every sale of every closed
-- month, each looked up in royalty_statement_purchases by its key: every sale
-- recorded in time has a row there, and nothing narrower tells apart the
-- few that do not.
CREATE VIEW royalty_late_purchases WITH (security_invoker = true) AS
SELECT
    p.tenant_id,
    p.id AS purchase_id,
    p.currency,
    p.purchased_at,
    rs.period
FROM royalty_statements rs
JOIN purchases p ON p.tenant_id = rs.tenant_id
    AND p.purchased_at >= rs.starts_at
    AND p.purchased_at < rs.ends_at
    AND p.currency = rs.currency
WHERE p.refunded_at IS NULL
    AND p.dispute_lost_at IS NULL
    AND NOT p.is_test
    AND p.coin_pack_id IS NULL
    AND NOT EXISTS (
        SELECT 1
        FROM royalty_statement_purchases rsp
        WHERE rsp.tenant_id = p.tenant_id
            AND rsp.purchase_id = p.id
    );

-- VIEW: royalty_late_subscription_payments
-- Each subscription payment that falls within a closed statement's bounds, in
-- its currency, that is still a sale, and that no statement has counted, as
-- royalty_late_purchases is for a purchase. A payment falls at the later of
-- the end of its period and when it was recorded, created_at, so that one
-- paid after its period ended, after dunning, marked paid outside Stripe, or
-- reported late, falls in a month that was still open when it was recorded.
--
-- Whether the payment is shared with anyone is left to the close that counts
-- it, which writes down a payment it shares with no one as well, as counted
-- with nothing: the episodes a payment is shared among are fixed by the first
-- close that counts it, and one it shared with no one stays so. One an
-- earlier close left unshared without writing it down is not late, and is
-- left out.
CREATE VIEW royalty_late_subscription_payments WITH (security_invoker = true) AS
SELECT
    sp.tenant_id,
    sp.id AS subscription_payment_id,
    sp.currency,
    GREATEST(sp.period_end, sp.created_at) AS counted_at,
    rs.period
FROM royalty_statements rs
JOIN subscription_payments sp ON sp.tenant_id = rs.tenant_id
    AND GREATEST(sp.period_end, sp.created_at) >= rs.starts_at
    AND GREATEST(sp.period_end, sp.created_at) < rs.ends_at
    AND sp.currency = rs.currency
WHERE COALESCE(sp.refunded_amount, 0) < sp.amount
    AND sp.dispute_lost_at IS NULL
    AND NOT sp.is_test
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
    );
