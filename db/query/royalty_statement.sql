-- name: GetRoyaltyMonthBounds :one
-- The instants a tenant month runs between. A month starts where the statement
-- of the month before it ended, and ends where the statement of the month
-- after it started; a neighbour not closed yet leaves that bound at the
-- month's own midnight in the given zone, the tenant's current one. A closed
-- month's bounds never move, so a tenant that changes its zone between two
-- closes leaves no hour in neither month and none in both.
--
-- database_now is the instant the transaction started on the database's
-- clock, the one every purchase is dated by, which is what a close decides
-- whether the month is over on.
SELECT
    COALESCE(
        (
            SELECT rs.ends_at
            FROM royalty_statements rs
            WHERE rs.tenant_id = sqlc.arg('tenant_id')
                AND rs.period = (sqlc.arg('period')::date - interval '1 month')::date
        ),
        sqlc.arg('period')::date::timestamp AT TIME ZONE sqlc.arg('time_zone')::text
    )::timestamptz AS starts_at,
    COALESCE(
        (
            SELECT rs.starts_at
            FROM royalty_statements rs
            WHERE rs.tenant_id = sqlc.arg('tenant_id')
                AND rs.period = (sqlc.arg('period')::date + interval '1 month')::date
        ),
        (sqlc.arg('period')::date + interval '1 month')::timestamp AT TIME ZONE sqlc.arg('time_zone')::text
    )::timestamptz AS ends_at,
    now()::timestamptz AS database_now;

-- name: ListRoyaltyLatePurchasesForPeriod :many
-- The sales of closed months earlier than the one asked for that no statement
-- has counted, recorded after their month was closed, which a close of the
-- month counts as its own sales. Only a later month counts them, as only a
-- later month carries a closed month's refunds.
SELECT
    l.purchase_id,
    l.purchased_at
FROM royalty_late_purchases l
WHERE l.tenant_id = sqlc.arg('tenant_id')
    AND l.currency = sqlc.arg('currency')::text
    AND l.period < sqlc.arg('period')::date
ORDER BY l.purchased_at, l.purchase_id;

-- name: ListRoyaltyLinesForPeriod :many
-- Computes the lines of one tenant month: every credit on an episode sold in
-- the month, with the month's sales of that episode. It is what a close
-- writes and what a preview shows, so the two cannot disagree.
--
-- A sale is credited at its royalty basis, purchase_royalty_basis: the price
-- before a promotion code's discount, the tenant having chosen the promotion,
-- and what was paid for a sale no code discounted. A refund takes back the
-- share of that basis purchase_royalty_refunded_amount gives, the share of
-- the payment returned. A sale of a volume or of the rest of a series is a
-- sale of each episode in it, at the part of its basis purchase_episode_parts
-- says that episode accounts for (royalty_price), and with the part of its
-- refund episode_part_of_purchase_amount gives that episode. The parts are narrowed
-- to the month as well, by their own purchased_at: the join on purchase_id
-- alone is not pushed into the branches of the view's union, and each branch
-- would read the purchases of every month the tenant ever sold in.
--
-- The month runs between the bounds GetRoyaltyMonthBounds answers for it, and
-- counts besides the sales of earlier months recorded after those were
-- closed, late_purchase_ids, as ListRoyaltyLatePurchasesForPeriod answers
-- them. parts_from is the earlier of starts_at and the earliest instant any
-- of them was sold at, from which the parts are read.
--
-- A fully refunded sale is not a sale, and neither is one whose dispute was
-- lost, whose money the reader's bank returned; a partial refund stays a sale
-- and is carried as refunded_amount. A test purchase, from a store's sandbox or a
-- payment provider's test mode, paid the tenant nothing and is not a sale
-- either, and neither is one paid in a currency other than the one asked
-- for, the tenant's: its price cannot be added to theirs. An episode paid
-- with coins is a sale at what its coins were paid for, which its purchase
-- records as its price, and a pack of coins is no sale of an episode. The
-- payout is
-- floored per line over the month's sum, which keeps the rounding loss to one
-- minor unit of the currency per line.
--
-- A tip is split among the episode's credits as a sale is, on a line of its
-- own: source is `tip` on the line of the month's tips to a credit and `sale`
-- on the line of its sales, and the lines of sales come first.
--
-- A credit's sales are cut into one line per tax rate the purchases recorded,
-- so a line's payout includes tax at one rate, the line's, which the close
-- works out from the payout. Sales made without a rate are a line of their
-- own, with none; a month in which the rate never changed has the lines it
-- would have had without tax.
SELECT
    (CASE WHEN p.kind = 'tip' THEN 'tip' ELSE 'sale' END)::text AS source,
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
    sum(pp.royalty_price)::bigint AS gross_amount,
    sum(part.refunded_amount)::bigint AS refunded_amount,
    ec.share_bps,
    ((sum(pp.royalty_price) - sum(part.refunded_amount)) * ec.share_bps / 10000)::bigint AS payout_amount,
    p.tax_rate_bps
