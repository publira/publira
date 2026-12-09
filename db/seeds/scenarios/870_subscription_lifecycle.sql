-- Scenario: what becomes of a reader's subscription after its first payment
--
-- `storefront.subscription-lifecycle.spec.ts` takes the tenant's payments
-- through the E2E stack's Stripe stand-in from the console, makes the Price
-- the plan below bills on that account, and has each reader subscribe and then
-- has the stand-in renew the subscription, fail to collect a renewal, or end
-- it, at the end of its period or after its renewal failed. Each reader is the
-- subscriber of one of those outcomes, so no outcome finds another's
-- subscription, and the payment settings and the subscriptions are the
-- tenant's own, so no tenant another suite reads can absorb them.
--
-- Applying it is also how the suite starts over: the tenant is deleted and
-- written again, which takes its payment settings and the readers'
-- subscriptions with it. Subscriptions restrict the delete of their plan, and
-- the views the readers' reading recorded and the catalog the deletes that
-- would reach them from the tenant, so they go first.
-- public_id values are hard-coded in e2e/src/scenarios/subscription-lifecycle.ts.
--   tenant   SblcTNNTAAA1 (lifecycle.localhost / admin.lifecycle.localhost)
--   admin    SblcADMNAAA1 (lifecycle-admin@example.com)
--   readers  SblcMMBRAAA1 to SblcMMBRAAA4, who hold nothing yet
--   label    SblcLABLAAA1 (Dawn Label), series SblcSERSAAA1 under it
--   episode  SblcEPSDAAA1 of the series, 300 yen
--   plan     SblcPLANAAA1 (Dawn pass), opening the label for 980 yen a month

DELETE FROM subscription_payments
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM subscriptions
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM subscription_checkouts
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM subscription_plans
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM content_events
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM episode_image_variants
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM episode_images
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM episodes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM series
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM labels
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'SblcTNNTAAA1');

DELETE FROM tenants
WHERE public_id = 'SblcTNNTAAA1';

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
    '018f1850-0001-7000-8000-000000000001'::uuid,
    'SblcTNNTAAA1',
    'lifecycle.localhost:' || :'tenant_port',
    'admin.lifecycle.localhost:' || :'tenant_port',
    'Lifecycle Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
);

\set seed_tenant SblcTNNTAAA1
\ir ../creator_roles.sql

-- The admin and the readers. The password hash is the same as `adminpass` for
-- the admin and `memberpass` for the readers.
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
            '018f1850-0002-7000-8000-000000000001'::uuid,
            'SblcADMNAAA1',
            'lifecycle-admin@example.com',
            '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
            'Lifecycle E2E Admin'
        ),
        (
            '018f1850-0002-7000-8000-000000000002'::uuid,
            'SblcMMBRAAA1',
            'lifecycle-renewed@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Renewed Reader'
        ),
        (
            '018f1850-0002-7000-8000-000000000003'::uuid,
            'SblcMMBRAAA2',
            'lifecycle-past-due@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Past Due Reader'
        ),
        (
            '018f1850-0002-7000-8000-000000000004'::uuid,
            'SblcMMBRAAA3',
            'lifecycle-canceled@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Canceled Reader'
        ),
        (
            '018f1850-0002-7000-8000-000000000005'::uuid,
            'SblcMMBRAAA4',
            'lifecycle-lapsed@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Lapsed Reader'
        )
) AS u(id, public_id, email, password_hash, name)
WHERE t.public_id = 'SblcTNNTAAA1';

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1850-0003-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'SblcADMNAAA1';

INSERT INTO labels (id, tenant_id, public_id, name)
SELECT
    '018f1850-0004-7000-8000-000000000001'::uuid,
    t.id,
    'SblcLABLAAA1',
    'Dawn Label'
FROM tenants t
WHERE t.public_id = 'SblcTNNTAAA1';

INSERT INTO series (id, tenant_id, label_id, public_id, is_published, published_at)
SELECT
    '018f1850-0005-7000-8000-000000000001'::uuid,
    t.id,
    '018f1850-0004-7000-8000-000000000001'::uuid,
    'SblcSERSAAA1',
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM tenants t
WHERE t.public_id = 'SblcTNNTAAA1';

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    '018f1850-0006-7000-8000-000000000001'::uuid,
    s.id,
    s.tenant_id,
    t.default_locale,
    'Dawn Series 001',
    ''
FROM series s
JOIN tenants t ON t.id = s.tenant_id
WHERE s.public_id = 'SblcSERSAAA1';

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    '018f1850-0007-7000-8000-000000000001'::uuid,
    s.id,
    'SblcEPSDAAA1',
    1,
    s.tenant_id
FROM series s
WHERE s.public_id = 'SblcSERSAAA1';

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    '018f1850-0008-7000-8000-000000000001'::uuid,
    e.id,
    e.tenant_id,
    t.default_locale,
    'Dawn Episode 001-01'
FROM episodes e
JOIN tenants t ON t.id = e.tenant_id
WHERE e.public_id = 'SblcEPSDAAA1';

INSERT INTO episode_listings (
    episode_id,
    price,
    status,
    published_at,
    tenant_id
)
SELECT
    e.id,
    300,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id = 'SblcEPSDAAA1';

-- Three pages of the episode, so the viewer has something to draw for a
-- subscriber. The objects are uploaded by
-- `e2e/scripts/upload-episode-pages.sh`, which reads these object keys back
-- out of the database, so the two cannot drift apart.
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
SELECT
    ('018f1850-0009-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    e.id,
    page_number
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.public_id = 'SblcEPSDAAA1';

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
    ('018f1850-000a-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    ('018f1850-0009-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    'original',
    's3',
    'tenants/SblcTNNTAAA1/episodes/'
        || e.public_id
        || '/page-'
        || lpad(page_number::text, 2, '0')
        || '-original.jpg',
    'image/jpeg',
    120000,
    -- db/seeds/objects/episode-page/page-NN.jpg
    1050,
    1500
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.public_id = 'SblcEPSDAAA1';

-- The plan of the label. Its Price is made on the tenant's Stripe account by
-- the suite, which writes the id it answers over this placeholder: every run
-- takes payments under a secret key of its own.
INSERT INTO subscription_plans (
    id,
    tenant_id,
    public_id,
    name,
    description,
    stripe_price_id,
    price_amount,
    currency,
    recurring_interval,
    recurring_interval_count,
    scope,
    is_published
)
SELECT
    '018f1850-000b-7000-8000-000000000001'::uuid,
    t.id,
    'SblcPLANAAA1',
    'Dawn pass',
    'Every episode of the Dawn Label, every month.',
    'price_subscription_lifecycle_e2e',
    980,
    'JPY',
    'month',
    1,
    'label',
    true
FROM tenants t
WHERE t.public_id = 'SblcTNNTAAA1';

INSERT INTO subscription_plan_targets (tenant_id, plan_id, label_id)
SELECT
    p.tenant_id,
    p.id,
    '018f1850-0004-7000-8000-000000000001'::uuid
FROM subscription_plans p
WHERE p.public_id = 'SblcPLANAAA1';
