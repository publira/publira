-- name: GetTenantPaymentConfigByTenantID :one
SELECT *
FROM tenant_payment_config
WHERE tenant_id = $1
LIMIT 1;

-- name: UpsertTenantPaymentConfig :one
INSERT INTO tenant_payment_config (
        tenant_id,
        provider,
        enabled,
        credentials_encrypted,
        credential_hints,
        currency,
        updated_at
    )
VALUES ($1, $2, $3, $4, $5, $6, NOW()) ON CONFLICT (tenant_id) DO
UPDATE
SET provider = EXCLUDED.provider,
    enabled = EXCLUDED.enabled,
    credentials_encrypted = EXCLUDED.credentials_encrypted,
    credential_hints = EXCLUDED.credential_hints,
    currency = EXCLUDED.currency,
    updated_at = NOW()
RETURNING *;

-- name: SaveTenantCurrency :exec
-- Stores the currency the tenant sells in, and creates the tenant's settings
-- row with it when there is none yet, which names the provider being added
-- and leaves payments off until that provider is saved. Changing the currency
-- alone leaves the provider columns, which the previous release reads, as
-- they are.
INSERT INTO tenant_payment_config (
        tenant_id,
        provider,
        enabled,
        currency,
        updated_at
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('provider'),
        FALSE,
        sqlc.arg('currency'),
        NOW()
    ) ON CONFLICT (tenant_id) DO
UPDATE
SET currency = EXCLUDED.currency,
    updated_at = NOW();

-- name: LockTenantCurrency :exec
-- Serializes, for the rest of the caller's transaction, a change of the
-- currency a tenant sells in against every write of a price checked against
-- it, which takes LockTenantCurrencyShared. The check and the write then see
-- the same currency, so a change cannot commit between them and leave a price
-- typed in one currency stored as an amount of another.
SELECT pg_advisory_xact_lock(hashtextextended('tenant-currency:' || sqlc.arg('tenant_id')::uuid::text, 0));

-- name: LockTenantCurrencyShared :exec
-- Holds off, for the rest of the caller's transaction, a change of the
-- tenant's currency (LockTenantCurrency), while letting other price writes of
-- the same tenant go on.
SELECT pg_advisory_xact_lock_shared(hashtextextended('tenant-currency:' || sqlc.arg('tenant_id')::uuid::text, 0));

-- name: TenantHasPurchases :one
-- Whether the tenant has any purchase, from a provider's checkout or a store,
-- test ones included, which keeps the tenant currency from changing.
SELECT EXISTS (
        SELECT 1
        FROM purchases
        WHERE tenant_id = $1
    );

-- name: GetPurchasableEpisodeForTenant :one
SELECT e.id,
    e.public_id,
    et.title,
    s.public_id AS series_public_id,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    -- Where the episode may be bought, which the caller holds against the
    -- surface the checkout is started from.
    epa.purchase_availability,
    -- The campaign price the permanent copy sells for at this moment, NULL
    -- when no campaign is open on the episode. It is read in the statement
    -- that reads the listing, so the price charged is the one in force when
    -- the checkout starts.
    ocp.campaign_price,
    ocp.campaign_ends_at
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    LEFT JOIN open_episode_campaign_prices ocp ON ocp.episode_id = e.id
WHERE e.id = sqlc.arg('id')
    AND e.tenant_id = sqlc.arg('tenant_id')
    AND s.tenant_id = sqlc.arg('tenant_id')
    -- An episode the calling surface may not show is no row, as it is in the
    -- catalog: a surface cannot sell what it cannot show.
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: GetTippableEpisodeForTenant :one
-- The episode a reader asks to tip the Authors of: one published on the
-- calling surface, priced or free, since a tip is given for an episode read
-- rather than bought. Its title is in the reader's locale, as the checkout
-- page names it.
SELECT e.id,
    e.public_id,
    et.title,
    s.public_id AS series_public_id
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
WHERE e.id = sqlc.arg('id')
    AND e.tenant_id = sqlc.arg('tenant_id')
    AND s.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: GetActiveEpisodePurchaseKinds :one
