-- Scenario: a series sold by the episode, by the volume, and as a whole
--
-- `storefront.checkout.spec.ts` takes the tenant's payments through the E2E
-- stack's Stripe stand-in from the console, which is what lets the site sell
-- at all, then has its readers buy through Checkout: one rents the first
-- episode and another buys it at the gate, a third buys the volume holding
-- episodes 2 and 3 from the series page, a fourth buys every episode at the
-- series' bundle discount, after the admin changes that discount on the
-- series form, and a fifth buys episode 4 at the campaign price open on it.
-- The admin then issues a promotion code from the console, which a sixth
-- reader applies at episode 1's gate and buys it with, and a seventh enters a
-- code the tenant does not hold, then the code a neighbouring tenant holds.
-- Before any of it, one more reader leaves episode 1's checkout page with
-- nothing bought. Episode 1 credits an Author, so the open
-- month's royalties show what the code's sale is paid on. Another reader, who
-- already holds episode 1 and tipped its Author, tips again. Last, the admin
-- adds PAY.JP beside Stripe, and one more reader chooses Stripe at episode 2's
-- gate and is sent to its checkout. Then the tenant's Stripe endpoint is
-- replaced by one of an API version the install does not read, and a last
-- reader's payment through it opens nothing. The documentation's shots of a
-- tip, and of that choice, are taken here too.
-- The payment settings decide whether the storefront sells anything, so no
-- tenant another suite reads can absorb them.
--
-- Applying it is also how the suite starts over: the tenant is deleted and
-- written again, which takes its payment settings and every sale with it, so
-- the readers hold nothing again. Sales, the bundles they paid for, the views
-- the readers' reading recorded, the volumes, and the catalog restrict the
-- deletes that would reach them from the tenant, so they go first. It is one
-- transaction, because the documentation's screenshots apply it again while
-- the Platform Console's tenant counts may be photographed, and no read may
-- find the two tenants gone.
-- public_id values are hard-coded in e2e/src/scenarios/episode-rentals.ts.
--   tenant   RentTNNTAAA1 (rentals.localhost / admin.rentals.localhost)
--   admin    RentADMNAAA1 (rentals-admin@example.com)
--   readers  RentMMBRAAA1 (Rental Renter), RentMMBRAAA2 (Rental Buyer),
--            RentMMBRAAA3 (Volume Buyer), RentMMBRAAA4 (Remainder Buyer),
--            RentMMBRAAA5 (Campaign Buyer), RentMMBRAAA6 (Code Buyer),
--            RentMMBRAAA7 (Code Mistyper),
--            RentMMBRAAA8 (Volume Code Buyer),
--            RentMMBRAAA9 (Rental Tipper), who holds episode 1 and gave a tip
--            of 300 yen on it, RentMMBRAABA (Provider Chooser),
--            RentMMBRAABB (Refused Buyer), RentMMBRAABC (Checkout Leaver)
--   creator  RentCRTRAAA1 (Mina Ito), credited on episode 1
--   label    RentLABLAAA1, which the series form needs to save the series
--   series   RentSERSAAA1, 10% off the rest of it in one checkout
--   episodes RentEPSDAAA1 (300 yen, or 100 for 48 hours),
--            RentEPSDAAA2 to RentEPSDAAA4 (200 yen each), RentEPSDAAA4 at
--            150 until 2036-03-30T15:00:00Z (campaign RentCMPNAAA1)
--   volume   RentVLMEAAA1, episodes 2 and 3 for 350 yen
--   tips     on, in amounts of 100, 300, and 1,000 yen
--   neighbour RentTNNTAAA2 (Rentals Neighbour Tenant), which holds the code
--            NEIGHBOUR50, 50% off its whole catalog, and nothing else

BEGIN;

DELETE FROM promotion_code_redemptions
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM promotion_code_holds
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id IN ('RentTNNTAAA1', 'RentTNNTAAA2'));

DELETE FROM promotion_codes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA2');

DELETE FROM tenants
WHERE public_id = 'RentTNNTAAA2';

DELETE FROM purchases
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM promotion_codes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM series_bundles
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM volumes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM content_events
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM episode_image_variants
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM episode_images
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM episodes
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM series
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'RentTNNTAAA1');