FROM purchases p
JOIN purchase_episode_parts pp ON pp.tenant_id = p.tenant_id
    AND pp.purchase_id = p.id
    AND pp.purchased_at >= sqlc.arg('parts_from')::timestamptz
    AND pp.purchased_at < sqlc.arg('ends_at')::timestamptz
CROSS JOIN LATERAL (
    SELECT episode_part_of_purchase_amount(
        purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase),
        pp.royalty_price,
        purchase_royalty_basis(p.list_price, p.price_at_purchase)
    ) AS refunded_amount
) part
JOIN episodes e ON e.tenant_id = pp.tenant_id AND e.id = pp.episode_id
CROSS JOIN LATERAL episode_translation_for(e.id, '') et
JOIN series s ON s.tenant_id = e.tenant_id AND s.id = e.series_id
CROSS JOIN LATERAL series_translation_for(s.id, '') str
JOIN episode_creators ec ON ec.tenant_id = pp.tenant_id AND ec.episode_id = pp.episode_id
JOIN creators c ON c.tenant_id = ec.tenant_id AND c.id = ec.creator_id
LEFT JOIN creator_roles r ON r.tenant_id = ec.tenant_id AND r.id = ec.role_id
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.refunded_at IS NULL
    AND p.dispute_lost_at IS NULL
    AND NOT p.is_test
    AND p.currency = sqlc.arg('currency')::text
    AND (
        (
            p.purchased_at >= sqlc.arg('starts_at')::timestamptz
            AND p.purchased_at < sqlc.arg('ends_at')::timestamptz
        )
        OR p.id = ANY(sqlc.arg('late_purchase_ids')::uuid[])
    )
GROUP BY
    1,
    s.id, s.public_id, str.title,
    e.id, e.public_id, et.title, e.order_index,
    ec.creator_id, c.public_id, c.name,
    ec.role_id, r.public_id, r.name,
    ec.display_order, ec.share_bps,
    p.tax_rate_bps
ORDER BY 1, str.title, s.id, e.order_index, e.id, ec.display_order, ec.creator_id, ec.role_id NULLS FIRST, p.tax_rate_bps NULLS FIRST;

-- name: GetRoyaltySalesTotalsForPeriod :one
-- Totals the month's sales once each, however many episodes and creators a
-- sale is credited to. The month, the late sales, the refund rule, the
-- currency, and the royalty basis are those of ListRoyaltyLinesForPeriod. A
-- purchase of a pack of coins is left out: its money is the price of the
-- purchases its coins paid for, which are counted here.
SELECT
    COALESCE(sum(purchase_royalty_basis(p.list_price, p.price_at_purchase)), 0)::bigint AS total_gross,
    COALESCE(sum(purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase)), 0)::bigint AS total_refunded
FROM purchases p
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.refunded_at IS NULL
    AND p.dispute_lost_at IS NULL
    AND NOT p.is_test
    AND p.coin_pack_id IS NULL
    AND p.currency = sqlc.arg('currency')::text
    AND (
        (
            p.purchased_at >= sqlc.arg('starts_at')::timestamptz
            AND p.purchased_at < sqlc.arg('ends_at')::timestamptz
        )
        OR p.id = ANY(sqlc.arg('late_purchase_ids')::uuid[])
    );

