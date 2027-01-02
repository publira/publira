-- Scenario: the episodes waiting for review that the documentation's
-- screenshots show
--
-- The episodes page under docs/<locale>/4-console/ photographs the list of
-- episodes waiting for review, which exists only on a tenant that requires
-- review. That is one setting for a whole tenant and it changes what the
-- Dashboard, the Calendar, and every episode screen show, so it is turned on
-- for the tenant of 801_docs_webhooks.sql, whose catalog no other shot reads
-- and which this file needs first.
--
-- Two series hold three episodes in review, one of them submitted again after
-- a return. They are due in 2099, as literals like every date the screen
-- prints, so the worker never publishes one and the screen prints the same
-- times on every run.
--
-- Applied by e2e/tests/admin.docs-screenshots.setup.ts. The rows are deleted
-- and written again, so it can be applied any number of times.
--   editor   DrvwEDTRAAA1 (review-docs-editor@example.com)
--   label    DrvwLABLAAA1
--   series   DrvwSERSAAA1, DrvwSERSAAA2
--   episodes DrvwEPSDAAA1, DrvwEPSDAAA2, DrvwEPSDAAA3
--
-- ID band: 018f1995-000N-7000-8000-0000000000NN.

BEGIN;

INSERT INTO tenant_config (tenant_id, episode_review_required)
SELECT t.id, true
FROM tenants t
WHERE t.public_id = 'DwhkTNNTAAA1'
ON CONFLICT (tenant_id) DO UPDATE
SET episode_review_required = EXCLUDED.episode_review_required;

-- An episode's rounds of review go with it.
DELETE FROM episodes
WHERE public_id IN ('DrvwEPSDAAA1', 'DrvwEPSDAAA2', 'DrvwEPSDAAA3');

DELETE FROM series
WHERE public_id IN ('DrvwSERSAAA1', 'DrvwSERSAAA2');

DELETE FROM labels
WHERE public_id = 'DrvwLABLAAA1';

-- The password hash is the same as `adminpass`.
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
    '018f1995-0001-7000-8000-000000000001'::uuid,
    t.id,
    'DrvwEDTRAAA1',
    'review-docs-editor@example.com',
    '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
    'Docs Editor',
    'active',
    NOW()
FROM tenants t
WHERE t.public_id = 'DwhkTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    email_verified_at = EXCLUDED.email_verified_at;

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1995-0002-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_editor',
    u.tenant_id
FROM users u
WHERE u.public_id = 'DrvwEDTRAAA1'
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO labels (id, tenant_id, public_id, name)
SELECT
    '018f1995-0003-7000-8000-000000000001'::uuid,
    t.id,
    'DrvwLABLAAA1',
    'Docs Label'
FROM tenants t
WHERE t.public_id = 'DwhkTNNTAAA1';

INSERT INTO series (id, tenant_id, label_id, public_id, is_published, published_at)
SELECT
    s.id,
    l.tenant_id,
    l.id,
    s.public_id,
    true,
    '2026-10-01T00:00:00Z'::timestamptz
FROM (
    VALUES
        ('018f1995-0004-7000-8000-000000000001'::uuid, 'DrvwSERSAAA1'),
        ('018f1995-0004-7000-8000-000000000002'::uuid, 'DrvwSERSAAA2')
) AS s (id, public_id)
JOIN labels l ON l.public_id = 'DrvwLABLAAA1';

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    tr.id,
    s.id,
    s.tenant_id,
    t.default_locale,
    tr.title,
    'A series whose episodes wait for a tenant admin before they go out.'
FROM (
    VALUES
        ('018f1995-0005-7000-8000-000000000001'::uuid, 'DrvwSERSAAA1', 'Docs Series 001'),
        ('018f1995-0005-7000-8000-000000000002'::uuid, 'DrvwSERSAAA2', 'Docs Series 002')
) AS tr (id, series_public_id, title)
JOIN series s ON s.public_id = tr.series_public_id
JOIN tenants t ON t.id = s.tenant_id;

