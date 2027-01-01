-- Scenario: a tenant whose episode pages are delivered as shuffled tiles
--
-- `storefront.shuffled-pages.spec.ts` reads this tenant's episodes on its site
-- and in its console, and holds what the viewer composes of an atlas to the
-- page the server delivers whole. Whether pages are shuffled is one setting for
-- a whole tenant, and the suite turns it off and on again, so no tenant another
-- suite reads can absorb it.
--
-- Two episodes of three pages: a free one a signed-out reader opens, and a
-- priced one its buyer does. The pages are stored at 1050x1500, which no tile
-- size divides, so the tiles at the right and the bottom edge are cut off.
-- Password hashes match the dev seed (`adminpass` / `memberpass`).
--
-- Re-applying the file turns the setting back on.
-- public_id values are hard-coded in e2e/src/scenarios/shuffled-pages.ts.
--   tenant   ShufTNNTAAA1 (shuffled.localhost / admin.shuffled.localhost)
--   admin    ShufADMNAAA1 (shuffled-admin@example.com)
--   member   ShufMMBRAAA1 (shuffled-member@example.com), who bought the second
--            episode
--   label    ShufLABLAAA1
--   series   ShufSERSAAA1 (Shuffled Series 001)
--   episode  ShufEPSDAAA1 (Shuffled Episode 001-01), free
--   episode  ShufEPSDAAA2 (Shuffled Episode 001-02), 300 yen

INSERT INTO tenants (id, public_id, domain, admin_domain, name, status, default_locale, supported_locales)
VALUES (
    '018f1ae0-0001-7000-8000-000000000001'::uuid,
    'ShufTNNTAAA1',
    'shuffled.localhost:' || :'tenant_port',
    'admin.shuffled.localhost:' || :'tenant_port',
    'Shuffled Tenant',
    'active',
    'en',
    ARRAY['en', 'ja']
)
ON CONFLICT (public_id) DO UPDATE
SET domain = EXCLUDED.domain,
    admin_domain = EXCLUDED.admin_domain,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    default_locale = EXCLUDED.default_locale,
    supported_locales = EXCLUDED.supported_locales;

INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled)
SELECT t.id, true
FROM tenants t
WHERE t.public_id = 'ShufTNNTAAA1'
ON CONFLICT (tenant_id) DO UPDATE
SET pages_shuffled = EXCLUDED.pages_shuffled,
    updated_at = NOW();

INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, status, email_verified_at)
SELECT
    seed.id,
    t.id,
    seed.public_id,
    seed.email,
    seed.password_hash,
    seed.name,
    'active',
    NOW()
FROM (
    VALUES
        (
            '018f1ae0-0002-7000-8000-000000000001'::uuid,
            'ShufADMNAAA1',
            'shuffled-admin@example.com',
            '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
            'Shuffled E2E Admin'
        ),
        (
            '018f1ae0-0002-7000-8000-000000000002'::uuid,
            'ShufMMBRAAA1',
            'shuffled-member@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Shuffled E2E Member'
        )
) AS seed (id, public_id, email, password_hash, name)
JOIN tenants t ON t.public_id = 'ShufTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    email_verified_at = EXCLUDED.email_verified_at;

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1ae0-0003-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'ShufADMNAAA1'
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO labels (id, tenant_id, public_id, name)
SELECT
    '018f1ae0-0004-7000-8000-000000000001'::uuid,
    t.id,
    'ShufLABLAAA1',
    'Shuffled Label'
FROM tenants t
WHERE t.public_id = 'ShufTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    name = EXCLUDED.name;

INSERT INTO series (id, tenant_id, label_id, public_id, is_published, published_at)
SELECT
    '018f1ae0-0005-7000-8000-000000000001'::uuid,
    l.tenant_id,
    l.id,
    'ShufSERSAAA1',
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM labels l
WHERE l.public_id = 'ShufLABLAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    label_id = EXCLUDED.label_id,
    is_published = EXCLUDED.is_published,
    published_at = EXCLUDED.published_at;

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    '018f1ae0-0006-7000-8000-000000000001'::uuid,
    s.id,
    s.tenant_id,
    t.default_locale,
    'Shuffled Series 001',
    'A series whose pages are delivered as shuffled tiles.'