-- name: ListRoyaltyAdjustmentLinesForPeriod :many
-- Computes the adjustment lines of one tenant month: for each line of a
-- statement of an earlier month, the refunds and lost disputes recorded on its
-- sales since they were counted, and the refunds that failed at the provider
-- after a statement carried them, at the share that line applied and under
-- the names it was closed with. A credit added or edited since that close
-- changes nothing here. A sale in another currency than the one asked for was
-- never counted by a statement in it.
--
-- The payout is what the changes take off the adjusted line's payout, or put
-- back on it for a failed refund: the line's net after them times its share,
-- floored as the line was, less the same over its net before them, which is
-- the line's own net and every adjustment it has had since. Changes of several
-- sales that cancel out on one line, a failed refund of one and a refund of
-- another of the same amount, leave it no adjustment. A statement lists these after the month's own
-- lines, oldest adjusted month first. A refund of a volume or of the rest of
-- a series is carried to the line of each episode in it, by the part
-- royalty_uncarried_episode_refunds gives that episode.
--
-- A refund of a subscription payment is carried the same way, to the
-- subscription line of each episode the payment was shared to, by the part
-- royalty_uncarried_subscription_episode_refunds gives it; a refund of a sale
-- reaches the episode's line of sales alone, and a refund of a tip its line
-- of tips. A line closed before lines had a source is one of sales.
--
-- A refund reaches the line of the tax rate its purchase or payment recorded,
-- since a month whose rate changed has a line per rate, and the adjustment
-- takes that line's rate. counted_payout_amount is what the line has paid so
-- far, its own payout and every adjustment it has had added up, which the
-- adjustment's tax is worked out from as its payout is from the net: the tax
-- of what the line pays after the adjustment less the tax of what it paid
-- before. A statement the previous release closed cut no line
-- by rate, so a refund of a sale with a rate that finds no line of its rate
-- there reaches the credit's line with none, and the refunds of every rate
-- carried to one line are added up into one adjustment of it.
WITH carried AS (
    SELECT
        (CASE WHEN p.kind = 'tip' THEN 'tip' ELSE 'sale' END)::text AS source,
        u.tenant_id,
        u.statement_id,
        u.period,
        u.episode_id,
        p.tax_rate_bps,
        sum(u.sale_count)::integer AS sale_count,
        sum(u.gross_amount)::bigint AS gross_amount,
        sum(u.refunded_amount)::bigint AS refunded_amount
    FROM royalty_uncarried_episode_refunds u
    JOIN purchases p ON p.tenant_id = u.tenant_id AND p.id = u.purchase_id
    WHERE u.tenant_id = sqlc.arg('tenant_id')
        AND u.currency = sqlc.arg('currency')::text
        AND u.period < sqlc.arg('period')::date
    GROUP BY 1, u.tenant_id, u.statement_id, u.period, u.episode_id, p.tax_rate_bps
    UNION ALL
    SELECT
        'subscription'::text AS source,
        u.tenant_id,
        u.statement_id,
        u.period,
        u.episode_id,
        sp.tax_rate_bps,
        sum(u.sale_count)::integer AS sale_count,
        sum(u.gross_amount)::bigint AS gross_amount,
        sum(u.refunded_amount)::bigint AS refunded_amount
    FROM royalty_uncarried_subscription_episode_refunds u
    JOIN subscription_payments sp ON sp.tenant_id = u.tenant_id AND sp.id = u.subscription_payment_id
    WHERE u.tenant_id = sqlc.arg('tenant_id')
        AND u.currency = sqlc.arg('currency')::text
        AND u.period < sqlc.arg('period')::date
    GROUP BY u.tenant_id, u.statement_id, u.period, u.episode_id, sp.tax_rate_bps
),
matched AS (
    SELECT
        carried.source,
        carried.period,
        l.tenant_id,
        l.statement_id,
        l.line_number,
        sum(carried.sale_count)::integer AS sale_count,
        sum(carried.gross_amount)::bigint AS gross_amount,
        sum(carried.refunded_amount)::bigint AS refunded_amount
    FROM carried
    JOIN royalty_statement_lines l ON l.tenant_id = carried.tenant_id
        AND l.statement_id = carried.statement_id
        AND l.episode_id = carried.episode_id
        AND l.adjusted_statement_id IS NULL
        AND COALESCE(l.source, 'sale') = carried.source
        AND (
            l.tax_rate_bps IS NOT DISTINCT FROM carried.tax_rate_bps
            OR (
                l.tax_rate_bps IS NULL
                AND NOT EXISTS (
                    SELECT 1
                    FROM royalty_statement_lines o
                    WHERE o.tenant_id = l.tenant_id
                        AND o.statement_id = l.statement_id
                        AND o.episode_id = l.episode_id
                        AND o.creator_id IS NOT DISTINCT FROM l.creator_id
                        AND o.role_id IS NOT DISTINCT FROM l.role_id
                        AND o.adjusted_statement_id IS NULL
                        AND COALESCE(o.source, 'sale') = carried.source
                        AND o.tax_rate_bps = carried.tax_rate_bps
                )
            )
        )
    GROUP BY carried.source, carried.period, l.tenant_id, l.statement_id, l.line_number
    HAVING sum(carried.sale_count) <> 0
        OR sum(carried.gross_amount) <> 0
        OR sum(carried.refunded_amount) <> 0
)
SELECT
    matched.source,
    l.creator_id,
    c.public_id AS creator_public_id,
    l.creator_name,
    l.series_id,
    s.public_id AS series_public_id,
    l.series_title,
    l.episode_id,
    e.public_id AS episode_public_id,
    l.episode_title,
    l.role_id,
    r.public_id AS role_public_id,
    l.role_name,
    l.statement_id AS adjusted_statement_id,
    l.line_number AS adjusted_line_number,
    matched.period AS adjusted_period,
    matched.sale_count,
    matched.gross_amount,
    matched.refunded_amount,
    l.share_bps,
    change.payout_amount,
    l.tax_rate_bps,
    counted.payout AS counted_payout_amount