-- Which of the episode's two sales the reader holds an active purchase of.
-- Only a purchase counts: an access ticket does not stop the reader buying. A
-- purchase of the volume holding the episode, or of a bundle holding it,
-- counts as its permanent copy.
SELECT EXISTS (
        SELECT 1
        FROM episode_grants g
        WHERE g.tenant_id = sqlc.arg('tenant_id')
            -- The cast keeps this a plain uuid: a deleted buyer's NULL is nobody's grant.
            AND g.user_id = sqlc.arg('user_id')::uuid
            AND g.episode_id = sqlc.arg('episode_id')
            AND g.purchase_kind = 'purchase'
    ) AS holds_purchase,
    EXISTS (
        SELECT 1
        FROM episode_grants g
        WHERE g.tenant_id = sqlc.arg('tenant_id')
            AND g.user_id = sqlc.arg('user_id')::uuid
            AND g.episode_id = sqlc.arg('episode_id')
            AND g.purchase_kind = 'rental'
    ) AS holds_rental;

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
        sqlc.narg('cursor_purchased_at')::timestamptz IS NULL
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
        sqlc.narg('cursor_purchased_at')::timestamptz IS NULL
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

-- name: CreatePurchaseFromProviderCheckout :one
-- Every checkout the provider reports paid is a purchase of its own, even for a
-- reader who already holds one for the episode: the payment was taken, so it is
-- a sale to report and to match a refund against. A redelivery of the same
-- checkout is no row. Only the tenant's own purchases are looked at for it,
-- since a checkout id names a checkout of one tenant: a row of another tenant
-- under row-level security is one this insert cannot see, and taking it for a
-- redelivery would accept the payment and record nothing.
INSERT INTO purchases (
    id,
    tenant_id,
    user_id,
    episode_id,
    price_at_purchase,
    expires_at,
    provider,
    provider_checkout_id,
    provider_payment_id,
    is_test,
    currency,
    kind,
    provider_promotion_code_id,
    list_price,
    promotion_code_id
)
VALUES (
    sqlc.arg('id')::uuid,
    sqlc.arg('tenant_id')::uuid,
    sqlc.arg('user_id')::uuid,
    sqlc.arg('episode_id')::uuid,
    sqlc.arg('price_at_purchase')::integer,
    sqlc.narg('expires_at')::timestamptz,
    sqlc.arg('provider')::text,
    sqlc.arg('provider_checkout_id')::text,
    sqlc.narg('provider_payment_id')::text,
    sqlc.arg('is_test')::boolean,
    sqlc.arg('currency')::text,
    sqlc.arg('kind')::text,
    sqlc.narg('provider_promotion_code_id')::text,
    sqlc.narg('list_price')::integer,
    sqlc.narg('promotion_code_id')::uuid
)
ON CONFLICT (tenant_id, provider, provider_checkout_id) DO NOTHING
RETURNING *;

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

