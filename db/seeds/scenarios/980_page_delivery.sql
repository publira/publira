-- Scenario: a tenant whose staff turn the shuffling of episode pages on
--
-- `admin.page-delivery.spec.ts` turns the setting on from `/settings` and reads
-- an episode on the site and in the console's preview, and
-- `admin.page-delivery.outage.spec.ts` opens the card on a server without the
-- image processing service. The setting is one for a whole tenant, and
-- `storefront.shuffled-pages.spec.ts` turns that of the shuffled tenant on and
-- off as it reads, so neither suite can use the other's tenant. An editor of
-- the same tenant sees the setting read-only.
--
-- Applying it is also how the suites start over: the tenant is deleted and
-- written again, which takes the setting and the audit entries of the saves
-- with it.
-- Password hashes match the dev seed (`adminpass`).
-- public_id values are hard-coded in e2e/src/scenarios/page-delivery.ts.
--   tenant  PgdvTNNTAAA1 (page-delivery.localhost / admin.page-delivery.localhost)
--   admin   PgdvADMNAAA1 (page-delivery-admin@example.com)
--   editor  PgdvEDTRAAA1 (page-delivery-editor@example.com)
--   label   PgdvLABLAAA1
--   series  PgdvSERSAAA1 (Page Delivery Series 001)
--   episode PgdvEPSDAAA1 (Page Delivery Episode 001-01), free, three pages

DELETE FROM content_events
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PgdvTNNTAAA1');

DELETE FROM episode_image_variants
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PgdvTNNTAAA1');

DELETE FROM episode_images
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PgdvTNNTAAA1');

DELETE FROM episodes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PgdvTNNTAAA1');

DELETE FROM series
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PgdvTNNTAAA1');

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'PgdvTNNTAAA1');

DELETE FROM tenants
WHERE public_id = 'PgdvTNNTAAA1';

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
    '018f1af0-0001-7000-8000-000000000001'::uuid,
    'PgdvTNNTAAA1',
    'page-delivery.localhost:' || :'tenant_port',
    'admin.page-delivery.localhost:' || :'tenant_port',
    'Page Delivery Tenant',
    'active',
    'en',
    ARRAY['en', 'ja']
);

\set seed_tenant PgdvTNNTAAA1
\ir ../creator_roles.sql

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
    seed.id,
    t.id,
    seed.public_id,
    seed.email,
    '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
    seed.name,
    'active',
    NOW()
FROM (
    VALUES
        (
            '018f1af0-0002-7000-8000-000000000001'::uuid,
            'PgdvADMNAAA1',
            'page-delivery-admin@example.com',
            'Page Delivery E2E Admin'
        ),
        (
            '018f1af0-0002-7000-8000-000000000002'::uuid,
            'PgdvEDTRAAA1',
            'page-delivery-editor@example.com',
            'Page Delivery E2E Editor'
        )
) AS seed (id, public_id, email, name)
JOIN tenants t ON t.public_id = 'PgdvTNNTAAA1';

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT seed.id, u.id, seed.role, u.tenant_id
FROM (
    VALUES
        (
            '018f1af0-0003-7000-8000-000000000001'::uuid,
            'PgdvADMNAAA1',
            'tenant_admin'
        ),
        (
            '018f1af0-0003-7000-8000-000000000002'::uuid,
            'PgdvEDTRAAA1',
            'tenant_editor'
        )
) AS seed (id, public_id, role)
JOIN users u ON u.public_id = seed.public_id;

INSERT INTO labels (id, tenant_id, public_id, name)
SELECT
    '018f1af0-0004-7000-8000-000000000001'::uuid,
    t.id,
    'PgdvLABLAAA1',
    'Page Delivery Label'
FROM tenants t
WHERE t.public_id = 'PgdvTNNTAAA1';

INSERT INTO series (id, tenant_id, label_id, public_id, is_published, published_at)
SELECT
    '018f1af0-0005-7000-8000-000000000001'::uuid,
    l.tenant_id,
    l.id,
    'PgdvSERSAAA1',
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM labels l
WHERE l.public_id = 'PgdvLABLAAA1';

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    '018f1af0-0006-7000-8000-000000000001'::uuid,
    s.id,
    s.tenant_id,
    'en',
    'Page Delivery Series 001',
    'A series whose pages the staff choose how to deliver.'
FROM series s
WHERE s.public_id = 'PgdvSERSAAA1';

INSERT INTO series_listings (series_id, tenant_id)
SELECT s.id, s.tenant_id
FROM series s
WHERE s.public_id = 'PgdvSERSAAA1';

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    '018f1af0-0007-7000-8000-000000000001'::uuid,
    s.id,
    'PgdvEPSDAAA1',
    1,
    s.tenant_id
FROM series s
WHERE s.public_id = 'PgdvSERSAAA1';

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    '018f1af0-0008-7000-8000-000000000001'::uuid,
    e.id,
    e.tenant_id,
    'en',
    'Page Delivery Episode 001-01'
FROM episodes e
WHERE e.public_id = 'PgdvEPSDAAA1';

INSERT INTO episode_listings (episode_id, price, status, published_at, tenant_id)
SELECT
    e.id,
    0,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id = 'PgdvEPSDAAA1';

-- The objects are uploaded by `e2e/scripts/upload-episode-pages.sh`, which
-- reads these keys back out of the database.
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
SELECT
    ('018f1af0-0009-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    e.id,
    page_number
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.public_id = 'PgdvEPSDAAA1';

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
    ('018f1af0-000a-7000-8000-' || lpad(ei.display_order::text, 12, '0'))::uuid,
    e.tenant_id,
    ei.id,
    'original',
    's3',
    'tenants/PgdvTNNTAAA1/episodes/' || e.public_id || '/page-'
        || lpad(ei.display_order::text, 2, '0')
        || '-original.jpg',
    'image/jpeg',
    120000,
    -- db/seeds/objects/episode-page/page-NN.jpg
    1050,
    1500
FROM episodes e
JOIN episode_images ei ON ei.episode_id = e.id
WHERE e.public_id = 'PgdvEPSDAAA1';
