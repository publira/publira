-- Scenario: a tenant that takes reader comments
--
-- `storefront.episode-comments.spec.ts` posts comments, deletes them, and removes one
-- the way staff would. `tenant_config.comment_mode` is one setting for a whole
-- tenant, so a suite that turns commenting on cannot share a tenant with the
-- ones reading the dev seed's episode pages: the section would appear under
-- every episode `storefront.episode-reading` and `storefront.viewer-performance` open.
--
-- Two members, because the point of the suite is what one reader sees of
-- another reader's comment. Password hashes match the dev seed (`memberpass`).
-- Applying this file is also how the suite resets itself: the comment rows it
-- wrote are deleted below, so a re-run starts from an empty list.
--
-- public_id values are hard-coded in e2e/src/scenarios/episode-comments.ts.
--   tenant   CmntTNNTAAA1 (comment.localhost / admin.comment.localhost)
--   label    CmntLABLAAA1
--   creator  CmntAUTHAAA1
--   series   CmntSERSAAA1 (free) / CmntSERSAAA2 (paid)
--   episode  CmntEPSDAAA1 (free) / CmntEPSDAAA2 (paid, bought by nobody)
--   members  CmntMMBRAAA1 (the author) / CmntMMBRAAA2 (the other reader)

WITH tenant_seed AS (
    SELECT '018f0f60-0001-7000-8000-000000000001'::uuid AS id
)
INSERT INTO tenants (id, public_id, domain, admin_domain, name, status, default_locale, supported_locales)
SELECT
    ts.id,
    'CmntTNNTAAA1',
    'comment.localhost:' || :'tenant_port',
    'admin.comment.localhost:' || :'tenant_port',
    'Comment Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
FROM tenant_seed ts
ON CONFLICT (public_id) DO UPDATE
SET domain = EXCLUDED.domain,
    admin_domain = EXCLUDED.admin_domain,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    default_locale = EXCLUDED.default_locale,
    supported_locales = EXCLUDED.supported_locales;

-- `immediate`: a posted comment is public straight away, which is what lets the
-- suite read one reader's comment back from another reader's browser without
-- an approval step in between.
INSERT INTO tenant_config (tenant_id, comment_mode)
SELECT t.id, 'immediate'
FROM tenants t
WHERE t.public_id = 'CmntTNNTAAA1'
ON CONFLICT (tenant_id) DO UPDATE
SET comment_mode = EXCLUDED.comment_mode,
    updated_at = NOW();

WITH tenant_scope AS (
    SELECT t.id
    FROM tenants t
    WHERE t.public_id = 'CmntTNNTAAA1'
),
label_seed AS (
    SELECT '018f0f61-0001-7000-8000-000000000001'::uuid AS id
)
INSERT INTO labels (id, tenant_id, public_id, name)
SELECT
    ls.id AS label_id,
    ts.id AS tenant_id,
    'CmntLABLAAA1',
    'Comment Label 01'
FROM label_seed ls
CROSS JOIN tenant_scope ts
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    name = EXCLUDED.name;

WITH tenant_scope AS (
    SELECT t.id
    FROM tenants t
    WHERE t.public_id = 'CmntTNNTAAA1'
),
creator_seed AS (
    SELECT '018f0f62-0001-7000-8000-000000000001'::uuid AS id
)
INSERT INTO creators (id, tenant_id, public_id, name, profile_text)
SELECT
    cs.id AS creator_id,
    ts.id AS tenant_id,
    'CmntAUTHAAA1',
    'Comment Author 001',
    'Profile text for Comment Author 001'
FROM creator_seed cs
CROSS JOIN tenant_scope ts
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    name = EXCLUDED.name,
    profile_text = EXCLUDED.profile_text;

WITH tenant_scope AS (
    SELECT t.id
    FROM tenants t
    WHERE t.public_id = 'CmntTNNTAAA1'
)
INSERT INTO series (id, tenant_id, label_id, public_id, is_published, published_at)
SELECT
    ss.id,
    ts.id AS tenant_id,
    l.id AS label_id,
    ss.public_id,
    true,
    NOW() - INTERVAL '1 day'