DELETE FROM tenants
WHERE public_id = 'RentTNNTAAA1';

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
    '018f1100-0001-7000-8000-000000000001'::uuid,
    'RentTNNTAAA1',
    'rentals.localhost:' || :'tenant_port',
    'admin.rentals.localhost:' || :'tenant_port',
    'Rentals Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
);

\set seed_tenant RentTNNTAAA1
\ir ../creator_roles.sql

-- What a tip is offered in, once the payments the suite takes let the site
-- take one.
INSERT INTO tenant_config (tenant_id, tips_enabled, tip_amounts)
SELECT t.id, true, ARRAY[100, 300, 1000]
FROM tenants t
WHERE t.public_id = 'RentTNNTAAA1';

-- The admin and the nine readers. The password hash is the same as
-- `adminpass` for the admin and `memberpass` for the readers.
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
            '018f1100-0002-7000-8000-000000000001'::uuid,
            'RentADMNAAA1',
            'rentals-admin@example.com',
            '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
            'Rentals E2E Admin'
        ),
        (
            '018f1100-0002-7000-8000-000000000002'::uuid,
            'RentMMBRAAA1',
            'rental-renter@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Rental Renter'
        ),
        (
            '018f1100-0002-7000-8000-000000000003'::uuid,
            'RentMMBRAAA2',
            'rental-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Rental Buyer'
        ),
        (
            '018f1100-0002-7000-8000-000000000004'::uuid,
            'RentMMBRAAA3',
            'volume-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Volume Buyer'
        ),
        (
            '018f1100-0002-7000-8000-000000000005'::uuid,
            'RentMMBRAAA4',
            'remainder-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Remainder Buyer'
        ),
        (
            '018f1100-0002-7000-8000-000000000006'::uuid,
            'RentMMBRAAA5',
            'campaign-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Campaign Buyer'
        ),
        (
            '018f1100-0002-7000-8000-000000000007'::uuid,
            'RentMMBRAAA6',
            'code-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Code Buyer'
        ),
        (
            '018f1100-0002-7000-8000-000000000008'::uuid,
            'RentMMBRAAA7',
            'code-mistyper@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Code Mistyper'
        ),
        (
            '018f1100-0002-7000-8000-000000000009'::uuid,
            'RentMMBRAAA8',
            'volume-code-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Volume Code Buyer'
        ),
        (
            '018f1100-0002-7000-8000-00000000000a'::uuid,
            'RentMMBRAAA9',
            'rental-tipper@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Rental Tipper'
        ),
        (
            '018f1100-0002-7000-8000-00000000000b'::uuid,
            'RentMMBRAABA',
            'provider-chooser@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Provider Chooser'
        ),
        (
            '018f1100-0002-7000-8000-00000000000c'::uuid,
            'RentMMBRAABB',
            'refused-buyer@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Refused Buyer'
        ),
        (
            '018f1100-0002-7000-8000-00000000000d'::uuid,
            'RentMMBRAABC',
            'checkout-leaver@example.com',
            '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
            'Checkout Leaver'
        )
) AS u(id, public_id, email, password_hash, name)
WHERE t.public_id = 'RentTNNTAAA1';

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1100-0003-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'RentADMNAAA1';

INSERT INTO labels (id, tenant_id, public_id, name)
SELECT
    '018f1100-000b-7000-8000-000000000001'::uuid,
    t.id,
    'RentLABLAAA1',
    'Rental Label'
FROM tenants t
WHERE t.public_id = 'RentTNNTAAA1';

INSERT INTO series (id, tenant_id, label_id, public_id, is_published, published_at)
SELECT
    '018f1100-0004-7000-8000-000000000001'::uuid,
    t.id,
    '018f1100-000b-7000-8000-000000000001'::uuid,
    'RentSERSAAA1',
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM tenants t
WHERE t.public_id = 'RentTNNTAAA1';

INSERT INTO series_translations (id, series_id, tenant_id, locale, title, synopsis)
SELECT
    '018f1100-0005-7000-8000-000000000001'::uuid,
    s.id,
    s.tenant_id,
    t.default_locale,
    'Rental Series 001',
    'A series sold by the episode, by the volume, and as a whole.'