FROM matched
JOIN royalty_statement_lines l ON l.tenant_id = matched.tenant_id
    AND l.statement_id = matched.statement_id
    AND l.line_number = matched.line_number
CROSS JOIN LATERAL (
    SELECT (
        l.gross_amount - l.refunded_amount
        + COALESCE(sum(a.gross_amount - a.refunded_amount), 0)
    )::bigint AS net,
    (l.payout_amount + COALESCE(sum(a.payout_amount), 0))::bigint AS payout
    FROM royalty_statement_lines a
    WHERE a.tenant_id = l.tenant_id
        AND a.adjusted_statement_id = l.statement_id
        AND a.adjusted_line_number = l.line_number
) counted
CROSS JOIN LATERAL (
    SELECT (
        (counted.net + matched.gross_amount - matched.refunded_amount) * l.share_bps / 10000
        - counted.net * l.share_bps / 10000
    )::bigint AS payout_amount
) change
LEFT JOIN creators c ON c.tenant_id = l.tenant_id AND c.id = l.creator_id
LEFT JOIN series s ON s.tenant_id = l.tenant_id AND s.id = l.series_id
LEFT JOIN episodes e ON e.tenant_id = l.tenant_id AND e.id = l.episode_id
LEFT JOIN creator_roles r ON r.tenant_id = l.tenant_id AND r.id = l.role_id
ORDER BY matched.period, l.line_number;

-- name: GetRoyaltyAdjustmentTotalForPeriod :one
-- Totals what ListRoyaltyAdjustmentLinesForPeriod takes back, less what it
-- puts back for refunds that failed, each sale and subscription payment
-- counted once however many episodes and creators it is credited to.
SELECT (
    COALESCE((
        SELECT sum(u.gross_amount - u.refunded_amount)
        FROM royalty_uncarried_refunds u
        WHERE u.tenant_id = sqlc.arg('tenant_id')
            AND u.currency = sqlc.arg('currency')::text
            AND u.period < sqlc.arg('period')::date
    ), 0)
    + COALESCE((
        SELECT sum(u.gross_amount - u.refunded_amount)
        FROM royalty_uncarried_subscription_refunds u
        WHERE u.tenant_id = sqlc.arg('tenant_id')
            AND u.currency = sqlc.arg('currency')::text
            AND u.period < sqlc.arg('period')::date
    ), 0)
)::bigint AS total_adjustment;

