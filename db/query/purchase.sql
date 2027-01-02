-- The purchases a tenant has recorded, as they are read back: the reader's
-- library, the console's list, and the receipt. Each way of buying records its
-- purchases in a file of its own, such as payment.sql for the episode and
-- store_purchase.sql for the app stores.

-- name: ListMyPurchasesDesc :many
-- The reader's library, newest purchase first: each purchase of an episode,
-- and each purchase of a volume, of a series bundle, or of a pack of coins as
-- one row of its own.
-- Publication is not re-checked, so a purchase outlives the episode or the
-- volume being taken down, but the calling surface is: an episode that surface
-- may not show, or a volume or a bundle of a series it may not show, is left
-- out of the library read there, as it is left out of the catalog.
SELECT p.id,
    p.kind,
    p.price_at_purchase,
    p.currency,
    p.expires_at,
    p.revoked_at,
    p.refunded_amount,
    p.refunded_at,
    p.purchased_at,
    p.tax_rate_bps,
    p.tax_amount,
    -- The coins a purchase paid with coins spent, 0 on every other purchase.
    COALESCE(ct.coins, 0)::integer AS coins_spent,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    -- Empty on a purchase of a volume or a bundle, which joins no
    -- translation: sqlc reads the columns of a function's row as never NULL.
    COALESCE(et.title, '')::text AS episode_title,
    COALESCE(et.locale, '')::text AS episode_title_locale,
    e.order_index AS episode_order_index,
    v.id AS volume_id,
    v.public_id AS volume_public_id,
    v.title AS volume_title,
    v.order_index AS volume_order_index,
    b.id AS series_bundle_id,
    b.discount_percent AS series_bundle_discount_percent,
    (
        SELECT count(*)
        FROM series_bundle_episodes sbe
        WHERE sbe.tenant_id = b.tenant_id
            AND sbe.series_bundle_id = b.id
    )::integer AS series_bundle_episode_count,
    p.coin_pack_id,
    cp.public_id AS coin_pack_public_id,
    cpp.coins AS coin_pack_coins,
    cpp.bonus_coins AS coin_pack_bonus_coins,
    -- Empty on a purchase of a pack, which is of no series.
    s.id AS series_id,
    s.public_id AS series_public_id,
    COALESCE(str.title, '')::text AS series_title,
    COALESCE(str.locale, '')::text AS series_title_locale,
    -- The price before a promotion code's discount, which is what was paid on
    -- a purchase no code discounted, and the tenant's code that discounted it,
    -- empty for one discounted by none or by a code of the provider's.
    purchase_royalty_basis(p.list_price, p.price_at_purchase)::integer AS list_price,
    COALESCE(pc.code, '')::text AS promotion_code,
    p.store,
    -- What staff asked the provider to refund and it has yet to report is
    -- read from these: a revocation of staff's with no refund in full
    -- recorded, or the refund in part waiting, on a payment no dispute has
    -- been reported on. A dispute keeps staff's revocation when the refund
    -- fails, so the revocation alone does not say a refund still waits.
    p.revocation_reason,
    p.staff_refund_requested_amount,
    (p.disputed_at IS NOT NULL OR p.dispute_lost_at IS NOT NULL)::boolean AS disputed
FROM purchases p
    LEFT JOIN coin_transactions ct ON ct.tenant_id = p.tenant_id
    AND ct.purchase_id = p.id
    LEFT JOIN promotion_codes pc ON pc.tenant_id = p.tenant_id
    AND pc.id = p.promotion_code_id
    LEFT JOIN episodes e ON e.tenant_id = p.tenant_id
    AND e.id = p.episode_id
    LEFT JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et ON TRUE
    LEFT JOIN volumes v ON v.tenant_id = p.tenant_id
    AND v.id = p.volume_id
    LEFT JOIN series_bundles b ON b.tenant_id = p.tenant_id
    AND b.id = p.series_bundle_id
    LEFT JOIN tenant_coin_packs cp ON cp.tenant_id = p.tenant_id
    AND cp.id = p.coin_pack_id
    LEFT JOIN coin_pack_purchases cpp ON cpp.tenant_id = p.tenant_id
    AND cpp.purchase_id = p.id
    LEFT JOIN series s ON s.tenant_id = p.tenant_id
    AND s.id = COALESCE(e.series_id, v.series_id, b.series_id)
    LEFT JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str ON TRUE
