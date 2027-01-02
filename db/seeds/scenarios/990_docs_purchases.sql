-- Scenario: the purchase the documentation's screenshots show
--
-- The page docs/<locale>/4-console/4-selling-episodes.md shows a purchase of
-- the rest of a series beside the list, with the episodes it covered. One
-- reader who bought both episodes of the series in one checkout, at 10% off,
-- is added to the promotion codes tenant, PrmoTNNTAAA1, which
-- 790_promotion_codes.sql creates and this file needs first.
--
-- Applied by e2e/tests/admin.docs-screenshots.setup.ts. It deletes and writes
-- only its own rows.
-- The values are hard-coded in e2e/src/scenarios/docs-purchases.ts.
--   reader   DpurMMBRAAA1 (Series Buyer)

BEGIN;

DELETE FROM purchases
WHERE id = '018f1990-0003-7000-8000-000000000001'::uuid;

DELETE FROM series_bundles
WHERE id = '018f1990-0002-7000-8000-000000000001'::uuid;

DELETE FROM users
WHERE id = '018f1990-0001-7000-8000-000000000001'::uuid;

-- The password hash is the same as `memberpass`.
INSERT INTO users (
    id,
    tenant_id,
    public_id,
    email,
    password_hash,
    name,
    status,
    email_verified_at
)
SELECT
    '018f1990-0001-7000-8000-000000000001'::uuid,
    t.id,
    'DpurMMBRAAA1',
    'series-buyer@example.com',
    '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
    'Series Buyer',
    'active',
    '2026-03-01T12:00:00Z'::timestamptz
FROM tenants t
WHERE t.public_id = 'PrmoTNNTAAA1';

INSERT INTO series_bundles (
    id,
    tenant_id,
    series_id,
    user_id,
    idempotency_key,
    discount_percent,
    price,
    created_at
)
SELECT
    '018f1990-0002-7000-8000-000000000001'::uuid,
    s.tenant_id,
    s.id,
    u.id,
    'docs-purchases-bundle-1',
    10,
    900,
    '2026-03-04T12:00:00Z'::timestamptz
FROM series s
JOIN users u ON u.tenant_id = s.tenant_id AND u.public_id = 'DpurMMBRAAA1'
WHERE s.public_id = 'PrmoSERSAAA1';

INSERT INTO series_bundle_episodes (
    tenant_id,
    series_bundle_id,
    episode_id,
    "position",
    list_price,
    price
)
SELECT
    b.tenant_id,
    b.id,
    e.id,
    e.order_index - 1,
    500,
    450
FROM series_bundles b
JOIN episodes e ON e.tenant_id = b.tenant_id AND e.series_id = b.series_id
WHERE b.id = '018f1990-0002-7000-8000-000000000001'::uuid;

INSERT INTO purchases (
    id,
    tenant_id,
    user_id,
    series_bundle_id,
    price_at_purchase,
    currency,
    purchased_at,
    provider,
    provider_checkout_id,
    provider_payment_id
)
SELECT
    '018f1990-0003-7000-8000-000000000001'::uuid,
    b.tenant_id,
    b.user_id,
    b.id,
    b.price,
    'JPY',
    b.created_at,
    'stripe',
    'cs_docs_purchases_1',
    'pi_docs_purchases_1'
FROM series_bundles b
WHERE b.id = '018f1990-0002-7000-8000-000000000001'::uuid;

COMMIT;