-- name: InsertRoyaltyStatement :one
-- A second close of the same month fails on royalty_statements_tenant_id_period_key.
-- The close writes down every subscription payment it counts, shared or not.
INSERT INTO royalty_statements (
    id,
    tenant_id,
    period,
    time_zone,
    starts_at,
    ends_at,
    closed_by_user_id,
    currency,
    total_gross,
    total_refunded,
    total_adjustment,
    total_payout,
    withholding_rate_bps,
    total_tax,
    total_withholding,
    records_unshared_payments
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('period'),
    sqlc.arg('time_zone'),
    sqlc.arg('starts_at'),
    sqlc.arg('ends_at'),
    sqlc.narg('closed_by_user_id'),
    sqlc.arg('currency'),
    sqlc.arg('total_gross'),
    sqlc.arg('total_refunded'),
    sqlc.arg('total_adjustment'),
    sqlc.arg('total_payout'),
    sqlc.narg('withholding_rate_bps'),
    sqlc.narg('total_tax'),
    sqlc.narg('total_withholding'),
    true
)
RETURNING *;

-- name: InsertRoyaltyStatementLines :exec
-- Writes every line of a statement in one statement. The lines travel as one
-- JSON array because several of their columns are nullable, which a typed
-- array parameter per column cannot carry.
INSERT INTO royalty_statement_lines (
    tenant_id,
    statement_id,
    line_number,
    creator_id,
    creator_name,
    series_id,
    series_title,
    episode_id,
    episode_title,
    role_id,
    role_name,
    sale_count,
    gross_amount,
    refunded_amount,
    share_bps,
    payout_amount,
    adjusted_statement_id,
    adjusted_line_number,
    source,
    tax_rate_bps,
    tax_amount
)
SELECT
    sqlc.arg('tenant_id'),
    sqlc.arg('statement_id'),
    line.line_number,
    line.creator_id,
    line.creator_name,
    line.series_id,
    line.series_title,
    line.episode_id,
    line.episode_title,
    line.role_id,
    line.role_name,
    line.sale_count,
    line.gross_amount,
    line.refunded_amount,
    line.share_bps,
    line.payout_amount,
    line.adjusted_statement_id,
    line.adjusted_line_number,
    line.source,
    line.tax_rate_bps,
    line.tax_amount
FROM jsonb_to_recordset(sqlc.arg('lines')::jsonb) AS line(
    line_number integer,
    creator_id uuid,
    creator_name text,
    series_id uuid,
    series_title text,
    episode_id uuid,
    episode_title text,
    role_id uuid,
    role_name text,
    sale_count integer,
    gross_amount bigint,
    refunded_amount bigint,
    share_bps integer,
    payout_amount bigint,
    adjusted_statement_id uuid,
    adjusted_line_number integer,
    source text,
    tax_rate_bps integer,
    tax_amount bigint
);

-- name: LockRoyaltyStatementCreators :exec
-- The Authors a close is about to write lines for, which DeleteCreator then
-- waits for. A line names its Author by no foreign key, so without this a
-- deletion that finds the Author's last credit removed after the close read
-- it would succeed and leave the close's lines naming nobody. The close is
-- serializable, so an Author deleted since its snapshot fails this lock and
-- the close runs again without the credit.
SELECT 1
FROM creators
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = ANY(sqlc.arg('ids')::uuid[])
FOR KEY SHARE;

-- name: InsertRoyaltyStatementCreatorSubtotals :exec
-- Writes every Author's subtotal of a statement in one statement, as
-- InsertRoyaltyStatementLines writes its lines.
INSERT INTO royalty_statement_creator_subtotals (
    tenant_id,
    statement_id,
    "position",
    creator_id,
    creator_name,
    payout_amount,
    tax_amount,
    withholding_amount
)
SELECT
    sqlc.arg('tenant_id'),
    sqlc.arg('statement_id'),
    subtotal."position",
    subtotal.creator_id,
    subtotal.creator_name,
    subtotal.payout_amount,
    subtotal.tax_amount,
    subtotal.withholding_amount
FROM jsonb_to_recordset(sqlc.arg('subtotals')::jsonb) AS subtotal(
    "position" integer,
    creator_id uuid,
    creator_name text,
    payout_amount bigint,
    tax_amount bigint,
    withholding_amount bigint
);