-- name: RecordRefundOnPurchase :one
-- Records what the provider has refunded against one purchase, matched by the
-- payment the refund notification names. Nothing matches when the payment
-- belongs to another tenant, another provider, or no purchase here, and the
-- caller reads that empty result as a delivery it has no sale for.
--
-- The amount the provider reports is cumulative over every refund against the
-- payment, so GREATEST keeps an out-of-order delivery from walking it back,
-- LEAST keeps it within the price, which is all a refund can take back, and
-- an event that reports no amount at all, or one in a currency other than the
-- purchase's, which says nothing comparable to its price, is recorded as a
-- refund of the whole price. refunded_at follows from the amount rather than from the event:
-- it is set once the refunded total reaches what was paid, and a repeated
-- delivery of the same refund leaves the instant already stored. The same
-- moment revokes the purchase, unless something revoked it first, whose reason
-- it keeps.
--
-- A refund in part staff asked for keeps waiting whatever total is recorded:
-- the total counts every refund of the payment, one made in the provider's
-- dashboard among them, so only SettleStaffRefundInPart, once the provider
-- answers that the refund made under its key is on the payment, ends it.
--
-- previous_amount is the total recorded before this write, so the caller can
-- tell a refund that added to it from a delivery of one already recorded.
WITH refund AS (
    SELECT p.id,
        COALESCE(p.refunded_amount, 0)::integer AS previous_amount,
        LEAST(
            p.price_at_purchase,
            GREATEST(
                COALESCE(p.refunded_amount, 0),
                COALESCE(
                    CASE
                        WHEN sqlc.narg('currency')::text = p.currency THEN sqlc.narg('refunded_amount')::integer
                    END,
                    p.price_at_purchase
                )
            )
        ) AS amount
    FROM purchases p
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND p.provider = sqlc.arg('provider')::text
        AND p.provider_payment_id = sqlc.arg('provider_payment_id')::text
)
UPDATE purchases p
SET refunded_amount = refund.amount,
    refunded_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.refunded_at, NOW())
        ELSE p.refunded_at
    END,
    revoked_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revoked_at, NOW())
        ELSE p.revoked_at
    END,
    revocation_reason = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revocation_reason, 'refund')
        ELSE p.revocation_reason
    END
FROM refund
WHERE p.id = refund.id
RETURNING sqlc.embed(p), refund.previous_amount;

-- name: LiftStaffRevocation :one
-- Takes back the revocation RevokePurchaseForStaff made when the refund it was
-- made for did not happen, and moves the purchase on to staff's next attempt
-- when next_attempt is set: the provider refused or failed the refund, and
-- under the same idempotency key would only answer that again. A purchase a
-- refund has covered in full since, one whose payment has been disputed, or
-- one that something else revoked, is left alone.
UPDATE purchases
SET revoked_at = NULL,
    revocation_reason = NULL,
    staff_refund_attempt = staff_refund_attempt + CASE WHEN sqlc.arg('next_attempt')::boolean THEN 1 ELSE 0 END
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND revocation_reason = 'staff'
    AND refunded_at IS NULL
    AND disputed_at IS NULL
    AND dispute_lost_at IS NULL
RETURNING id;

