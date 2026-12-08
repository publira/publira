-- VIEW: purchase_episode_parts
-- Each episode a purchase paid for, with the part of its price_at_purchase
-- that episode accounts for (price) and the part of its royalty basis
-- (royalty_price), the two apart only on a purchase a promotion code
-- discounted: all of each for a purchase of the episode itself, the parts
-- written down for a purchase of a volume, and for a purchase of a series
-- bundle the part series_bundle_episodes recorded for it. A royalty statement
-- credits a sale through royalty_price, so the sale of a volume or of the rest
-- of a series pays the creators of each episode in it as a sale of that
-- episode would, and the reports of revenue read price, what was paid.
--
-- A bundle's parts add up to its price, and a promotion code can make what the
-- reader paid less than that, so the bundle's parts are spread over
-- price_at_purchase in their own proportions: each is what the running total
-- of the parts up to and including it comes to of the payment less what the
-- total before it came to, each rounded down, so that they add up to the
-- payment exactly, as a volume's do. A payment of the bundle's price leaves
-- every part as it was recorded. The running total is read for each row on its
-- own, so a statement reading one purchase's parts reads that purchase's
-- episodes only.
--
-- No code of the tenant's applies to a bundle, but a reader may enter one on
-- the payment provider's checkout page of a bundle that takes no bundle
-- discount, and the purchase then records the bundle's price as its
-- list_price. Its royalty basis is spread over the parts as the payment is, so
-- a provider's code lowers the Authors' royalty on a bundle no more than it
-- does on an episode or a volume, and a bundle no code discounted has the same
-- two parts.
--
-- An episode of a volume or a bundle that accounts for none of either, a free
-- one or one a deep discount left nothing to, is no part of the sale: a line
-- crediting a sale with nothing would have nothing for a refund to take back,
-- and would go on counting the sale after it was refunded. An episode of a
-- volume or a bundle a code took the whole price off still accounts for its
-- part of the royalty basis.
--
-- purchased_at is the purchase's own, carried so that a report over a period
-- of sales narrows every branch to that period by itself. A join on
-- purchase_id alone is not pushed into the branches of a union, so a reader
-- that joins the purchases of a period to this would otherwise read the parts
-- of every purchase the tenant ever made.
--
-- The volume's rows come first because purchases.episode_id may be NULL, and
-- sqlc reads whether a column of a UNION may be NULL from its first branch.
CREATE OR REPLACE VIEW purchase_episode_parts WITH (security_invoker = true) AS
SELECT vpe.tenant_id,
    vpe.purchase_id,
    vpe.episode_id,
    vpe.price,
    vp.purchased_at,
    COALESCE(vpe.royalty_price, vpe.price) AS royalty_price
FROM volume_purchase_episodes vpe
JOIN purchases vp ON vp.tenant_id = vpe.tenant_id
    AND vp.id = vpe.purchase_id
WHERE vpe.price > 0
    OR vpe.royalty_price > 0
UNION ALL
SELECT p.tenant_id,
    p.id AS purchase_id,
    p.episode_id,
    p.price_at_purchase AS price,
    p.purchased_at,
    purchase_royalty_basis(p.list_price, p.price_at_purchase) AS royalty_price
FROM purchases p
WHERE p.episode_id IS NOT NULL
UNION ALL
SELECT p.tenant_id,
    p.id AS purchase_id,
    sbe.episode_id,
    part.price,
    p.purchased_at,
    part.royalty_price
FROM purchases p
JOIN series_bundle_episodes sbe ON sbe.tenant_id = p.tenant_id
    AND sbe.series_bundle_id = p.series_bundle_id
CROSS JOIN LATERAL (
    SELECT
        (sum(o.price) FILTER (WHERE (o."position", o.episode_id) <= (sbe."position", sbe.episode_id)))::bigint AS up_to,
        sum(o.price)::bigint AS total
    FROM series_bundle_episodes o
    WHERE o.tenant_id = sbe.tenant_id
        AND o.series_bundle_id = sbe.series_bundle_id
) running
CROSS JOIN LATERAL (
    SELECT
        p.price_at_purchase::bigint AS paid,
        purchase_royalty_basis(p.list_price, p.price_at_purchase)::bigint AS basis
) amount
CROSS JOIN LATERAL (
    SELECT
        (amount.paid * running.up_to / running.total
            - amount.paid * (running.up_to - sbe.price) / running.total)::integer AS price,
        (amount.basis * running.up_to / running.total
            - amount.basis * (running.up_to - sbe.price) / running.total)::integer AS royalty_price
) part
WHERE p.series_bundle_id IS NOT NULL
    AND running.total > 0
    AND (part.price > 0
        OR part.royalty_price > 0);
