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