-- name: RecordFailedRefundOnPurchase :one
-- Records that a refund of the purchase's payment failed after the provider
-- accepted it, taking the total that stays refunded from the provider as it
-- now stands, up to the price, which is the one place a recorded amount goes
-- down. Once that
-- total falls short of the price, the purchase is no longer refunded in full,
-- and a revocation that came from a refund, the provider's or the one staff
-- asked for, is lifted with it, so the reader keeps what they still pay for,
-- and lifting staff's moves the purchase on to staff's next attempt, which a
-- new request is sent under: the provider would answer the failed one again.
-- A refund in part staff asked for that is waiting for the provider stops
-- waiting for the same reason, and moves the purchase on to the next attempt,
-- when the failed refund is that one: refund_key is the key the failed refund
-- carries, and the waiting one carries the idempotency key of the purchase's
-- current attempt, as paymentprovider.StaffRefundKey spells it. Any other
-- failed refund, such as an earlier one whose notification arrives late or
-- again, leaves it waiting, since a new attempt would send its amount under a
-- new key while the provider may still make the one waiting.
-- A total of nothing is still recorded as an amount rather than as no refund:
-- royalty_uncarried_refunds reads a purchase with an amount, which is how a
-- refund a closed statement already carried is carried back. A dispute keeps
-- its revocation, and so does a purchase whose payment has been disputed,
-- whatever revoked it. Nothing matches a payment of another tenant,
-- another provider, no purchase here, or a total in a currency other than the
-- purchase's, which says nothing comparable to its price.
UPDATE purchases p
SET refunded_amount = LEAST(p.price_at_purchase, sqlc.arg('refunded_amount')::integer),
    refunded_at = CASE
        WHEN sqlc.arg('refunded_amount')::integer >= p.price_at_purchase THEN p.refunded_at
    END,
    revoked_at = CASE
        WHEN sqlc.arg('refunded_amount')::integer < p.price_at_purchase
            AND p.revocation_reason IN ('refund', 'staff')
            AND p.disputed_at IS NULL
            AND p.dispute_lost_at IS NULL THEN NULL
        ELSE p.revoked_at
    END,
    revocation_reason = CASE
        WHEN sqlc.arg('refunded_amount')::integer < p.price_at_purchase
            AND p.revocation_reason IN ('refund', 'staff')
            AND p.disputed_at IS NULL
            AND p.dispute_lost_at IS NULL THEN NULL
        ELSE p.revocation_reason
    END,
    staff_refund_attempt = p.staff_refund_attempt + CASE
        WHEN sqlc.arg('refunded_amount')::integer < p.price_at_purchase
            AND p.revocation_reason = 'staff'
            AND p.disputed_at IS NULL
            AND p.dispute_lost_at IS NULL THEN 1
        WHEN p.staff_refund_requested_amount IS NOT NULL
            AND sqlc.arg('refund_key')::text = format('publira-purchase-refund-%s-%s', p.id, p.staff_refund_attempt) THEN 1
        ELSE 0
    END,
    staff_refund_requested_amount = CASE
        WHEN sqlc.arg('refund_key')::text = format('publira-purchase-refund-%s-%s', p.id, p.staff_refund_attempt) THEN NULL
        ELSE p.staff_refund_requested_amount
    END
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.provider = sqlc.arg('provider')::text
    AND p.provider_payment_id = sqlc.arg('provider_payment_id')::text
    AND p.currency = sqlc.arg('currency')::text
RETURNING p.*;

-- name: HoldUnappliedRefund :exec
-- Keeps a refund whose purchase is not here yet, so the notification that
-- creates the purchase can still apply it. The provider's payment is the
-- identity, so a repeated delivery updates the row rather than adding one.
--
-- A NULL amount means the event reported none, which is applied as a refund of
-- the whole price; it therefore outranks any number on a later merge, as two
-- amounts in different currencies do, since neither can be added to the
-- other, and between two numbers in one currency the larger wins, because the
-- provider reports the total refunded so far.
INSERT INTO unapplied_refunds (
    tenant_id,
    provider,
    provider_payment_id,
    refunded_amount,
    currency
)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('provider')::text,
    sqlc.arg('provider_payment_id')::text,
    sqlc.narg('refunded_amount')::integer,
    sqlc.narg('currency')::text
)
ON CONFLICT (tenant_id, provider, provider_payment_id) DO
UPDATE
SET refunded_amount = CASE
        WHEN unapplied_refunds.refunded_amount IS NULL
            OR EXCLUDED.refunded_amount IS NULL
            OR unapplied_refunds.currency <> EXCLUDED.currency THEN NULL
        ELSE GREATEST(unapplied_refunds.refunded_amount, EXCLUDED.refunded_amount)
    END,
    currency = CASE
        WHEN unapplied_refunds.refunded_amount IS NULL
            OR EXCLUDED.refunded_amount IS NULL
            OR unapplied_refunds.currency <> EXCLUDED.currency THEN NULL
        ELSE EXCLUDED.currency
    END,
    received_at = NOW();