FROM series s
JOIN tenants t ON t.id = s.tenant_id
WHERE s.public_id = 'ShufSERSAAA1'
ON CONFLICT (series_id, locale) DO UPDATE
SET title = EXCLUDED.title,
    synopsis = EXCLUDED.synopsis;

INSERT INTO series_listings (series_id, tenant_id)
SELECT s.id, s.tenant_id
FROM series s
WHERE s.public_id = 'ShufSERSAAA1'
ON CONFLICT (series_id) DO NOTHING;

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    ('018f1ae0-0007-7000-8000-' || lpad(n::text, 12, '0'))::uuid,
    s.id,
    'ShufEPSDAAA' || n,
    n,
    s.tenant_id
FROM series s
CROSS JOIN generate_series(1, 2) AS n
WHERE s.public_id = 'ShufSERSAAA1'
ON CONFLICT (public_id) DO UPDATE
SET series_id = EXCLUDED.series_id,
    order_index = EXCLUDED.order_index,
    tenant_id = EXCLUDED.tenant_id;

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    ('018f1ae0-0008-7000-8000-' || lpad(e.order_index::text, 12, '0'))::uuid,
    e.id,
    e.tenant_id,
    t.default_locale,
    'Shuffled Episode 001-0' || e.order_index
FROM episodes e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.public_id IN ('ShufEPSDAAA1', 'ShufEPSDAAA2')
ON CONFLICT (episode_id, locale) DO UPDATE
SET title = EXCLUDED.title;

INSERT INTO episode_listings (episode_id, price, status, published_at, tenant_id)
SELECT
    e.id,
    CASE e.public_id WHEN 'ShufEPSDAAA2' THEN 300 ELSE 0 END,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id IN ('ShufEPSDAAA1', 'ShufEPSDAAA2')
ON CONFLICT (episode_id) DO UPDATE
SET price = EXCLUDED.price,
    status = EXCLUDED.status,
    published_at = EXCLUDED.published_at,
    tenant_id = EXCLUDED.tenant_id;

-- The objects are uploaded by `e2e/scripts/upload-episode-pages.sh`, which
-- reads these keys back out of the database.
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
SELECT
    ('018f1ae0-0009-7000-8000-' || lpad((e.order_index * 100 + page_number)::text, 12, '0'))::uuid,
    e.tenant_id,
    e.id,
    page_number
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.public_id IN ('ShufEPSDAAA1', 'ShufEPSDAAA2')
ON CONFLICT (id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    episode_id = EXCLUDED.episode_id,
    display_order = EXCLUDED.display_order;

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
    ('018f1ae0-000a-7000-8000-' || lpad((e.order_index * 100 + ei.display_order)::text, 12, '0'))::uuid,
    e.tenant_id,
    ei.id,
    'original',
    's3',
    'tenants/ShufTNNTAAA1/episodes/' || e.public_id || '/page-'
        || lpad(ei.display_order::text, 2, '0')
        || '-original.jpg',
    'image/jpeg',
    120000,
    -- db/seeds/objects/episode-page/page-NN.jpg
    1050,
    1500
FROM episodes e
JOIN episode_images ei ON ei.episode_id = e.id
WHERE e.public_id IN ('ShufEPSDAAA1', 'ShufEPSDAAA2')
ON CONFLICT (id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    episode_image_id = EXCLUDED.episode_image_id,
    label = EXCLUDED.label,
    storage_provider = EXCLUDED.storage_provider,
    object_key = EXCLUDED.object_key,
    content_type = EXCLUDED.content_type,
    file_size_bytes = EXCLUDED.file_size_bytes,
    width = EXCLUDED.width,
    height = EXCLUDED.height;

INSERT INTO purchases (
    id,
    tenant_id,
    user_id,
    episode_id,
    price_at_purchase,
    currency,
    purchased_at,
    provider,
    provider_checkout_id,
    provider_payment_id
)
SELECT
    '018f1ae0-000b-7000-8000-000000000001'::uuid,
    u.tenant_id,
    u.id,
    e.id,
    300,
    'JPY',
    '2026-03-01T12:00:00Z'::timestamptz,
    'stripe',
    'cs_shuffled_pages_e2e_1',
    'pi_shuffled_pages_e2e_1'
FROM users u
JOIN episodes e ON e.tenant_id = u.tenant_id AND e.public_id = 'ShufEPSDAAA2'
WHERE u.public_id = 'ShufMMBRAAA1'
ON CONFLICT (id) DO NOTHING;
