-- Scenario: a tenant whose app sells an episode through the stores
--
-- `storefront.store-purchases.spec.ts` stores the tenant's App Store and
-- Google Play keys, issued by the E2E stack's stand-in for the stores, from
-- the console and has the app sell through the stores, then has one reader
-- buy the episode through the App Store and another through Google Play as
-- the app does, against the public API, and has each store report a refund of
-- that purchase to the storefront. The route the app sells through is one
-- setting for the whole tenant, so no tenant another suite reads can absorb
-- it.
--
-- Applying it is also how the suite starts over: the tenant is deleted and
-- written again, which takes its store settings and every sale with it, so
-- the readers hold nothing again. Sales, the views recorded on the catalog,
-- and the catalog restrict the deletes that would reach them from the tenant,
-- so they go first.
-- public_id values are hard-coded in e2e/src/scenarios/store-purchases.ts.
--   tenant   StorTNNTAAA1 (stores.localhost / admin.stores.localhost), whose
--            apps are com.example.stores on both stores
--   admin    StorADMNAAA1 (stores-admin@example.com)
--   readers  StorMMBRAAA1 (App Store Buyer), StorMMBRAAA2 (Google Play Buyer)
--   series   StorSERSAAA1, episode StorEPSDAAA1 (500 yen, sold as episode_500)

DELETE FROM purchases
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'StorTNNTAAA1');

DELETE FROM content_events
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'StorTNNTAAA1');

DELETE FROM episodes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'StorTNNTAAA1');

DELETE FROM series
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'StorTNNTAAA1');

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'StorTNNTAAA1');

DELETE FROM tenants
WHERE public_id = 'StorTNNTAAA1';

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
    '018f1230-0001-7000-8000-000000000001'::uuid,
    'StorTNNTAAA1',
    'stores.localhost:' || :'tenant_port',
    'admin.stores.localhost:' || :'tenant_port',
    'Stores Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
);

-- The apps the tenant names under App links, which a store's purchase has to
-- be one of: the App Store's transaction names the bundle, and Google Play's
-- purchase is read from the package.
INSERT INTO tenant_config (
    tenant_id,
    ios_team_id,
    ios_bundle_identifier,
    android_application_id,
    android_sha256_cert_fingerprints
)
VALUES (
    '018f1230-0001-7000-8000-000000000001'::uuid,
    'ABCDE12345',
    'com.example.stores',
    'com.example.stores',
    ARRAY['14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5']
);

\set seed_tenant StorTNNTAAA1
\ir ../creator_roles.sql

-- The admin and the two readers. The password hash is the same as `adminpass`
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
            '018f1230-0002-7000-8000-000000000001'::uuid,
            'StorADMNAAA1',
            'stores-admin@example.com',
            '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
            'Stores E2E Admin'
        ),
        (
            '018f1230-0002-7000-8000-000000000002'::uuid,
            'StorMMBRAAA1',
            'app-store-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'App Store Buyer'
        ),
        (
            '018f1230-0002-7000-8000-000000000003'::uuid,
            'StorMMBRAAA2',
            'google-play-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Google Play Buyer'
        )
) AS u(id, public_id, email, password_hash, name)
WHERE t.public_id = 'StorTNNTAAA1';

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1230-0003-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'StorADMNAAA1';

INSERT INTO series (id, tenant_id, public_id, is_published, published_at)
SELECT
    '018f1230-0004-7000-8000-000000000001'::uuid,
    t.id,
    'StorSERSAAA1',
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM tenants t
WHERE t.public_id = 'StorTNNTAAA1';

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    '018f1230-0007-7000-8000-000000000001'::uuid,
    s.id,
    s.tenant_id,
    t.default_locale,
    'Stores Series 001',
    ''
FROM series s
JOIN tenants t ON t.id = s.tenant_id
WHERE s.public_id = 'StorSERSAAA1';

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    '018f1230-0005-7000-8000-000000000001'::uuid,
    s.id,
    'StorEPSDAAA1',
    1,
    s.tenant_id
FROM series s
WHERE s.public_id = 'StorSERSAAA1';

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    '018f1230-0008-7000-8000-000000000001'::uuid,
    e.id,
    e.tenant_id,
    t.default_locale,
    'Stores Episode 001-01'
FROM episodes e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.public_id = 'StorEPSDAAA1';

INSERT INTO episode_listings (episode_id, price, status, published_at, tenant_id)
SELECT
    e.id,
    500,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id = 'StorEPSDAAA1';