-- name: ApplyUnappliedRefundToPurchase :one
-- Writes a held refund onto the purchase that has since been created, by the
-- same rules RecordRefundOnPurchase uses. Nothing matches when no refund is
-- held for the payment, which is the ordinary case.
--
-- The held row is left for the caller to delete once this has committed. A
-- crash in between costs a repeat of an update that is idempotent, whereas
-- deleting here would lose the refund if the update never landed.
--
-- previous_amount is the total recorded before this write, as
-- RecordRefundOnPurchase answers it.
WITH held AS (
    SELECT r.tenant_id,
        r.provider,
        r.provider_payment_id,
        r.refunded_amount,
        r.currency
    FROM unapplied_refunds r
    WHERE r.tenant_id = sqlc.arg('tenant_id')
        AND r.provider = sqlc.arg('provider')::text
        AND r.provider_payment_id = sqlc.arg('provider_payment_id')::text
),
refund AS (
    SELECT p.id,
        COALESCE(p.refunded_amount, 0)::integer AS previous_amount,
        LEAST(
            p.price_at_purchase,
            GREATEST(
                COALESCE(p.refunded_amount, 0),
                COALESCE(
                    CASE
                        WHEN held.currency = p.currency THEN held.refunded_amount
                    END,
                    p.price_at_purchase
                )
            )
        ) AS amount
    FROM purchases p
        JOIN held ON held.tenant_id = p.tenant_id
            AND held.provider = p.provider
            AND held.provider_payment_id = p.provider_payment_id
)
UPDATE purchases p
SET refunded_amount = refund.amount,
    refunded_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.refunded_at, NOW())
        ELSE p.refunded_at
    END,
    revoked_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revoked_at, NOW())
        ELSE p.revoked_at
    END,
    revocation_reason = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revocation_reason, 'refund')
        ELSE p.revocation_reason
    END
FROM refund
WHERE p.id = refund.id
RETURNING sqlc.embed(p), refund.previous_amount;

-- name: ReplaceUnappliedRefund :exec
-- Sets a held refund to the total that stays refunded once one of the refunds
-- it counted has failed, the one place a held amount goes down. Nothing is
-- held for the payment in the ordinary case, and nothing changes then.
UPDATE unapplied_refunds
SET refunded_amount = sqlc.arg('refunded_amount')::integer,
    currency = sqlc.arg('currency')::text,
    received_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text;

-- name: ReleaseUnappliedRefund :exec
DELETE FROM unapplied_refunds
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text;

-- name: RecordDisputeOnPurchase :one
-- Revokes the purchase of the payment a dispute names. A disputed charge opens
-- nothing while the reader's bank holds the money, whatever the dispute later
-- decides. A purchase something else revoked first keeps that reason, and
-- disputed_at records the dispute whatever the reason, so that taking back a
-- refund does not open it. A repeated delivery leaves the instants and the
-- reason already stored. Nothing matches when the payment belongs to another
-- tenant, another provider, or no purchase here.
UPDATE purchases
SET disputed_at = COALESCE(disputed_at, NOW()),
    revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = COALESCE(revocation_reason, 'dispute')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text
RETURNING *;

-- name: RecordLostDisputeOnPurchase :one
-- Records that the dispute of the payment was lost: the reader's bank has
-- returned the money to them for good, so royalty statements no longer count
-- the purchase as a sale. The purchase is recorded disputed, and revoked as a
-- dispute unless something revoked it first, since the notification that
-- opened the dispute need not have arrived. A repeated delivery leaves the
-- instants and the reason already stored. Nothing matches when the payment
-- belongs to another tenant, another provider, or no purchase here.
UPDATE purchases
SET dispute_lost_at = COALESCE(dispute_lost_at, NOW()),
    disputed_at = COALESCE(disputed_at, NOW()),
    revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = COALESCE(revocation_reason, 'dispute')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text
RETURNING *;

