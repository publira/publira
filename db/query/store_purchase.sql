-- name: OpenStorePurchaseIntent :one
-- Opens the reader's intent to buy an episode as a store product, or answers
-- the one already open for the same episode and product, so asking again adds
-- no row. The update is what makes the existing row come back, with the terms
-- it was opened on while its lifetime lasts. One opened at or before
-- lapsed_before has outlived it and takes the terms in force now, and its
-- lifetime starts again: a transaction made after the lifetime does not
-- consume an intent, so one the reader asks for again has to be good again.
INSERT INTO store_purchase_intents (
    id,
    tenant_id,
    user_id,
    episode_id,
    price,
    product_id,
    reading_period_hours,
    currency,
    list_price,
    promotion_code_id
)
VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('user_id'),
    sqlc.arg('episode_id')::uuid,
    sqlc.arg('price'),
    sqlc.arg('product_id'),
    sqlc.narg('reading_period_hours'),
    sqlc.arg('currency'),
    sqlc.narg('list_price')::integer,
    sqlc.narg('promotion_code_id')::uuid
)
ON CONFLICT (tenant_id, user_id, episode_id, product_id) WHERE consumed_at IS NULL DO
UPDATE
SET product_id = EXCLUDED.product_id,
    -- The product names the price, so an intent answered again is sold at the
    -- price it was opened at; the code that brought the price there is the one
    -- the reader asked with last, which the purchase records.
    list_price = EXCLUDED.list_price,
    promotion_code_id = EXCLUDED.promotion_code_id,
    price = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.price ELSE store_purchase_intents.price END,
    currency = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.currency ELSE store_purchase_intents.currency END,
    reading_period_hours = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.reading_period_hours ELSE store_purchase_intents.reading_period_hours END,
    opened_at = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN NOW() ELSE store_purchase_intents.opened_at END
RETURNING *;

-- name: OpenStoreTipIntent :one
-- Opens the reader's intent to tip the Authors of an episode as a store
-- product, or answers the one already open for the same episode and amount,
-- as OpenStorePurchaseIntent does for a purchase, lifetime included. The
-- product names the amount, so a tip and a purchase of the episode never
-- share an intent.
INSERT INTO store_purchase_intents (
    id,
    tenant_id,
    user_id,
    episode_id,
    price,
    product_id,
    currency,
    kind
)
VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('user_id'),
    sqlc.arg('episode_id')::uuid,
    sqlc.arg('price'),
    sqlc.arg('product_id'),
    sqlc.arg('currency'),
    'tip'
)
ON CONFLICT (tenant_id, user_id, episode_id, product_id) WHERE consumed_at IS NULL DO
UPDATE
SET product_id = EXCLUDED.product_id,
    price = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.price ELSE store_purchase_intents.price END,
    currency = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.currency ELSE store_purchase_intents.currency END,
    opened_at = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN NOW() ELSE store_purchase_intents.opened_at END
RETURNING *;

-- name: OpenStoreCoinPackPurchaseIntent :one
-- Opens the reader's intent to buy a pack as a store product, or answers the
-- one already open for the same pack and product, as
-- OpenStorePurchaseIntent does for an episode, with the terms it was opened
-- on while its lifetime lasts and the pack's terms in force now once it has
-- outlived it.
INSERT INTO store_purchase_intents (
    id,
    tenant_id,
    user_id,
    coin_pack_id,
    price,
    product_id,
    currency,
    coins,
    bonus_coins,
    coin_expiry_days
)
VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('user_id'),
    sqlc.arg('coin_pack_id')::uuid,
    sqlc.arg('price'),
    sqlc.arg('product_id'),
    sqlc.arg('currency'),
    sqlc.arg('coins')::integer,
    sqlc.arg('bonus_coins')::integer,
    sqlc.arg('coin_expiry_days')::integer
)
ON CONFLICT (tenant_id, user_id, coin_pack_id, product_id) WHERE consumed_at IS NULL AND coin_pack_id IS NOT NULL DO
UPDATE
SET product_id = EXCLUDED.product_id,
    price = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.price ELSE store_purchase_intents.price END,
    currency = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.currency ELSE store_purchase_intents.currency END,
    coins = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.coins ELSE store_purchase_intents.coins END,
    bonus_coins = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.bonus_coins ELSE store_purchase_intents.bonus_coins END,
    coin_expiry_days = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN EXCLUDED.coin_expiry_days ELSE store_purchase_intents.coin_expiry_days END,
    opened_at = CASE WHEN store_purchase_intents.opened_at <= sqlc.arg('lapsed_before')::timestamptz THEN NOW() ELSE store_purchase_intents.opened_at END
RETURNING *;

-- name: LockStorePurchaseIntent :one
-- Takes the intent a verified transaction names, holding it until the purchase
-- it becomes is written, so two confirmations of different transactions
-- cannot both consume it.
SELECT *
FROM store_purchase_intents
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
FOR UPDATE;

-- name: ConsumeStorePurchaseIntent :exec
UPDATE store_purchase_intents
SET consumed_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND consumed_at IS NULL;

-- name: GetStorePurchaseByTransaction :one
SELECT *
FROM purchases
WHERE tenant_id = sqlc.arg('tenant_id')
    AND store = sqlc.arg('store')::text
    AND store_transaction_id = sqlc.arg('store_transaction_id')::text;