FROM (
    VALUES
        ('018f0f63-0001-7000-8000-000000000001'::uuid, 'CmntSERSAAA1'),
        ('018f0f63-0002-7000-8000-000000000002'::uuid, 'CmntSERSAAA2')
) AS ss (id, public_id)
CROSS JOIN tenant_scope ts
JOIN labels l ON l.id = '018f0f61-0001-7000-8000-000000000001'::uuid
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    label_id = EXCLUDED.label_id,
    is_published = EXCLUDED.is_published,
    published_at = EXCLUDED.published_at,
    updated_at = NOW();

-- Each series' title and synopsis, as its translation in the tenant's default
-- locale.
INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    st.id,
    s.id AS series_id,
    s.tenant_id,
    t.default_locale,
    st.title,
    'Comment series synopsis for ' || st.title
FROM (
    VALUES
        ('018f0f68-0001-7000-8000-000000000001'::uuid, '018f0f63-0001-7000-8000-000000000001'::uuid, 'Comment Series 001'),
        ('018f0f68-0002-7000-8000-000000000002'::uuid, '018f0f63-0002-7000-8000-000000000002'::uuid, 'Comment Series 002')
) AS st (id, series_id, title)
JOIN series s ON s.id = st.series_id
JOIN tenants t ON t.id = s.tenant_id
ON CONFLICT (series_id, locale) DO UPDATE
SET title = EXCLUDED.title,
    synopsis = EXCLUDED.synopsis;

INSERT INTO series_listings (series_id, reading_period_hours, tenant_id)
SELECT
    s.id AS series_id,
    72,
    s.tenant_id
FROM series s
WHERE s.id IN (
    '018f0f63-0001-7000-8000-000000000001'::uuid,
    '018f0f63-0002-7000-8000-000000000002'::uuid
)
ON CONFLICT (series_id) DO UPDATE
SET reading_period_hours = EXCLUDED.reading_period_hours,
    tenant_id = EXCLUDED.tenant_id;

\set seed_tenant CmntTNNTAAA1
\ir ../creator_roles.sql

INSERT INTO series_creators (series_id, creator_id, role_id, display_order, tenant_id)
SELECT
    s.id AS series_id,
    c.id AS creator_id,
    cr.id,
    1,
    s.tenant_id
FROM series s
JOIN creators c ON c.id = '018f0f62-0001-7000-8000-000000000001'::uuid
JOIN creator_roles cr ON cr.tenant_id = s.tenant_id AND cr.name = 'Original Author'
WHERE s.id IN (
    '018f0f63-0001-7000-8000-000000000001'::uuid,
    '018f0f63-0002-7000-8000-000000000002'::uuid
)
ON CONFLICT (series_id, creator_id, role_id) DO UPDATE
SET display_order = EXCLUDED.display_order,
    tenant_id = EXCLUDED.tenant_id;

-- Each series holds one episode, so the free one is the last of its series:
-- turning past its last page reaches the comments rather than another episode.
INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    es.id,
    s.id AS series_id,
    es.public_id,
    1,
    s.tenant_id
FROM (
    VALUES
        ('018f0f64-0001-7000-8000-000000000001'::uuid, '018f0f63-0001-7000-8000-000000000001'::uuid, 'CmntEPSDAAA1'),
        ('018f0f64-0002-7000-8000-000000000002'::uuid, '018f0f63-0002-7000-8000-000000000002'::uuid, 'CmntEPSDAAA2')
) AS es (id, series_id, public_id)
JOIN series s ON s.id = es.series_id
ON CONFLICT (public_id) DO UPDATE
SET series_id = EXCLUDED.series_id,
    order_index = EXCLUDED.order_index,
    tenant_id = EXCLUDED.tenant_id;

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    et.id,
    e.id AS episode_id,
    e.tenant_id,
    t.default_locale,
    et.title