-- name: HoldUnappliedDispute :exec
-- Keeps a dispute whose purchase is not here yet, so the notification that
-- creates the purchase can still revoke it, and record it lost when lost is
-- set. A dispute held as lost stays lost through a later delivery of the one
-- that opened it.
INSERT INTO unapplied_disputes (
    tenant_id,
    provider,
    provider_payment_id,
    lost_at
)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('provider')::text,
    sqlc.arg('provider_payment_id')::text,
    CASE WHEN sqlc.arg('lost')::boolean THEN NOW() END
)
ON CONFLICT (tenant_id, provider, provider_payment_id) DO
UPDATE
SET lost_at = COALESCE(unapplied_disputes.lost_at, EXCLUDED.lost_at),
    received_at = NOW();

-- name: ApplyUnappliedDisputeToPurchase :one
-- Revokes the purchase that has since been created for a held dispute, and
-- records the dispute lost if it was held as lost, by the same rules
-- RecordDisputeOnPurchase and RecordLostDisputeOnPurchase use. Nothing matches
-- when no dispute is held for the payment, which is the ordinary case. The
-- held row is deleted by the caller in the same transaction.
UPDATE purchases p
SET disputed_at = COALESCE(p.disputed_at, NOW()),
    revoked_at = COALESCE(p.revoked_at, NOW()),
    revocation_reason = COALESCE(p.revocation_reason, 'dispute'),
    dispute_lost_at = COALESCE(p.dispute_lost_at, d.lost_at)
FROM unapplied_disputes d
WHERE d.tenant_id = p.tenant_id
    AND d.provider = p.provider
    AND d.provider_payment_id = p.provider_payment_id
    AND p.tenant_id = sqlc.arg('tenant_id')
    AND p.provider = sqlc.arg('provider')::text
    AND p.provider_payment_id = sqlc.arg('provider_payment_id')::text
RETURNING p.*;

-- name: ReleaseUnappliedDispute :exec
DELETE FROM unapplied_disputes
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text;

-- name: RecordExpiredCheckout :exec
-- Records the checkout the provider reports expired as the reader's latest on
-- the episode. A repeated delivery names the same checkout and changes
-- nothing the idempotency key reads. A reader or an episode deleted since the
-- checkout started records nothing, since there is no next checkout to key.
INSERT INTO expired_checkouts (
    tenant_id,
    user_id,
    episode_id,
    provider,
    provider_checkout_id
)
SELECT u.tenant_id,
    u.id,
    e.id,
    sqlc.arg('provider')::text,
    sqlc.arg('provider_checkout_id')::text
FROM users u
    JOIN episodes e ON e.tenant_id = u.tenant_id
WHERE u.tenant_id = sqlc.arg('tenant_id')::uuid
    AND u.id = sqlc.arg('user_id')
    AND e.id = sqlc.arg('episode_id')
ON CONFLICT (tenant_id, user_id, episode_id) DO
UPDATE
SET provider = EXCLUDED.provider,
    provider_checkout_id = EXCLUDED.provider_checkout_id,
    expired_at = NOW();

-- name: GetLastPaidCheckoutID :one
-- The provider checkout of the reader's latest purchase of the episode, which
-- the next checkout's idempotency key names. No row is a reader who has paid
-- for none.
SELECT provider_checkout_id::text
FROM purchases
WHERE tenant_id = sqlc.arg('tenant_id')
    -- The cast keeps this a plain uuid: a deleted buyer's NULL is nobody's purchase.
    AND user_id = sqlc.arg('user_id')::uuid
    AND episode_id = sqlc.arg('episode_id')::uuid
    AND provider_checkout_id IS NOT NULL
ORDER BY purchased_at DESC,
    id DESC
LIMIT 1;

-- name: GetExpiredCheckoutID :one
-- The checkout the reader last let expire on the episode, which the next
-- checkout's idempotency key names. No row is a reader who has let none expire.
SELECT provider_checkout_id
FROM expired_checkouts
WHERE tenant_id = sqlc.arg('tenant_id')
    AND user_id = sqlc.arg('user_id')
    AND episode_id = sqlc.arg('episode_id');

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