-- name: CreateStorePurchase :one
-- Records a verified store transaction. A transaction is sold once, so a
-- second insert of the same one is no row and the caller reads the first.
INSERT INTO purchases (
    id,
    tenant_id,
    user_id,
    episode_id,
    price_at_purchase,
    expires_at,
    store,
    store_transaction_id,
    is_test,
    currency,
    kind,
    list_price,
    promotion_code_id
)
VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('user_id')::uuid,
    -- A store sells episodes alone, so the cast keeps this a plain uuid.
    sqlc.arg('episode_id')::uuid,
    sqlc.arg('price_at_purchase'),
    sqlc.narg('expires_at'),
    sqlc.arg('store')::text,
    sqlc.arg('store_transaction_id')::text,
    sqlc.arg('is_test'),
    sqlc.arg('currency'),
    -- The intent's: the permanent copy, or a tip to the episode's Authors.
    sqlc.arg('kind')::text,
    sqlc.narg('list_price')::integer,
    sqlc.narg('promotion_code_id')::uuid
)
ON CONFLICT (tenant_id, store, store_transaction_id) DO NOTHING
RETURNING *;

-- name: GetMyPurchase :one
-- One purchase of the reader's, an episode's or a pack's, shaped as the
-- library lists it.
SELECT p.id,
    p.kind,
    p.price_at_purchase,
    p.currency,
    p.expires_at,
    p.revoked_at,
    p.purchased_at,
    -- The coins a purchase paid with coins spent, 0 on every other purchase.
    COALESCE(ct.coins, 0)::integer AS coins_spent,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    -- Empty on a purchase of a pack, which is of no episode: sqlc reads the
    -- columns of a function's row as never NULL.
    COALESCE(et.title, '')::text AS episode_title,
    COALESCE(et.locale, '')::text AS episode_title_locale,
    e.order_index AS episode_order_index,
    p.coin_pack_id,
    cp.public_id AS coin_pack_public_id,
    cpp.coins AS coin_pack_coins,
    cpp.bonus_coins AS coin_pack_bonus_coins,
    s.id AS series_id,
    s.public_id AS series_public_id,
    COALESCE(str.title, '')::text AS series_title,
    COALESCE(str.locale, '')::text AS series_title_locale,
    purchase_royalty_basis(p.list_price, p.price_at_purchase)::integer AS list_price,
    COALESCE(pc.code, '')::text AS promotion_code
FROM purchases p
    LEFT JOIN coin_transactions ct ON ct.tenant_id = p.tenant_id AND ct.purchase_id = p.id
    LEFT JOIN promotion_codes pc ON pc.tenant_id = p.tenant_id AND pc.id = p.promotion_code_id
    LEFT JOIN episodes e ON e.tenant_id = p.tenant_id AND e.id = p.episode_id
    LEFT JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et ON TRUE
    LEFT JOIN tenant_coin_packs cp ON cp.tenant_id = p.tenant_id AND cp.id = p.coin_pack_id
    LEFT JOIN coin_pack_purchases cpp ON cpp.tenant_id = p.tenant_id AND cpp.purchase_id = p.id
    LEFT JOIN series s ON s.tenant_id = e.tenant_id AND s.id = e.series_id
    LEFT JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str ON TRUE
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.user_id = sqlc.arg('user_id')::uuid
    AND p.id = sqlc.arg('id')
    AND (
        p.episode_id IS NOT NULL
        OR p.coin_pack_id IS NOT NULL
    );

-- name: RecordStoreRefundOnPurchase :one
-- Records a store's refund on the purchase of the transaction it names. A
-- store refunds a consumable in full, so the purchase is refunded its whole
-- price and revoked, unless something revoked it first; a
-- repeated notification or poll leaves the instants already stored.
-- Nothing matches when the transaction has no purchase here yet.
UPDATE purchases
SET refunded_amount = price_at_purchase,
    refunded_at = COALESCE(refunded_at, NOW()),
    revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = COALESCE(revocation_reason, 'refund')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND store = sqlc.arg('store')::text
    AND store_transaction_id = sqlc.arg('store_transaction_id')::text
RETURNING *;

-- name: HoldUnappliedStoreRefund :exec
INSERT INTO unapplied_store_refunds (
    tenant_id,
    store,
    store_transaction_id
)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('store')::text,
    sqlc.arg('store_transaction_id')::text
)
ON CONFLICT (tenant_id, store, store_transaction_id) DO
UPDATE
SET received_at = NOW();

-- name: ApplyUnappliedStoreRefundToPurchase :one
-- Writes a held refund onto the purchase that has since been recorded. Nothing
-- matches when no refund is held for the transaction, which is the ordinary
-- case. The held row is deleted by the caller in the same transaction.
UPDATE purchases p
SET refunded_amount = p.price_at_purchase,
    refunded_at = COALESCE(p.refunded_at, NOW()),
    revoked_at = COALESCE(p.revoked_at, NOW()),
    revocation_reason = COALESCE(p.revocation_reason, 'refund')
FROM unapplied_store_refunds r
WHERE r.tenant_id = p.tenant_id
    AND r.store = p.store
    AND r.store_transaction_id = p.store_transaction_id
    AND p.tenant_id = sqlc.arg('tenant_id')
    AND p.id = sqlc.arg('purchase_id')
RETURNING p.*;

-- name: ReleaseUnappliedStoreRefund :exec
DELETE FROM unapplied_store_refunds
WHERE tenant_id = sqlc.arg('tenant_id')
    AND store = sqlc.arg('store')::text
    AND store_transaction_id = sqlc.arg('store_transaction_id')::text;

-- name: LockStoreTransaction :exec
-- Serializes, for the rest of the caller's transaction, everything that writes
-- about one store transaction: its confirmation and its refund. Without it a
-- refund could find no purchase and be held just after the confirmation that
-- records the purchase looked for a held refund, and the purchase would keep
-- opening the episode.
SELECT pg_advisory_xact_lock(
    hashtextextended(
        'store-transaction:' || sqlc.arg('tenant_id')::uuid::text || ':' ||
            sqlc.arg('store')::text || ':' || sqlc.arg('store_transaction_id')::text,
        0
    )
);