FROM (
    VALUES
        ('018f0f69-0001-7000-8000-000000000001'::uuid, '018f0f64-0001-7000-8000-000000000001'::uuid, 'Comment Episode 001-01'),
        ('018f0f69-0002-7000-8000-000000000002'::uuid, '018f0f64-0002-7000-8000-000000000002'::uuid, 'Comment Episode 002-01')
) AS et (id, episode_id, title)
JOIN episodes e ON e.id = et.episode_id
JOIN tenants t ON t.id = e.tenant_id
ON CONFLICT (episode_id, locale) DO UPDATE
SET title = EXCLUDED.title;

-- The first episode is free, so posting on it depends on the comment mode
-- alone. The second is paid and nobody holds it, which is the episode the
-- suite opens to find that a reader who cannot read it is offered no comment
-- form either.
INSERT INTO episode_listings (
    episode_id,
    price,
    reading_period_hours,
    status,
    scheduled_at,
    published_at,
    tenant_id
)
SELECT
    e.id AS episode_id,
    el.price,
    72,
    'published',
    NULL::timestamptz,
    NOW() - INTERVAL '12 hours',
    e.tenant_id
FROM (
    VALUES
        ('018f0f64-0001-7000-8000-000000000001'::uuid, 0),
        ('018f0f64-0002-7000-8000-000000000002'::uuid, 300)
) AS el (episode_id, price)
JOIN episodes e ON e.id = el.episode_id
ON CONFLICT (episode_id) DO UPDATE
SET price = EXCLUDED.price,
    reading_period_hours = EXCLUDED.reading_period_hours,
    status = EXCLUDED.status,
    scheduled_at = EXCLUDED.scheduled_at,
    published_at = EXCLUDED.published_at,
    tenant_id = EXCLUDED.tenant_id;

-- Three pages, so the suite can turn past the last one: the comment section is
-- the page after it. The objects themselves are uploaded by
-- `e2e/scripts/upload-episode-pages.sh`, which reads these object keys back out
-- of the database, so the two cannot drift apart.
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
SELECT
    ('018f0f66-0001-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    e.id,
    page_number
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.id = '018f0f64-0001-7000-8000-000000000001'::uuid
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
    ('018f0f67-0001-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    e.tenant_id,
    ('018f0f66-0001-7000-8000-' || lpad(page_number::text, 12, '0'))::uuid,
    'original',
    's3',
    'tenants/CmntTNNTAAA1/episodes/CmntEPSDAAA1/page-'
        || lpad(page_number::text, 2, '0')
        || '-original.jpg',
    'image/jpeg',
    -- Reported to the reader as the page's byte size. What the browser
    -- downloads is image-server's rendition rather than this JPEG, so the
    -- fixture's own size only has to be in the right range.
    120000,
    -- db/seeds/objects/episode-page/page-NN.jpg
    1050,
    1500
FROM episodes e
CROSS JOIN generate_series(1, 3) AS page_number
WHERE e.id = '018f0f64-0001-7000-8000-000000000001'::uuid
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

\ir ../episode_creators.sql

WITH member_seed (id, public_id, email, name) AS (
    VALUES
        (
            '018f0f65-0001-7000-8000-000000000001'::uuid,
            'CmntMMBRAAA1',
            'comment-author@example.com',
            'Comment E2E Author'
        ),
        (
            '018f0f65-0002-7000-8000-000000000002'::uuid,
            'CmntMMBRAAA2',
            'comment-reader@example.com',
            'Comment E2E Reader'
        )
)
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
    ms.id,
    t.id,
    ms.public_id,
    ms.email,
    '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
    ms.name,
    'active',
    NOW()
FROM member_seed ms
JOIN tenants t ON t.public_id = 'CmntTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    email_verified_at = EXCLUDED.email_verified_at;

-- The list starts empty: the suite writes every comment it asserts on through
-- the form, so a leftover row would let an assertion pass without the round
-- trip having happened.
DELETE FROM episode_comments
WHERE episode_id = '018f0f64-0001-7000-8000-000000000001'::uuid;