FROM series s
JOIN tenants t ON t.id = s.tenant_id
WHERE s.public_id = 'RentSERSAAA1';

-- What a checkout of the rest of the series takes off the sum of its
-- episodes' prices.
INSERT INTO series_listings (series_id, bundle_discount_percent, tenant_id)
SELECT s.id, 10, s.tenant_id
FROM series s
WHERE s.public_id = 'RentSERSAAA1';

INSERT INTO episodes (id, series_id, public_id, order_index, tenant_id)
SELECT
    ('018f1100-0006-7000-8000-' || lpad(episode_number::text, 12, '0'))::uuid,
    s.id,
    'RentEPSDAAA' || episode_number,
    episode_number,
    s.tenant_id
FROM series s
CROSS JOIN generate_series(1, 4) AS episode_number
WHERE s.public_id = 'RentSERSAAA1';

INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title)
SELECT
    ('018f1100-0007-7000-8000-' || lpad(e.order_index::text, 12, '0'))::uuid,
    e.id,
    e.tenant_id,
    t.default_locale,
    'Rental Episode 001-' || lpad(e.order_index::text, 2, '0')
FROM episodes e
JOIN tenants t ON t.id = e.tenant_id
WHERE t.public_id = 'RentTNNTAAA1';

-- The permanent copy for 300 yen, which opens the episode for good, and the
-- rental for 100, which opens it for 48 hours.
INSERT INTO episode_listings (
    episode_id,
    price,
    rental_price,
    rental_period_hours,
    status,
    published_at,
    tenant_id
)
SELECT
    e.id,
    300,
    100,
    48,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id = 'RentEPSDAAA1';

-- Episode 1 credits an Author with half of each sale, so the open month's
-- royalties have a line for it.
INSERT INTO creators (id, tenant_id, public_id, name, profile_text)
SELECT
    '018f1100-000c-7000-8000-000000000001'::uuid,
    t.id,
    'RentCRTRAAA1',
    'Mina Ito',
    ''
FROM tenants t
WHERE t.public_id = 'RentTNNTAAA1';

INSERT INTO episode_creators (
    tenant_id,
    episode_id,
    creator_id,
    role_id,
    display_order,
    source,
    share_bps
)
SELECT
    e.tenant_id,
    e.id,
    '018f1100-000c-7000-8000-000000000001'::uuid,
    r.id,
    1,
    'episode',
    5000
FROM episodes e
JOIN creator_roles r ON r.tenant_id = e.tenant_id AND r.name = 'Artist'
WHERE e.public_id = 'RentEPSDAAA1';

-- The later episodes are sold only to keep, for 200 yen each.
INSERT INTO episode_listings (
    episode_id,
    price,
    status,
    published_at,
    tenant_id
)
SELECT
    e.id,
    200,
    'published',
    '2026-01-01T00:00:00Z'::timestamptz,
    e.tenant_id
FROM episodes e
WHERE e.public_id IN ('RentEPSDAAA2', 'RentEPSDAAA3', 'RentEPSDAAA4');

-- Episode 4 sells for 150 yen instead of its 200 under a campaign that began
-- with the series and ends at a fixed instant, so the end the storefront
-- writes is the same on every run.
INSERT INTO episode_campaign_prices (
    id,
    tenant_id,
    public_id,
    episode_id,
    price,
    starts_at,
    ends_at
)
SELECT
    '018f1100-000b-7000-8000-000000000001'::uuid,
    e.tenant_id,
    'RentCMPNAAA1',
    e.id,
    150,
    '2026-01-01T00:00:00Z'::timestamptz,
    '2036-03-30T15:00:00Z'::timestamptz
FROM episodes e
WHERE e.public_id = 'RentEPSDAAA4';

-- Episodes 2 and 3 together for 350 yen, 50 less than buying them one by one.
INSERT INTO volumes (
    id,
    tenant_id,
    public_id,
    series_id,
    title,
    order_index,
    price,
    is_published,
    published_at
)
SELECT
    '018f1100-000a-7000-8000-000000000001'::uuid,
    s.tenant_id,
    'RentVLMEAAA1',
    s.id,
    'Rental Volume 1',
    1,
    350,
    true,
    '2026-01-01T00:00:00Z'::timestamptz
