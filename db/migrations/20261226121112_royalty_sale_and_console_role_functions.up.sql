-- Two rules several queries ask about, each written once: which console role an
-- account holds, and which purchases and subscription payments a royalty
-- statement counts as sales.
--
-- The sale rules are functions rather than views because the royalty views the
-- release before reads apply them too. A new view would reach no role until
-- `db roles` runs, and until then the closes of that release would be refused
-- on the views it already reads; a function every role may execute is there as
-- soon as the migration is.

-- FUNCTION: user_console_role
-- The strongest console role an account holds, and '' for an account with
-- none. The ranking is the one tenantRoleRank in server/internal/auth/roles.go
-- resolves a signed-in account's role by, and the two change together.
CREATE FUNCTION user_console_role(user_id uuid) RETURNS text
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
    AS $$
    SELECT COALESCE(
        (
            SELECT tur.role
            FROM tenant_user_roles tur
            WHERE tur.user_id = user_console_role.user_id
            ORDER BY CASE
                    WHEN tur.role = 'tenant_admin' THEN 3
                    WHEN tur.role = 'tenant_editor' THEN 2
                    WHEN tur.role = 'tenant_auditor' THEN 1
                    ELSE 0
                END DESC,
                tur.role ASC
            LIMIT 1
        ),
        ''::text
    )
$$;

-- FUNCTION: purchase_is_royalty_sale
-- Whether a royalty statement counts a purchase as a sale. One refunded in full
-- is no sale, and neither is one whose dispute was lost, whose money the
-- reader's bank returned; a partial refund stays a sale. A test purchase, from
-- a store's sandbox or a payment provider's test mode, paid the tenant nothing.
-- A pack of coins is no sale of its own: its money is the price of the
-- purchases its coins paid for. The month and the currency are the
-- statement's, and stay the caller's to compare.
CREATE FUNCTION purchase_is_royalty_sale(refunded_at timestamp with time zone, dispute_lost_at timestamp with time zone, is_test boolean, coin_pack_id uuid) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
    SELECT purchase_is_royalty_sale.refunded_at IS NULL
        AND purchase_is_royalty_sale.dispute_lost_at IS NULL
        AND NOT purchase_is_royalty_sale.is_test
        AND purchase_is_royalty_sale.coin_pack_id IS NULL
$$;

-- FUNCTION: subscription_payment_is_royalty_sale
-- purchase_is_royalty_sale for a subscription payment, which is refunded in
-- full once refunded_amount reaches its amount.
CREATE FUNCTION subscription_payment_is_royalty_sale(amount integer, refunded_amount integer, dispute_lost_at timestamp with time zone, is_test boolean) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
    SELECT COALESCE(subscription_payment_is_royalty_sale.refunded_amount, 0) < subscription_payment_is_royalty_sale.amount
        AND subscription_payment_is_royalty_sale.dispute_lost_at IS NULL
        AND NOT subscription_payment_is_royalty_sale.is_test
$$;

-- VIEW: royalty_uncarried_refunds
-- Each purchase a statement has counted whose net, its royalty basis less the
-- part of it its refund takes back, has moved since, with the change still to
-- be carried and the statement that counted it as a sale. The net falls when a
-- refund or a lost dispute is recorded, and rises when a refund fails at the
-- provider after a statement carried it: the change is then positive, and the
-- adjustment puts back on the line what the refund had taken off it.
--
-- The statement that counted the purchase is the earliest of those with a row
-- for it. That is the statement of the month it was sold in, unless it was
-- recorded after that month was closed, and then the statement that counted it
-- late, whose lines hold it. Every later row is a change a close carried, and
-- a close carries only into a month later than the one that counted the sale;
-- a sale refunded in full and then restored by a failed refund has a second
-- row of sale_count 1, so the earliest is the one that names the line. A
-- purchase counts as a sale while purchase_is_royalty_sale says so, the rule
-- the month's own lines apply, so a lost dispute is carried as a full refund
-- is. A close carries the rows of statements of earlier months than its own,
-- and a preview shows the same rows, so the two cannot disagree.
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
-- is what keeps a close from summing every purchase the tenant ever sold. A
-- refund that failed in full leaves an amount of 0 rather than none, which is
-- what keeps the purchase here until what was carried of it is put back.
CREATE OR REPLACE VIEW royalty_uncarried_refunds WITH (security_invoker = true) AS
SELECT
    p.tenant_id,
    p.id AS purchase_id,
    p.currency,
    sale.statement_id,
    sale.period,
    (cur.sale_count - counted.sale_count)::integer AS sale_count,
    (cur.gross_amount - counted.gross_amount)::bigint AS gross_amount,
    (cur.refunded_amount - counted.refunded_amount)::bigint AS refunded_amount,
    counted.refunded_amount::bigint AS counted_refunded_amount
