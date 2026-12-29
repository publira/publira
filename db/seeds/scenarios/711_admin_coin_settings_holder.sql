-- Scenario: a reader of the coin settings tenant holding coins
--
-- `admin.coin-settings.spec.ts` applies it once the administrator has turned
-- the tenant's coins on, so that turning them off is refused for the reader
-- who holds them. Coins granted before then would fix what one is worth
-- before the administrator has stated it. The pack bought is the 50-coin one
-- the administrator added, and its coins expire after the days the
-- administrator saved; a tenant without either is left as it is. Applying
-- `710_admin_coin_settings.sql` takes the purchase and its coins away again.
--   reader   CsetMMBRAAA1 (Coin Keeper), who bought the 50-coin pack

INSERT INTO purchases (
    id,
    tenant_id,
    user_id,
    coin_pack_id,
    price_at_purchase,
    currency,
    purchased_at,
    provider,
    provider_checkout_id,
    provider_payment_id
)
SELECT
    '018f1720-000e-7000-8000-000000000001'::uuid,
    u.tenant_id,
    u.id,
    cp.id,
    cp.price,
    'JPY',
    NOW(),
    'stripe',
    'cs_coin_settings_e2e_1',
    'pi_coin_settings_e2e_1'
FROM users u
JOIN tenant_coin_packs cp ON cp.tenant_id = u.tenant_id
JOIN tenant_coin_config tcc ON tcc.tenant_id = u.tenant_id
WHERE u.public_id = 'CsetMMBRAAA1'
  AND cp.coins = 50
ON CONFLICT (id) DO NOTHING;

UPDATE tenant_coin_packs cp
SET first_sold_at = p.purchased_at
FROM purchases p
WHERE p.id = '018f1720-000e-7000-8000-000000000001'::uuid
  AND cp.tenant_id = p.tenant_id
  AND cp.id = p.coin_pack_id
  AND cp.first_sold_at IS NULL;

INSERT INTO coin_pack_purchases (tenant_id, purchase_id, coins, bonus_coins)
SELECT
    p.tenant_id,
    p.id,
    cp.coins,
    cp.bonus_coins
FROM purchases p
JOIN tenant_coin_packs cp ON cp.tenant_id = p.tenant_id AND cp.id = p.coin_pack_id
WHERE p.id = '018f1720-000e-7000-8000-000000000001'::uuid
ON CONFLICT (tenant_id, purchase_id) DO NOTHING;

INSERT INTO coin_grants (
    id,
    tenant_id,
    user_id,
    source,
    purchase_id,
    coins,
    remaining_coins,
    expires_at,
    granted_at
)
SELECT
    '018f1720-000c-7000-8000-000000000001'::uuid,
    p.tenant_id,
    p.user_id,
    'pack_purchase',
    p.id,
    cpp.coins + cpp.bonus_coins,
    cpp.coins + cpp.bonus_coins,
    p.purchased_at + make_interval(days => tcc.expiry_days),
    p.purchased_at
FROM purchases p
JOIN coin_pack_purchases cpp ON cpp.tenant_id = p.tenant_id AND cpp.purchase_id = p.id
JOIN tenant_coin_config tcc ON tcc.tenant_id = p.tenant_id
WHERE p.id = '018f1720-000e-7000-8000-000000000001'::uuid
ON CONFLICT (id) DO NOTHING;

INSERT INTO coin_transactions (id, tenant_id, user_id, kind, coins, grant_id, created_at)
SELECT
    '018f1720-000d-7000-8000-000000000001'::uuid,
    g.tenant_id,
    g.user_id,
    'grant',
    g.coins,
    g.id,
    g.granted_at
FROM coin_grants g
WHERE g.id = '018f1720-000c-7000-8000-000000000001'::uuid
ON CONFLICT (id) DO NOTHING;