FROM series s
WHERE s.public_id = 'RentSERSAAA1';

INSERT INTO volume_episodes (tenant_id, volume_id, episode_id, "position")
SELECT
    e.tenant_id,
    '018f1100-000a-7000-8000-000000000001'::uuid,
    e.id,
    e.order_index - 2
FROM episodes e
WHERE e.public_id IN ('RentEPSDAAA2', 'RentEPSDAAA3');

-- Three pages of each episode, so the viewer has something to draw for a
-- reader the checkout opened it to. The objects are uploaded by
-- `e2e/scripts/upload-episode-pages.sh`, which reads these object keys back
-- out of the database, so the two cannot drift apart.
INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
SELECT
    ('018f1100-0008-7000-8000-' || lpad((e.order_index * 100 + page_number)::text, 12, '0'))::uuid,
    e.tenant_id,
    e.id,
    page_number
FROM episodes e
JOIN tenants t ON t.id = e.tenant_id
CROSS JOIN generate_series(1, 3) AS page_number
WHERE t.public_id = 'RentTNNTAAA1';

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
    ('018f1100-0009-7000-8000-' || lpad((e.order_index * 100 + page_number)::text, 12, '0'))::uuid,
    e.tenant_id,
    ('018f1100-0008-7000-8000-' || lpad((e.order_index * 100 + page_number)::text, 12, '0'))::uuid,
    'original',
    's3',
    'tenants/RentTNNTAAA1/episodes/'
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
JOIN tenants t ON t.id = e.tenant_id
CROSS JOIN generate_series(1, 3) AS page_number
WHERE t.public_id = 'RentTNNTAAA1';

\ir ../episode_creators.sql

-- The tipper's copy of episode 1, which opens it to them, and the tip they
-- gave on it, at instants that stay the same in the documentation's shots.
-- Both were paid through a Stripe checkout of their own, as the suite's
-- purchases and tips are.
INSERT INTO purchases (
    id,
    user_id,
    episode_id,
    kind,
    price_at_purchase,
    currency,
    purchased_at,
    tenant_id,
    provider,
    provider_checkout_id,
    provider_payment_id
)
SELECT
    p.id,
    u.id,
    e.id,
    p.kind,
    p.price,
    'JPY',
    p.purchased_at,
    e.tenant_id,
    'stripe',
    p.checkout_id,
    p.payment_id
FROM episodes e
JOIN users u ON u.tenant_id = e.tenant_id AND u.public_id = 'RentMMBRAAA9'
CROSS JOIN (
    VALUES
        (
            '018f1100-000d-7000-8000-000000000001'::uuid,
            'purchase',
            300,
            '2026-02-01T09:00:00Z'::timestamptz,
            'cs_rentals_e2e_1',
            'pi_rentals_e2e_1'
        ),
        (
            '018f1100-000d-7000-8000-000000000002'::uuid,
            'tip',
            300,
            '2026-02-01T09:30:00Z'::timestamptz,
            'cs_rentals_e2e_2',
            'pi_rentals_e2e_2'
        )
) AS p(id, kind, price, purchased_at, checkout_id, payment_id)
WHERE e.public_id = 'RentEPSDAAA1';

-- A neighbouring tenant that holds a code of its own, which a reader of this
-- one enters at its gate: a code is the tenant's that issued it, so the gate
-- refuses it as it refuses one nobody issued. Nobody visits the neighbour, so
-- it has no host an alias routes, and nothing but the code.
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
    '018f1100-0001-7000-8000-000000000002'::uuid,
    'RentTNNTAAA2',
    'neighbour.rentals.localhost:' || :'tenant_port',
    'admin.neighbour.rentals.localhost:' || :'tenant_port',
    'Rentals Neighbour Tenant',
    'active',
    'en',
    ARRAY['en']
);

\set seed_tenant RentTNNTAAA2
\ir ../creator_roles.sql

INSERT INTO promotion_codes (
    id,
    tenant_id,
    code,
    discount_kind,
    discount_value,
    target_kind
)
VALUES (
    '018f1100-0010-7000-8000-000000000001'::uuid,
    '018f1100-0001-7000-8000-000000000002'::uuid,
    'NEIGHBOUR50',
    'percent',
    50,
    'catalog'
);

COMMIT;
