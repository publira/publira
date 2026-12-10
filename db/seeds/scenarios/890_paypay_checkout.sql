-- Scenario: a tenant that sells an episode through PayPay
--
-- `storefront.paypay-checkout.spec.ts` takes the tenant's payments through
-- the E2E stack's PayPay stand-in from the console, which is what lets the
-- site sell at all, then has the reader pay for the episode on the stand-in's
-- payment page and read it once the notification the stand-in delivered has
-- recorded the purchase. The payment settings decide whether the storefront
-- sells anything, so no tenant another suite reads can absorb them.
--
-- Applying it is also how the suite starts over: the tenant is deleted and
-- written again, which takes its payment settings and every sale with it, so
-- the reader holds nothing again. Sales, the views the reader's reading
-- recorded, and the catalog restrict the deletes that would reach them from
-- the tenant, so they go first.
-- public_id values are hard-coded in e2e/src/scenarios/paypay-checkout.ts.
--   tenant   PpayTNNTAAA1 (paypay.localhost / admin.paypay.localhost)
--   admin    PpayADMNAAA1 (paypay-admin@example.com)
--   reader   PpayMMBRAAA1 (PayPay Payer)
--   series   PpaySERSAAA1, episode PpayEPSDAAA1 (500 yen, three pages)

DELETE FROM purchases
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

DELETE FROM content_events
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

DELETE FROM episode_image_variants
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

DELETE FROM episode_images
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

DELETE FROM episodes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

DELETE FROM series
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PpayTNNTAAA1');

DELETE FROM tenants
WHERE public_id = 'PpayTNNTAAA1';

INSERT INTO tenants (
    id,
    public_id,
    domain,
    admin_domain,
    name,
    status,
    default_locale,
    supported_locales
)
VALUES (
    '018f1220-0001-7000-8000-000000000001'::uuid,
    'PpayTNNTAAA1',
    'paypay.localhost:' || :'tenant_port',
    'admin.paypay.localhost:' || :'tenant_port',
    'PayPay Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
);

\set seed_tenant PpayTNNTAAA1
\ir ../creator_roles.sql

-- The admin and the reader. The password hash is the same as `adminpass`
-- for the admin and `memberpass` for the readers.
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
    u.id,
    t.id,
    u.public_id,
    u.email,
    u.password_hash,
    u.name,
    'active',
    NOW()
FROM tenants t
CROSS JOIN (
    VALUES
        (
            '018f1220-0002-7000-8000-000000000001'::uuid,
            'PpayADMNAAA1',
            'paypay-admin@example.com',
            '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
            'PayPay E2E Admin'
        ),
        (
            '018f1220-0002-7000-8000-000000000002'::uuid,
            'PpayMMBRAAA1',
            'paypay-payer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'PayPay Payer'
        )
) AS u(id, public_id, email, password_hash, name)
WHERE t.public_id = 'PpayTNNTAAA1';

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1220-0003-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'PpayADMNAAA1';

INSERT INTO series (id, tenant_id, public_id, is_published, published_at)
SELECT
    '018f1220-0004-7000-8000-000000000001'::uuid,
    t.id,
    'PpaySERSAAA1',
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM tenants t
WHERE t.public_id = 'PpayTNNTAAA1';

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    '018f1220-0007-7000-8000-000000000001'::uuid,
    s.id,
    s.tenant_id,
    t.default_locale,
    'PayPay Series 001',
    ''
FROM series s
JOIN tenants t ON t.id = s.tenant_id
WHERE s.public_id = 'PpaySERSAAA1';

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    '018f1220-0005-7000-8000-000000000001'::uuid,
    s.id,
    'PpayEPSDAAA1',
    1,
    s.tenant_id
FROM series s
WHERE s.public_id = 'PpaySERSAAA1';

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    '018f1220-0008-7000-8000-000000000001'::uuid,
    e.id,
    e.tenant_id,
    t.default_locale,
    'PayPay Episode 001-01'
FROM episodes e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.public_id = 'PpayEPSDAAA1';

INSERT INTO episode_listings (episode_id, price, status, published_at, tenant_id)
SELECT
    e.id,
    500,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id = 'PpayEPSDAAA1';

-- Three pages, so the viewer has something to draw for a reader the checkout
-- opened the episode to. The objects are uploaded by
-- `e2e/scripts/upload-episode-pages.sh`, which reads these object keys back
-- out of the database, so the two cannot drift apart.
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
SELECT
    ('018f1220-0009-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    e.id,
    page_number
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.public_id = 'PpayEPSDAAA1';

INSERT INTO episode_image_variants (
    id,
    tenant_id,
    episode_image_id,
    label,
    storage_provider,
    object_key,
    content_type,
    file_size_bytes,
    width,
    height
)
SELECT
    ('018f1220-000a-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    ('018f1220-0009-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    'original',
    's3',
    'tenants/PpayTNNTAAA1/episodes/PpayEPSDAAA1/page-'
        || lpad(page_number::text, 2, '0')
        || '-original.jpg',
    'image/jpeg',
    120000,
    -- db/seeds/objects/episode-page/page-NN.jpg
    1050,
    1500
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.public_id = 'PpayEPSDAAA1';