-- name: ListRoyaltyStatementCreatorSubtotals :many
-- Every Author's subtotal of a statement in the order it was closed in, with
-- the public ID of a creator that still exists. A statement closed before
-- subtotals were written has none.
SELECT
    st.*,
    c.public_id AS creator_public_id
FROM royalty_statement_creator_subtotals st
LEFT JOIN creators c ON c.tenant_id = st.tenant_id AND c.id = st.creator_id
WHERE st.tenant_id = sqlc.arg('tenant_id')
    AND st.statement_id = sqlc.arg('statement_id')
ORDER BY st."position" ASC;

-- name: InsertRoyaltyStatementPurchases :exec
-- Writes down what a statement counted of each purchase: every sale of its
-- own month and every late sale it counts, by the rules of
-- ListRoyaltyLinesForPeriod, and the change it carries of each sale
-- ListRoyaltyAdjustmentLinesForPeriod adjusts. Both
-- halves read the purchases as they stood before this statement, which is the
-- snapshot the lines were computed in. A purchase of a pack of coins is no
-- sale, and nothing of it is written down.
INSERT INTO royalty_statement_purchases (
    tenant_id,
    purchase_id,
    statement_id,
    sale_count,
    gross_amount,
    refunded_amount
)
SELECT
    p.tenant_id,
    p.id AS purchase_id,
    sqlc.arg('statement_id')::uuid AS statement_id,
    1 AS sale_count,
    purchase_royalty_basis(p.list_price, p.price_at_purchase) AS gross_amount,
    purchase_royalty_refunded_amount(COALESCE(p.refunded_amount, 0), p.list_price, p.price_at_purchase) AS refunded_amount
FROM purchases p
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.refunded_at IS NULL
    AND p.dispute_lost_at IS NULL
    AND NOT p.is_test
    AND p.coin_pack_id IS NULL
    AND p.currency = sqlc.arg('currency')::text
    AND (
        (
            p.purchased_at >= sqlc.arg('starts_at')::timestamptz
            AND p.purchased_at < sqlc.arg('ends_at')::timestamptz
        )
        OR p.id = ANY(sqlc.arg('late_purchase_ids')::uuid[])
    )
UNION ALL
SELECT
    u.tenant_id,
    u.purchase_id,
    sqlc.arg('statement_id')::uuid AS statement_id,
    u.sale_count,
    u.gross_amount::integer AS gross_amount,
    u.refunded_amount::integer AS refunded_amount
FROM royalty_uncarried_refunds u
WHERE u.tenant_id = sqlc.arg('tenant_id')
    AND u.currency = sqlc.arg('currency')::text
    AND u.period < sqlc.arg('period')::date;

-- name: GetRoyaltyStatementByPeriod :one
SELECT
    rs.*,
    u.public_id AS closed_by_user_public_id,
    u.name AS closed_by_user_name
FROM royalty_statements rs
LEFT JOIN users u ON u.tenant_id = rs.tenant_id AND u.id = rs.closed_by_user_id
WHERE rs.tenant_id = sqlc.arg('tenant_id')
    AND rs.period = sqlc.arg('period');

-- name: ListRoyaltyStatementPeriodsFrom :many
-- The months of a tenant already closed, from a month on, for the automatic
-- close to tell which of the months it owes are still open.
SELECT period
FROM royalty_statements
WHERE tenant_id = sqlc.arg('tenant_id')
    AND period >= sqlc.arg('from_period')::date
ORDER BY period;

-- name: ListRoyaltyStatementsDesc :many
-- Newest month first. The period is unique per tenant, so it alone is the
-- keyset.
SELECT
    rs.*,
    u.public_id AS closed_by_user_public_id,
    u.name AS closed_by_user_name
FROM royalty_statements rs
LEFT JOIN users u ON u.tenant_id = rs.tenant_id AND u.id = rs.closed_by_user_id
WHERE rs.tenant_id = sqlc.arg('tenant_id')
    AND (
        NOT sqlc.arg('has_cursor')::boolean
        OR rs.period < sqlc.arg('cursor_period')::date
    )
ORDER BY rs.period DESC
LIMIT sqlc.arg('row_limit');

-- name: ListRoyaltyStatementsAsc :many
-- ListRoyaltyStatementsDesc walked backwards, for a previous-page token.
SELECT
    rs.*,
    u.public_id AS closed_by_user_public_id,
    u.name AS closed_by_user_name