WHERE p.tenant_id = sqlc.arg('tenant_id')
    -- The cast keeps this a plain uuid: a deleted buyer's NULL is in nobody's library.
    AND p.user_id = sqlc.arg('user_id')::uuid
    -- Only the kinds the calling build can answer, so that a kind a later
    -- release adds is left out here rather than failing or emptying a page.
    AND p.kind = ANY(sqlc.arg('kinds')::text[])
    AND (
        -- A pack is of no series, and its coins are spent on whatever surface
        -- the reader reads on, so every surface lists it.
        p.coin_pack_id IS NOT NULL
        OR EXISTS (
            SELECT 1
            FROM episode_surfaces es
            WHERE es.episode_id = e.id
                AND es.surface = sqlc.arg('surface')::text
        )
        OR EXISTS (
            SELECT 1
            FROM series_surfaces ss
            WHERE ss.series_id = COALESCE(v.series_id, b.series_id)
                AND ss.surface = sqlc.arg('surface')::text
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) <= (
                sqlc.narg('cursor_purchased_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) < (
                sqlc.narg('cursor_purchased_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY p.purchased_at DESC,
    p.id DESC
LIMIT sqlc.arg('limit');

-- name: ListMyPurchasesAsc :many
SELECT p.id,
    p.kind,
    p.price_at_purchase,
    p.currency,
    p.expires_at,
    p.revoked_at,
    p.refunded_amount,
    p.refunded_at,
    p.purchased_at,
    p.tax_rate_bps,
    p.tax_amount,
    -- The coins a purchase paid with coins spent, 0 on every other purchase.
    COALESCE(ct.coins, 0)::integer AS coins_spent,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    -- Empty on a purchase of a volume or a bundle, which joins no
    -- translation: sqlc reads the columns of a function's row as never NULL.
    COALESCE(et.title, '')::text AS episode_title,
    COALESCE(et.locale, '')::text AS episode_title_locale,
    e.order_index AS episode_order_index,
    v.id AS volume_id,
    v.public_id AS volume_public_id,
    v.title AS volume_title,
    v.order_index AS volume_order_index,
    b.id AS series_bundle_id,
    b.discount_percent AS series_bundle_discount_percent,
    (
        SELECT count(*)
        FROM series_bundle_episodes sbe
        WHERE sbe.tenant_id = b.tenant_id
            AND sbe.series_bundle_id = b.id
    )::integer AS series_bundle_episode_count,
    p.coin_pack_id,
    cp.public_id AS coin_pack_public_id,
    cpp.coins AS coin_pack_coins,
    cpp.bonus_coins AS coin_pack_bonus_coins,
    -- Empty on a purchase of a pack, which is of no series.
    s.id AS series_id,
    s.public_id AS series_public_id,
    COALESCE(str.title, '')::text AS series_title,
    COALESCE(str.locale, '')::text AS series_title_locale,
    -- The price before a promotion code's discount, which is what was paid on
    -- a purchase no code discounted, and the tenant's code that discounted it,
    -- empty for one discounted by none or by a code of the provider's.
    purchase_royalty_basis(p.list_price, p.price_at_purchase)::integer AS list_price,
    COALESCE(pc.code, '')::text AS promotion_code,
    p.store,
    -- What staff asked the provider to refund and it has yet to report is
    -- read from these: a revocation of staff's with no refund in full
    -- recorded, or the refund in part waiting, on a payment no dispute has
    -- been reported on. A dispute keeps staff's revocation when the refund
    -- fails, so the revocation alone does not say a refund still waits.
    p.revocation_reason,
    p.staff_refund_requested_amount,
    (p.disputed_at IS NOT NULL OR p.dispute_lost_at IS NOT NULL)::boolean AS disputed
FROM purchases p
    LEFT JOIN coin_transactions ct ON ct.tenant_id = p.tenant_id
    AND ct.purchase_id = p.id
    LEFT JOIN promotion_codes pc ON pc.tenant_id = p.tenant_id
    AND pc.id = p.promotion_code_id
    LEFT JOIN episodes e ON e.tenant_id = p.tenant_id
    AND e.id = p.episode_id
    LEFT JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et ON TRUE
    LEFT JOIN volumes v ON v.tenant_id = p.tenant_id
    AND v.id = p.volume_id
    LEFT JOIN series_bundles b ON b.tenant_id = p.tenant_id
    AND b.id = p.series_bundle_id
    LEFT JOIN tenant_coin_packs cp ON cp.tenant_id = p.tenant_id
    AND cp.id = p.coin_pack_id
    LEFT JOIN coin_pack_purchases cpp ON cpp.tenant_id = p.tenant_id
    AND cpp.purchase_id = p.id
    LEFT JOIN series s ON s.tenant_id = p.tenant_id
    AND s.id = COALESCE(e.series_id, v.series_id, b.series_id)
    LEFT JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str ON TRUE
WHERE p.tenant_id = sqlc.arg('tenant_id')
    -- The cast keeps this a plain uuid: a deleted buyer's NULL is in nobody's library.
    AND p.user_id = sqlc.arg('user_id')::uuid
    AND p.kind = ANY(sqlc.arg('kinds')::text[])
    AND (
        -- A pack is of no series, and its coins are spent on whatever surface
        -- the reader reads on, so every surface lists it.
        p.coin_pack_id IS NOT NULL
        OR EXISTS (
            SELECT 1
            FROM episode_surfaces es
            WHERE es.episode_id = e.id
                AND es.surface = sqlc.arg('surface')::text
        )
        OR EXISTS (
            SELECT 1
            FROM series_surfaces ss
            WHERE ss.series_id = COALESCE(v.series_id, b.series_id)
                AND ss.surface = sqlc.arg('surface')::text
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) >= (
                sqlc.narg('cursor_purchased_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) > (
                sqlc.narg('cursor_purchased_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY p.purchased_at ASC,
    p.id ASC
LIMIT sqlc.arg('limit');

-- name: GetPurchaseReceiptForTenant :one
-- What the receipt of one purchase says, and the mail of a refund recorded on
-- it names as refunded, read by the outbox worker, which
-- connects past RLS and therefore names the tenant itself. The reader is
-- joined within the tenant, so an account that was deleted after paying, whose
-- purchase keeps no user, answers no address rather than no receipt.
SELECT
    p.id,
    p.price_at_purchase,
    p.currency,
    p.purchased_at,
    p.expires_at,
    p.is_test,
    -- The tax the price includes and its rate, NULL where the purchase was
    -- made without a rate, and the tenant's invoice details as they stand
    -- when the receipt is sent, NULL where it has entered none.
    p.tax_rate_bps,
    p.tax_amount,
    tc.invoice_legal_name,
    tc.invoice_registration_number,
    -- A tip names the episode whose Authors it went to, as a purchase of the
    -- episode does, and the receipt says which of the two it was.
    p.kind,
    -- What was bought: an episode, a volume, a series bundle, or a pack of
    -- coins. The title of each of the others is empty, and the episode count
    -- is that of the bundle, 0 on any other purchase.
    COALESCE(et.title, '')::text AS episode_title,
    COALESCE(v.title, '')::text AS volume_title,
    (
        SELECT count(*)
        FROM series_bundle_episodes sbe
        WHERE sbe.tenant_id = p.tenant_id
            AND sbe.series_bundle_id = p.series_bundle_id
    )::integer AS series_bundle_episode_count,
    -- The pack bought, as the reader was shown it, and when its coins expire,
    -- 0 and NULL on any other purchase. A pack is of no series, so its
    -- series title is empty.
    COALESCE(cpp.coins, 0)::integer AS coin_pack_coins,
    COALESCE(cpp.bonus_coins, 0)::integer AS coin_pack_bonus_coins,
    g.expires_at AS coins_expire_at,
    COALESCE(cn.name, '')::text AS coin_name,
    COALESCE(str.title, '')::text AS series_title,
    u.email AS reader_email
FROM purchases p
LEFT JOIN episodes e
    ON e.tenant_id = p.tenant_id
    AND e.id = p.episode_id
LEFT JOIN LATERAL episode_translation_for(e.id, '') et ON TRUE
LEFT JOIN volumes v
    ON v.tenant_id = p.tenant_id
    AND v.id = p.volume_id
LEFT JOIN series_bundles b
    ON b.tenant_id = p.tenant_id
    AND b.id = p.series_bundle_id
LEFT JOIN coin_pack_purchases cpp
    ON cpp.tenant_id = p.tenant_id
    AND cpp.purchase_id = p.id
LEFT JOIN coin_grants g
    ON g.tenant_id = p.tenant_id
    AND g.purchase_id = p.id
LEFT JOIN LATERAL tenant_coin_name_for(p.tenant_id, '') cn
    ON p.coin_pack_id IS NOT NULL
LEFT JOIN series s
    ON s.tenant_id = p.tenant_id
    AND s.id = COALESCE(e.series_id, v.series_id, b.series_id)
LEFT JOIN LATERAL series_translation_for(s.id, '') str ON TRUE
LEFT JOIN users u
    ON u.tenant_id = p.tenant_id
    AND u.id = p.user_id
LEFT JOIN tenant_config tc
    ON tc.tenant_id = p.tenant_id
WHERE p.tenant_id = sqlc.arg('tenant_id')::uuid
    AND p.id = sqlc.arg('id')::uuid;

-- name: ListPurchaseReceiptEpisodesForTenant :many
-- The episodes a purchase of the rest of a series covered, in the order the
-- series listed them at the sale, for the mails GetPurchaseReceiptForTenant is
-- read for. Publication is not checked: the mail names what the reader paid
-- for, an episode taken down since included. No row is a purchase of anything
-- else.
SELECT
    e.order_index,
    COALESCE(et.title, '')::text AS title
FROM purchases p
JOIN series_bundle_episodes sbe
    ON sbe.tenant_id = p.tenant_id
    AND sbe.series_bundle_id = p.series_bundle_id
JOIN episodes e
    ON e.tenant_id = sbe.tenant_id
    AND e.id = sbe.episode_id
LEFT JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et ON TRUE
WHERE p.tenant_id = sqlc.arg('tenant_id')::uuid
    AND p.id = sqlc.arg('id')::uuid
ORDER BY sbe."position";

-- The console's purchase list is (purchased_at, id) DESC. A forward page reads
-- ListPurchaseIDsForTenantDesc and a backward one ListPurchaseIDsForTenantAsc,
-- both over idx_purchases_tenant_purchased_at_id_sales_tax, or over
-- idx_purchases_tenant_user_purchased_at for one reader's purchases, and the
-- handler puts the ascending rows back into display order. id is a UUIDv7, so
-- the order stays unique when purchased_at ties. These read the keys alone,
-- and ListPurchasesForTenantByIDs reads what the page shows. Cursor rules:
-- proto/README.md.
-- name: ListPurchaseIDsForTenantDesc :many
SELECT p.id,
    p.purchased_at
FROM purchases p
WHERE p.tenant_id = sqlc.arg('tenant_id')
    -- Only the kinds the calling build can answer, so that a kind a later
    -- release adds is left out here rather than failing or emptying a page.
    AND p.kind = ANY(sqlc.arg('kinds')::text[])
    AND (
        sqlc.narg('series_id')::uuid IS NULL
        OR EXISTS (
            SELECT 1
            FROM episodes e
            WHERE e.tenant_id = p.tenant_id
                AND e.id = p.episode_id
                AND e.series_id = sqlc.narg('series_id')::uuid
        )
        OR EXISTS (
            SELECT 1
            FROM volumes v
            WHERE v.tenant_id = p.tenant_id
                AND v.id = p.volume_id
                AND v.series_id = sqlc.narg('series_id')::uuid
        )
        OR EXISTS (
            SELECT 1
            FROM series_bundles b
            WHERE b.tenant_id = p.tenant_id
                AND b.id = p.series_bundle_id
                AND b.series_id = sqlc.narg('series_id')::uuid
        )
    )
    AND (
        sqlc.narg('episode_id')::uuid IS NULL
        OR p.episode_id = sqlc.narg('episode_id')::uuid
    )
    AND (
        sqlc.narg('reader_id')::uuid IS NULL
        OR p.user_id = sqlc.narg('reader_id')::uuid
    )
    AND (
        sqlc.narg('reader_email')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM users u
            WHERE u.tenant_id = p.tenant_id
                AND u.id = p.user_id
                AND lower(u.email) = lower(sqlc.narg('reader_email')::text)
        )
    )
    AND (
        sqlc.narg('purchased_from')::timestamptz IS NULL
        OR p.purchased_at >= sqlc.narg('purchased_from')::timestamptz
    )
    AND (
        sqlc.narg('purchased_to')::timestamptz IS NULL
        OR p.purchased_at < sqlc.narg('purchased_to')::timestamptz
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) <= (sqlc.narg('cursor_purchased_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) < (sqlc.narg('cursor_purchased_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY p.purchased_at DESC,
    p.id DESC
LIMIT sqlc.arg('limit');

-- name: ListPurchaseIDsForTenantAsc :many
SELECT p.id,
    p.purchased_at
FROM purchases p
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.kind = ANY(sqlc.arg('kinds')::text[])
    AND (
        sqlc.narg('series_id')::uuid IS NULL
        OR EXISTS (
            SELECT 1
            FROM episodes e
            WHERE e.tenant_id = p.tenant_id
                AND e.id = p.episode_id
                AND e.series_id = sqlc.narg('series_id')::uuid
        )
        OR EXISTS (
            SELECT 1
            FROM volumes v
            WHERE v.tenant_id = p.tenant_id
                AND v.id = p.volume_id
                AND v.series_id = sqlc.narg('series_id')::uuid
        )
        OR EXISTS (
            SELECT 1
            FROM series_bundles b
            WHERE b.tenant_id = p.tenant_id
                AND b.id = p.series_bundle_id
                AND b.series_id = sqlc.narg('series_id')::uuid
        )
    )
    AND (
        sqlc.narg('episode_id')::uuid IS NULL
        OR p.episode_id = sqlc.narg('episode_id')::uuid
    )
    AND (
        sqlc.narg('reader_id')::uuid IS NULL
        OR p.user_id = sqlc.narg('reader_id')::uuid
    )
    AND (
        sqlc.narg('reader_email')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM users u
            WHERE u.tenant_id = p.tenant_id
                AND u.id = p.user_id
                AND lower(u.email) = lower(sqlc.narg('reader_email')::text)
        )
    )
    AND (
        sqlc.narg('purchased_from')::timestamptz IS NULL
        OR p.purchased_at >= sqlc.narg('purchased_from')::timestamptz
    )
    AND (
        sqlc.narg('purchased_to')::timestamptz IS NULL
        OR p.purchased_at < sqlc.narg('purchased_to')::timestamptz
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) >= (sqlc.narg('cursor_purchased_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (p.purchased_at, p.id) > (sqlc.narg('cursor_purchased_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY p.purchased_at ASC,
    p.id ASC
LIMIT sqlc.arg('limit');

-- name: ListPurchasesForTenantByIDs :many
-- What the console shows of each purchase named, in no particular order: the
-- episode bought, the volume, the series bundle, or the pack of coins, and the
-- series of any of the first three. The
-- buyer is joined within the tenant, so the purchase of a reader who has since
-- deleted their account, which keeps no user, answers no buyer rather than no
-- row.
SELECT p.id,
    p.episode_id,
    e.public_id AS episode_public_id,
    -- Empty on a purchase of a volume or a bundle, which joins no
    -- translation: sqlc reads the columns of a function's row as never NULL.
    COALESCE(et.title, '')::text AS episode_title,
    p.volume_id,
    v.public_id AS volume_public_id,
    v.title AS volume_title,
    p.series_bundle_id,
    b.discount_percent AS series_bundle_discount_percent,
    (
        SELECT count(*)
        FROM series_bundle_episodes sbe
        WHERE sbe.tenant_id = b.tenant_id
            AND sbe.series_bundle_id = b.id
    )::integer AS series_bundle_episode_count,
    p.coin_pack_id,
    cp.public_id AS coin_pack_public_id,
    cpp.coins AS coin_pack_coins,
    cpp.bonus_coins AS coin_pack_bonus_coins,
    -- The tenant's word for its coins in its default locale, empty on any
    -- other purchase.
    COALESCE(cn.name, '')::text AS coin_name,
    -- Empty on a purchase of a pack, which is of no series.
    s.public_id AS series_public_id,
    COALESCE(str.title, '')::text AS series_title,
    u.public_id AS reader_public_id,
    u.name AS reader_name,
    u.email AS reader_email,
    p.price_at_purchase,
    p.currency,
    p.purchased_at,
    p.expires_at,
    p.tax_rate_bps,
    p.tax_amount,
    p.provider,
    p.provider_payment_id,
    p.store,
    p.is_test,
    p.kind,
    p.refunded_amount,
    p.refunded_at,
    p.revoked_at,
    p.revocation_reason,
    p.staff_refund_attempt,
    p.staff_refund_requested_amount,
    -- The price before a promotion code's discount, and the tenant's code
    -- that took it, as ListMyPurchasesDesc answers them.
    purchase_royalty_basis(p.list_price, p.price_at_purchase)::integer AS list_price,
    COALESCE(pc.code, '')::text AS promotion_code
FROM purchases p
    LEFT JOIN episodes e ON e.tenant_id = p.tenant_id
    AND e.id = p.episode_id
    LEFT JOIN LATERAL episode_translation_for(e.id, '') et ON TRUE
    LEFT JOIN promotion_codes pc ON pc.tenant_id = p.tenant_id
    AND pc.id = p.promotion_code_id
    LEFT JOIN volumes v ON v.tenant_id = p.tenant_id
    AND v.id = p.volume_id
    LEFT JOIN series_bundles b ON b.tenant_id = p.tenant_id
    AND b.id = p.series_bundle_id
    LEFT JOIN tenant_coin_packs cp ON cp.tenant_id = p.tenant_id
    AND cp.id = p.coin_pack_id
    LEFT JOIN coin_pack_purchases cpp ON cpp.tenant_id = p.tenant_id
    AND cpp.purchase_id = p.id
    LEFT JOIN LATERAL tenant_coin_name_for(p.tenant_id, '') cn ON p.coin_pack_id IS NOT NULL
    LEFT JOIN series s ON s.tenant_id = p.tenant_id
    AND s.id = COALESCE(e.series_id, v.series_id, b.series_id)
    LEFT JOIN LATERAL series_translation_for(s.id, '') str ON TRUE
    LEFT JOIN users u ON u.tenant_id = p.tenant_id
    AND u.id = p.user_id
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.id = ANY(sqlc.arg('ids')::uuid[]);
