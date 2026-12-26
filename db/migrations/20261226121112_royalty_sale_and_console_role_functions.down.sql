-- Back to the views that spell the rules out, which has to come before the
-- functions they read are dropped.

-- VIEW: royalty_late_subscription_payments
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

-- VIEW: royalty_late_purchases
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

-- VIEW: royalty_uncarried_subscription_refunds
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
        SELECT CASE WHEN sp.dispute_lost_at IS NULL AND sp.refunded_amount < sp.amount THEN 1 ELSE 0 END AS sale_count,
            CASE WHEN sp.dispute_lost_at IS NULL AND sp.refunded_amount < sp.amount THEN sp.amount ELSE 0 END AS gross_amount,
            CASE WHEN sp.dispute_lost_at IS NULL AND sp.refunded_amount < sp.amount THEN sp.refunded_amount ELSE 0 END AS refunded_amount
    ) cur
WHERE (sp.refunded_amount IS NOT NULL OR sp.dispute_lost_at IS NOT NULL)
    AND sale.sale_count = 1
    AND cur.gross_amount - cur.refunded_amount <> counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_uncarried_refunds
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
    SELECT
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN 1 ELSE 0 END AS sale_count,
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN purchase_royalty_basis(p.list_price, p.price_at_purchase) ELSE 0 END AS gross_amount,
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase) ELSE 0 END AS refunded_amount
) cur
WHERE (p.refunded_amount IS NOT NULL OR p.dispute_lost_at IS NOT NULL)
    AND p.coin_pack_id IS NULL
    AND sale.sale_count = 1
    AND cur.gross_amount - cur.refunded_amount <> counted.gross_amount - counted.refunded_amount;

DROP FUNCTION subscription_payment_is_royalty_sale(integer, integer, timestamp with time zone, boolean);
DROP FUNCTION purchase_is_royalty_sale(timestamp with time zone, timestamp with time zone, boolean, uuid);
DROP FUNCTION user_console_role(uuid);