FROM royalty_statements rs
LEFT JOIN users u ON u.tenant_id = rs.tenant_id AND u.id = rs.closed_by_user_id
WHERE rs.tenant_id = sqlc.arg('tenant_id')
    AND rs.period > sqlc.arg('cursor_period')::date
ORDER BY rs.period ASC
LIMIT sqlc.arg('row_limit');

-- name: ListRoyaltyStatementLinesAsc :many
-- The lines of a statement in the order they were closed in, with the public
-- IDs of the catalog rows that still exist and the month an adjustment line
-- adjusts.
SELECT
    l.*,
    c.public_id AS creator_public_id,
    s.public_id AS series_public_id,
    e.public_id AS episode_public_id,
    r.public_id AS role_public_id,
    adjusted.period AS adjusted_period
FROM royalty_statement_lines l
LEFT JOIN creators c ON c.tenant_id = l.tenant_id AND c.id = l.creator_id
LEFT JOIN series s ON s.tenant_id = l.tenant_id AND s.id = l.series_id
LEFT JOIN episodes e ON e.tenant_id = l.tenant_id AND e.id = l.episode_id
LEFT JOIN creator_roles r ON r.tenant_id = l.tenant_id AND r.id = l.role_id
LEFT JOIN royalty_statements adjusted ON adjusted.tenant_id = l.tenant_id AND adjusted.id = l.adjusted_statement_id
WHERE l.tenant_id = sqlc.arg('tenant_id')
    AND l.statement_id = sqlc.arg('statement_id')
    AND l.line_number > sqlc.arg('after_line_number')::integer
ORDER BY l.line_number ASC
LIMIT sqlc.arg('row_limit');

-- name: ListRoyaltyStatementLinesDesc :many
-- ListRoyaltyStatementLinesAsc walked backwards, for a previous-page token.
SELECT
    l.*,
    c.public_id AS creator_public_id,
    s.public_id AS series_public_id,
    e.public_id AS episode_public_id,
    r.public_id AS role_public_id,
    adjusted.period AS adjusted_period
FROM royalty_statement_lines l
LEFT JOIN creators c ON c.tenant_id = l.tenant_id AND c.id = l.creator_id
LEFT JOIN series s ON s.tenant_id = l.tenant_id AND s.id = l.series_id
LEFT JOIN episodes e ON e.tenant_id = l.tenant_id AND e.id = l.episode_id
LEFT JOIN creator_roles r ON r.tenant_id = l.tenant_id AND r.id = l.role_id
LEFT JOIN royalty_statements adjusted ON adjusted.tenant_id = l.tenant_id AND adjusted.id = l.adjusted_statement_id
WHERE l.tenant_id = sqlc.arg('tenant_id')
    AND l.statement_id = sqlc.arg('statement_id')
    AND l.line_number < sqlc.arg('before_line_number')::integer
ORDER BY l.line_number DESC
LIMIT sqlc.arg('row_limit');

-- name: ListRoyaltyStatementLinesForExport :many
-- Every line of a statement as it was closed, for the CSV export. It reads the
-- stored columns only, and the period of a statement that is never deleted
-- while the tenant exists, so the export of a closed month never changes. The
-- handler reads one line more than an export may hold, to tell a statement
-- that fills the file from one that would overflow it.
SELECT
    l.*,
    adjusted.period AS adjusted_period
FROM royalty_statement_lines l
LEFT JOIN royalty_statements adjusted ON adjusted.tenant_id = l.tenant_id AND adjusted.id = l.adjusted_statement_id
WHERE l.tenant_id = sqlc.arg('tenant_id')
    AND l.statement_id = sqlc.arg('statement_id')
ORDER BY l.line_number ASC
LIMIT sqlc.arg('row_limit');

-- name: EraseTenantRoyaltyStatements :one
-- Deletes up to batch_size rows of a tenant marked for deletion from one of
-- the tables its royalty statements are kept in, through the one function
-- that may: no role the processes connect as rewrites or removes a statement.
SELECT erase_tenant_royalty_statements(sqlc.arg('tenant_id')::uuid, sqlc.arg('table_name')::text, sqlc.arg('batch_size')::integer)::bigint AS erased;