FROM purchases p
CROSS JOIN LATERAL (
    SELECT
        rs.id AS statement_id,
        rs.period,
        rsp.sale_count
    FROM royalty_statement_purchases rsp
    JOIN royalty_statements rs ON rs.tenant_id = rsp.tenant_id
        AND rs.id = rsp.statement_id
    WHERE rsp.tenant_id = p.tenant_id
        AND rsp.purchase_id = p.id
    ORDER BY rs.period
    LIMIT 1
) sale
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
    SELECT purchase_is_royalty_sale(p.refunded_at, p.dispute_lost_at, p.is_test, p.coin_pack_id) AS is_sale
) still
CROSS JOIN LATERAL (
    SELECT
        CASE WHEN still.is_sale THEN 1 ELSE 0 END AS sale_count,
        CASE WHEN still.is_sale THEN purchase_royalty_basis(p.list_price, p.price_at_purchase) ELSE 0 END AS gross_amount,
        CASE WHEN still.is_sale THEN purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase) ELSE 0 END AS refunded_amount
) cur
WHERE (p.refunded_amount IS NOT NULL OR p.dispute_lost_at IS NOT NULL)
    AND p.coin_pack_id IS NULL
    AND sale.sale_count = 1
    AND cur.gross_amount - cur.refunded_amount <> counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_uncarried_subscription_refunds
-- Each subscription payment a statement shared whose net, its amount less
-- what went back, has moved since, with the change still to be carried and
-- the statement that shared it, as royalty_uncarried_refunds is for a
-- purchase: the net falls with a refund or a lost dispute and rises when a
-- refund a statement carried fails at the provider, and the statement that
-- shared the payment is the earliest with a row for it. A payment that
-- statement shared with no one has a row of sale_count 0 and none of this.
-- A payment counts as a sale while subscription_payment_is_royalty_sale says
-- so, so a lost dispute is carried as a full refund is. A close carries the
-- rows of statements of earlier months than its own, and a preview shows the
-- same rows, so the two cannot disagree.
--
-- Only a payment with a refund or a lost dispute on it can have a row, which
-- is what keeps a close from summing every payment the tenant was ever paid.
CREATE OR REPLACE VIEW royalty_uncarried_subscription_refunds WITH (security_invoker = true) AS
SELECT sp.tenant_id,
    sp.id AS subscription_payment_id,
    sp.currency,
    sale.statement_id,
    sale.period,
    (cur.sale_count - counted.sale_count)::integer AS sale_count,
    (cur.gross_amount - counted.gross_amount)::bigint AS gross_amount,
    (cur.refunded_amount - counted.refunded_amount)::bigint AS refunded_amount,
    counted.refunded_amount::bigint AS counted_refunded_amount
FROM subscription_payments sp
    CROSS JOIN LATERAL (
        SELECT rs.id AS statement_id,
            rs.period,
            rssp.sale_count
        FROM royalty_statement_subscription_payments rssp
            JOIN royalty_statements rs ON rs.tenant_id = rssp.tenant_id
            AND rs.id = rssp.statement_id
        WHERE rssp.tenant_id = sp.tenant_id
            AND rssp.subscription_payment_id = sp.id
        ORDER BY rs.period
        LIMIT 1
    ) sale
    CROSS JOIN LATERAL (
        SELECT sum(rssp.sale_count) AS sale_count,
            sum(rssp.gross_amount) AS gross_amount,
            sum(rssp.refunded_amount) AS refunded_amount
        FROM royalty_statement_subscription_payments rssp
        WHERE rssp.tenant_id = sp.tenant_id
            AND rssp.subscription_payment_id = sp.id
    ) counted
    CROSS JOIN LATERAL (
        SELECT subscription_payment_is_royalty_sale(sp.amount, sp.refunded_amount, sp.dispute_lost_at, sp.is_test) AS is_sale
    ) still
    CROSS JOIN LATERAL (
        SELECT CASE WHEN still.is_sale THEN 1 ELSE 0 END AS sale_count,
            CASE WHEN still.is_sale THEN sp.amount ELSE 0 END AS gross_amount,
            CASE WHEN still.is_sale THEN COALESCE(sp.refunded_amount, 0) ELSE 0 END AS refunded_amount
    ) cur
WHERE (sp.refunded_amount IS NOT NULL OR sp.dispute_lost_at IS NOT NULL)
    AND sale.sale_count = 1
    AND cur.gross_amount - cur.refunded_amount <> counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_late_purchases
-- Each sale that falls within a closed statement's bounds, in its currency,
-- and that no statement has counted: one recorded after that statement was
-- closed. A sale is what the month's own lines count as one, as
-- purchase_is_royalty_sale says. period is the closed month the sale falls
-- in, which a close compares with its own to count only the sales of earlier
-- months, as it carries only their refunds.
--
-- Unlike royalty_uncarried_refunds, this reads every sale of every closed
-- month, each looked up in royalty_statement_purchases by its key: every sale
-- recorded in time has a row there, and nothing narrower tells apart the
-- few that do not.
CREATE OR REPLACE VIEW royalty_late_purchases WITH (security_invoker = true) AS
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
WHERE purchase_is_royalty_sale(p.refunded_at, p.dispute_lost_at, p.is_test, p.coin_pack_id)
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
CREATE OR REPLACE VIEW royalty_late_subscription_payments WITH (security_invoker = true) AS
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
WHERE subscription_payment_is_royalty_sale(sp.amount, sp.refunded_amount, sp.dispute_lost_at, sp.is_test)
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