-- name: RevokePurchaseForStaff :one
-- Revokes a purchase staff are about to refund, before the provider is asked,
-- so that whatever the provider reports about the refund lands on a purchase
-- already revoked. It answers no row when there is nothing for this call to
-- change: staff revoked it already, which a second request racing the first
-- finds once that one commits, the reader's dispute revoked it first, which
-- the dispute keeps, or a refund in part staff asked for is waiting for the
-- provider, whose idempotency key this refund would be sent under. A refund
-- recorded first gives way to staff while its instant stays. It answers the
-- attempt the refund is sent under, as it stands on the row rather than on an
-- earlier read of it, which a refund in part settled since has moved on.
UPDATE purchases
SET revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = 'staff'
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND revocation_reason IS DISTINCT FROM 'staff'
    AND revocation_reason IS DISTINCT FROM 'dispute'
    AND staff_refund_requested_amount IS NULL
RETURNING staff_refund_attempt;

-- name: RequestStaffRefundInPart :one
-- Marks a refund in part of amount as asked of the provider, before it is
-- asked, and answers the attempt the request belongs to, whose idempotency key
-- it is sent under. The purchase keeps opening its episode. It answers no row
-- when there is nothing for this call to mark: a refund in part is waiting
-- already, which a second request racing the first finds once that one
-- commits, something revoked the purchase, or the amount no longer leaves part
-- of the price unrefunded.
UPDATE purchases
SET staff_refund_requested_amount = sqlc.arg('amount')::integer
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND staff_refund_requested_amount IS NULL
    AND revocation_reason IS NULL
    AND refunded_at IS NULL
    AND COALESCE(refunded_amount, 0) + sqlc.arg('amount')::integer < price_at_purchase
RETURNING staff_refund_attempt;

-- name: ClearStaffRefundInPart :one
-- Takes back the mark RequestStaffRefundInPart made when the refund it was
-- made for did not happen, and moves the purchase on to staff's next attempt
-- when next_attempt is set: the provider refused or failed the refund, and
-- under the same idempotency key would only answer that again. A mark the
-- provider's notification has cleared since, or another request's, is left
-- alone: the mark is the attempt's as well as the amount's, since a refused
-- request's next attempt can ask for the same amount while a slower request of
-- the refused one is still to hear the refusal.
UPDATE purchases
SET staff_refund_requested_amount = NULL,
    staff_refund_attempt = staff_refund_attempt + CASE WHEN sqlc.arg('next_attempt')::boolean THEN 1 ELSE 0 END
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND staff_refund_attempt = sqlc.arg('attempt')::integer
    AND staff_refund_requested_amount = sqlc.arg('requested_amount')::integer
RETURNING id;

-- name: RecordStaffRefundAttempt :one
-- Adds attempt to the attempts whose refund the audit log holds, for the
-- request that writes that refund's entry in the same transaction. It answers
-- no row when the attempt is there already: another request that heard the
-- same refund wrote its entry, which a request racing that one finds once it
-- commits.
UPDATE purchases
SET staff_refund_recorded_attempts = array_append(staff_refund_recorded_attempts, sqlc.arg('attempt')::integer)
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND NOT sqlc.arg('attempt')::integer = ANY(staff_refund_recorded_attempts)
RETURNING id;

-- name: SettleStaffRefundInPart :one
-- Ends the wait of the refund in part staff asked for under attempt, once the
-- provider has answered that the refund that attempt's key made is on the
-- payment, and moves the purchase on to staff's next attempt, whose key the
-- provider has not answered yet. The refunded amount is the notification's to
-- record. It answers no row when the purchase has moved on from that attempt
-- already, as a repeated notification finds it.
UPDATE purchases
SET staff_refund_requested_amount = NULL,
    staff_refund_attempt = staff_refund_attempt + 1
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND staff_refund_attempt = sqlc.arg('attempt')::integer
    AND staff_refund_requested_amount IS NOT NULL
RETURNING id;