INSERT INTO series_listings (series_id, tenant_id)
SELECT s.id, s.tenant_id
FROM series s
WHERE s.public_id IN ('DrvwSERSAAA1', 'DrvwSERSAAA2');

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    ep.id,
    s.id,
    ep.public_id,
    ep.order_index,
    s.tenant_id
FROM (
    VALUES
        ('018f1995-0006-7000-8000-000000000001'::uuid, 'DrvwSERSAAA1', 'DrvwEPSDAAA1', 1),
        ('018f1995-0006-7000-8000-000000000002'::uuid, 'DrvwSERSAAA2', 'DrvwEPSDAAA2', 1),
        ('018f1995-0006-7000-8000-000000000003'::uuid, 'DrvwSERSAAA1', 'DrvwEPSDAAA3', 2)
) AS ep (id, series_public_id, public_id, order_index)
JOIN series s ON s.public_id = ep.series_public_id;

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    tr.id,
    e.id,
    e.tenant_id,
    t.default_locale,
    tr.title
FROM (
    VALUES
        ('018f1995-0007-7000-8000-000000000001'::uuid, 'DrvwEPSDAAA1', 'Docs Episode 001-01'),
        ('018f1995-0007-7000-8000-000000000002'::uuid, 'DrvwEPSDAAA2', 'Docs Episode 002-01'),
        ('018f1995-0007-7000-8000-000000000003'::uuid, 'DrvwEPSDAAA3', 'Docs Episode 001-02')
) AS tr (id, episode_public_id, title)
JOIN episodes e ON e.public_id = tr.episode_public_id
JOIN tenants t ON t.id = e.tenant_id;

INSERT INTO episode_listings (
    episode_id,
    price,
    status,
    scheduled_at,
    review_state,
    tenant_id
)
SELECT e.id, 120, 'scheduled', l.scheduled_at, 'in_review', e.tenant_id
FROM (
    VALUES
        ('DrvwEPSDAAA1', '2099-01-10T03:00:00Z'::timestamptz),
        ('DrvwEPSDAAA2', '2099-01-12T03:00:00Z'),
        ('DrvwEPSDAAA3', '2099-01-17T03:00:00Z')
) AS l (episode_public_id, scheduled_at)
JOIN episodes e ON e.public_id = l.episode_public_id;

INSERT INTO episode_reviews (
    id,
    tenant_id,
    episode_id,
    submitted_by_user_id,
    submitted_at,
    decision,
    decided_by_user_id,
    decided_at,
    comment
)
SELECT
    r.id,
    e.tenant_id,
    e.id,
    editor.id,
    r.submitted_at,
    r.decision,
    CASE WHEN r.decision IS NOT NULL THEN admin.id END,
    r.decided_at,
    r.comment
FROM (
    VALUES
        (
            '018f1995-0008-7000-8000-000000000001'::uuid,
            'DrvwEPSDAAA1',
            '2026-11-02T01:30:00Z'::timestamptz,
            NULL::text,
            NULL::timestamptz,
            NULL::text
        ),
        (
            '018f1995-0008-7000-8000-000000000002',
            'DrvwEPSDAAA2',
            '2026-11-01T05:00:00Z',
            'returned',
            '2026-11-02T02:00:00Z',
            'Page 3 is upside down.'
        ),
        (
            '018f1995-0008-7000-8000-000000000003',
            'DrvwEPSDAAA2',
            '2026-11-02T06:45:00Z',
            NULL,
            NULL,
            NULL
        ),
        (
            '018f1995-0008-7000-8000-000000000004',
            'DrvwEPSDAAA3',
            '2026-11-02T01:40:00Z',
            NULL,
            NULL,
            NULL
        )
) AS r (
    id, episode_public_id, submitted_at, decision, decided_at, comment
)
JOIN episodes e ON e.public_id = r.episode_public_id
JOIN users editor ON editor.public_id = 'DrvwEDTRAAA1'
JOIN users admin ON admin.public_id = 'DwhkADMNAAA1';

COMMIT;
