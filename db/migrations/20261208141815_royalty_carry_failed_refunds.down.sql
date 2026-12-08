-- Back to the views that carry a net only when it has fallen. An adjustment a
-- statement closed since this migration wrote that puts a failed refund back
-- stays as it was written, so the constraints that held an adjustment to
-- taking back come back NOT VALID: the rows already there are not checked
-- against them, the rows written from here on are.

-- VIEW: royalty_uncarried_refunds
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

-- VIEW: royalty_uncarried_episode_refunds
CREATE OR REPLACE VIEW royalty_uncarried_episode_refunds WITH (security_invoker = true) AS
SELECT
    u.tenant_id,
    u.purchase_id,
    pp.episode_id,
    u.currency,
    u.statement_id,
    u.period,
    u.sale_count,
    part.gross_amount,
    part.refunded_amount
FROM royalty_uncarried_refunds u
JOIN purchases p ON p.tenant_id = u.tenant_id
    AND p.id = u.purchase_id
JOIN purchase_episode_parts pp ON pp.tenant_id = u.tenant_id
    AND pp.purchase_id = u.purchase_id
CROSS JOIN LATERAL (
    SELECT
        (u.sale_count * pp.royalty_price)::bigint AS gross_amount,
        (
            episode_part_of_purchase_amount(u.counted_refunded_amount + u.refunded_amount, pp.royalty_price, purchase_royalty_basis(p.list_price, p.price_at_purchase))
            - episode_part_of_purchase_amount(u.counted_refunded_amount, pp.royalty_price, purchase_royalty_basis(p.list_price, p.price_at_purchase))
        )::bigint AS refunded_amount
) part
WHERE part.gross_amount - part.refunded_amount < 0;

-- VIEW: royalty_uncarried_subscription_refunds
CREATE OR REPLACE VIEW royalty_uncarried_subscription_refunds WITH (security_invoker = true) AS
SELECT sp.tenant_id,
    sp.id AS subscription_payment_id,
    sp.currency,
    rs.id AS statement_id,
    rs.period,
    (cur.sale_count - counted.sale_count)::integer AS sale_count,
    (cur.gross_amount - counted.gross_amount)::bigint AS gross_amount,
    (cur.refunded_amount - counted.refunded_amount)::bigint AS refunded_amount,
    counted.refunded_amount::bigint AS counted_refunded_amount
FROM subscription_payments sp
    JOIN royalty_statement_subscription_payments sale ON sale.tenant_id = sp.tenant_id
    AND sale.subscription_payment_id = sp.id
    AND sale.sale_count = 1
    JOIN royalty_statements rs ON rs.tenant_id = sale.tenant_id
    AND rs.id = sale.statement_id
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
    AND cur.gross_amount - cur.refunded_amount < counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_uncarried_subscription_episode_refunds
CREATE OR REPLACE VIEW royalty_uncarried_subscription_episode_refunds WITH (security_invoker = true) AS
SELECT u.tenant_id,
    u.subscription_payment_id,
    pt.episode_id,
    u.currency,
    u.statement_id,
    u.period,
    u.sale_count,
    part.gross_amount,
    part.refunded_amount
FROM royalty_uncarried_subscription_refunds u
    JOIN subscription_payments sp ON sp.tenant_id = u.tenant_id
    AND sp.id = u.subscription_payment_id
    JOIN royalty_statement_subscription_parts pt ON pt.tenant_id = u.tenant_id
    AND pt.subscription_payment_id = u.subscription_payment_id
    CROSS JOIN LATERAL (
        SELECT (u.sale_count * pt.price)::bigint AS gross_amount,
            (
                episode_part_of_purchase_amount(u.counted_refunded_amount + u.refunded_amount, pt.price, sp.amount)
                - episode_part_of_purchase_amount(u.counted_refunded_amount, pt.price, sp.amount)
            )::bigint AS refunded_amount
    ) part
WHERE part.gross_amount - part.refunded_amount < 0;

ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_amounts_check,
    ADD CONSTRAINT royalty_statement_lines_amounts_check CHECK ((((adjusted_statement_id IS NULL) AND (adjusted_line_number IS NULL) AND (sale_count > 0) AND (refunded_amount >= 0) AND (gross_amount >= refunded_amount)) OR ((adjusted_statement_id IS NOT NULL) AND (adjusted_line_number IS NOT NULL) AND (sale_count <= 0) AND (gross_amount <= 0) AND (gross_amount < refunded_amount)))) NOT VALID;

ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_payout_check,
    ADD CONSTRAINT royalty_statement_lines_payout_check CHECK ((((adjusted_statement_id IS NULL) AND (payout_amount = (((gross_amount - refunded_amount) * share_bps) / 10000))) OR ((adjusted_statement_id IS NOT NULL) AND (payout_amount <= 0)))) NOT VALID;

ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_tax_check,
    ADD CONSTRAINT royalty_statement_lines_tax_check CHECK ((((tax_rate_bps IS NULL) AND (tax_amount IS NULL)) OR ((tax_rate_bps >= 1) AND (tax_rate_bps <= 10000) AND (((adjusted_statement_id IS NULL) AND (tax_amount = tax_included(payout_amount, tax_rate_bps))) OR ((adjusted_statement_id IS NOT NULL) AND (tax_amount <= 0)))))) NOT VALID;

ALTER TABLE ONLY royalty_statements
    DROP CONSTRAINT royalty_statements_amounts_check,
    ADD CONSTRAINT royalty_statements_amounts_check CHECK (((total_gross >= 0) AND (total_refunded >= 0) AND (total_adjustment <= 0))) NOT VALID;
