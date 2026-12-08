-- A refund a closed statement took off the Authors can fail at the provider
-- afterwards, which leaves the tenant with the money. The views that find
-- what a close still has to carry found a sale only when its net had fallen
-- below what the statements counted, so the Authors' pay stayed reduced for a
-- refund that never happened. They now find a net that has moved either way,
-- and an adjustment line puts back what a failed refund had taken off, so the
-- constraints that held an adjustment to taking back are loosened to let it.
--
-- A sale refunded in full before its own month closed is in no statement, so
-- one whose refund fails after that close is found by royalty_late_purchases
-- or royalty_late_subscription_payments and counted by the next close as a
-- sale of its own: nothing here changes for it.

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
-- purchase counts as a sale while it is neither refunded in full nor lost to a
-- dispute, the rule the month's own lines apply, so a lost dispute is carried
-- as a full refund is. A close carries the rows of statements of earlier
-- months than its own, and a preview shows the same rows, so the two cannot
-- disagree.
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
    SELECT
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN 1 ELSE 0 END AS sale_count,
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN purchase_royalty_basis(p.list_price, p.price_at_purchase) ELSE 0 END AS gross_amount,
        CASE WHEN p.refunded_at IS NULL AND p.dispute_lost_at IS NULL THEN purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase) ELSE 0 END AS refunded_amount
) cur
WHERE (p.refunded_amount IS NOT NULL OR p.dispute_lost_at IS NOT NULL)
    AND p.coin_pack_id IS NULL
    AND sale.sale_count = 1
    AND cur.gross_amount - cur.refunded_amount <> counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_uncarried_episode_refunds
-- royalty_uncarried_refunds divided over the episodes a purchase paid for, by
-- episode. A purchase counts a sale of every episode it paid for, so its
-- change of sale_count is each episode's, and its change of royalty basis
-- each episode's part of it. An episode's change of refund is its part of the
-- refund now less its part of the refund the statements have counted, each
-- divided by episode_part_of_purchase_amount over the purchase's royalty
-- basis, which is how the lines of the month the purchase was sold in divided
-- it.
--
-- An episode whose net that leaves unchanged, one that takes none of a small
-- refund's growth, has no row, as a purchase whose net has not moved has none
-- in royalty_uncarried_refunds. Its part of the refund is still counted: the
-- next change is measured from the purchase's whole refund.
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
WHERE part.gross_amount - part.refunded_amount <> 0;

-- VIEW: royalty_uncarried_subscription_refunds
-- Each subscription payment a statement shared whose net, its amount less
-- what went back, has moved since, with the change still to be carried and
-- the statement that shared it, as royalty_uncarried_refunds is for a
-- purchase: the net falls with a refund or a lost dispute and rises when a
-- refund a statement carried fails at the provider, and the statement that
-- shared the payment is the earliest with a row for it. A payment that
-- statement shared with no one has a row of sale_count 0 and none of this.
-- A payment counts as a sale while it is neither refunded in full nor lost to
-- a dispute, so a lost dispute is carried as a full refund is. A close
-- carries the rows of statements of earlier months than its own, and a
-- preview shows the same rows, so the two cannot disagree.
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
        SELECT CASE WHEN sp.dispute_lost_at IS NULL AND sp.refunded_amount < sp.amount THEN 1 ELSE 0 END AS sale_count,
            CASE WHEN sp.dispute_lost_at IS NULL AND sp.refunded_amount < sp.amount THEN sp.amount ELSE 0 END AS gross_amount,
            CASE WHEN sp.dispute_lost_at IS NULL AND sp.refunded_amount < sp.amount THEN sp.refunded_amount ELSE 0 END AS refunded_amount
    ) cur
WHERE (sp.refunded_amount IS NOT NULL OR sp.dispute_lost_at IS NOT NULL)
    AND sale.sale_count = 1
    AND cur.gross_amount - cur.refunded_amount <> counted.gross_amount - counted.refunded_amount;

-- VIEW: royalty_uncarried_subscription_episode_refunds
-- royalty_uncarried_subscription_refunds spread over the parts the statement
-- that shared each payment credited, as royalty_uncarried_episode_refunds
-- spreads a purchase's: each part's change of refund is its part of the refund
-- now less its part of the refund the statements have counted, each divided
-- by episode_part_of_purchase_amount, which is how the month's own lines
-- divided it. A part whose net that leaves unchanged has no row.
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
WHERE part.gross_amount - part.refunded_amount <> 0;

-- The constraints below are added NOT VALID, and the next migration validates
-- them on its own: a CHECK added valid scans its table under the ACCESS
-- EXCLUSIVE lock that dropping the one it replaces takes, which blocks every
-- read of the statements while the scan runs. Each is looser than the one it
-- replaces, so every row already there passes it.

-- CONSTRAINT: royalty_statement_lines royalty_statement_lines_amounts_check
-- A line of sales counts at least one sale, and never refunds more than its
-- gross. An adjustment's figures are changes, which take back or put back, so
-- they may have either sign.
ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_amounts_check,
    ADD CONSTRAINT royalty_statement_lines_amounts_check CHECK ((((adjusted_statement_id IS NULL) AND (adjusted_line_number IS NULL) AND (sale_count > 0) AND (refunded_amount >= 0) AND (gross_amount >= refunded_amount)) OR ((adjusted_statement_id IS NOT NULL) AND (adjusted_line_number IS NOT NULL)))) NOT VALID;

-- CONSTRAINT: royalty_statement_lines royalty_statement_lines_payout_check
-- A line of sales' payout is recomputable from the line alone. An
-- adjustment's is the change of the adjusted line's payout, negative for a
-- refund and positive for a refund that failed after a statement carried it.
ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_payout_check,
    ADD CONSTRAINT royalty_statement_lines_payout_check CHECK ((((adjusted_statement_id IS NULL) AND (payout_amount = (((gross_amount - refunded_amount) * share_bps) / 10000))) OR (adjusted_statement_id IS NOT NULL))) NOT VALID;

-- CONSTRAINT: royalty_statement_lines royalty_statement_lines_tax_check
-- An adjustment's tax has the sign of its payout.
ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_tax_check,
    ADD CONSTRAINT royalty_statement_lines_tax_check CHECK ((((tax_rate_bps IS NULL) AND (tax_amount IS NULL)) OR ((tax_rate_bps >= 1) AND (tax_rate_bps <= 10000) AND (((adjusted_statement_id IS NULL) AND (tax_amount = tax_included(payout_amount, tax_rate_bps))) OR ((adjusted_statement_id IS NOT NULL) AND (tax_amount IS NOT NULL)))))) NOT VALID;

-- CONSTRAINT: royalty_statements royalty_statements_amounts_check
-- total_adjustment is what the adjustment lines take back of earlier months'
-- net less what they put back, so it may have either sign.
ALTER TABLE ONLY royalty_statements
    DROP CONSTRAINT royalty_statements_amounts_check,
    ADD CONSTRAINT royalty_statements_amounts_check CHECK (((total_gross >= 0) AND (total_refunded >= 0))) NOT VALID;
