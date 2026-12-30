-- Audit logs (50 rows)
-- actor: admin@example.com (tenant_admin), the only account of this seed the
-- console admits
-- Assorted actions against series / episode / label / creator, each naming the
-- public_id of a record 010_catalog.sql seeds
-- Rows 7, 16, 25, 32 and 43 fail: the admin mistyped the code that confirms an
-- authenticator. A change to the catalogue is recorded only once it is
-- committed, so no failed row of one exists.
WITH tenant_scope AS (
    SELECT t.id AS tenant_id
    FROM tenants t
    WHERE t.public_id = 'SeedTNNTAAA1'
),
admin_user AS (
    SELECT u.id AS user_id
    FROM users u
    WHERE u.public_id = 'SeedADMNAAA1'
),
audit_data(n, action, target_type, target_id) AS (
    VALUES
        (1,  'series_created',      'series',  'SeedSERSAAA1'),
        (2,  'series_updated',      'series',  'SeedSERSAAA1'),
        (3,  'series_created',      'series',  'SeedSERSAAA2'),
        (4,  'episode_created',     'episode', 'SeedEPSDAAA1'),
        (5,  'episode_created',     'episode', 'SeedEPSDAAA2'),
        (6,  'episode_updated',     'episode', 'SeedEPSDAAA2'),
        (7,  'admin_mfa_enrolled',  'user',    'SeedADMNAAA1'),
        (8,  'episode_created',     'episode', 'SeedEPSDAAA3'),
        (9,  'label_created',       'label',   'SeedLABLAAA1'),
        (10, 'label_updated',       'label',   'SeedLABLAAA1'),
        (11, 'creator_created',     'creator', 'SeedCRTRAAA1'),
        (12, 'creator_updated',     'creator', 'SeedCRTRAAA1'),
        (13, 'series_created',      'series',  'SeedSERSAAA3'),
        (14, 'episode_created',     'episode', 'SeedEPSDAAA4'),
        (15, 'episode_updated',     'episode', 'SeedEPSDAAA4'),
        (16, 'admin_mfa_enrolled',  'user',    'SeedADMNAAA1'),
        (17, 'series_created',      'series',  'SeedSERSAAA4'),
        (18, 'episode_created',     'episode', 'SeedEPSDAAA5'),
        (19, 'label_created',       'label',   'SeedLABLAAA2'),
        (20, 'creator_created',     'creator', 'SeedCRTRAAA2'),
        (21, 'series_updated',      'series',  'SeedSERSAAA4'),
        (22, 'episode_created',     'episode', 'SeedEPSDAAA6'),
        (23, 'episode_updated',     'episode', 'SeedEPSDAAA6'),
        (24, 'series_created',      'series',  'SeedSERSAAA5'),
        (25, 'admin_mfa_enrolled',  'user',    'SeedADMNAAA1'),
        (26, 'series_updated',      'series',  'SeedSERSAAA5'),
        (27, 'episode_created',     'episode', 'SeedEPSDAAA7'),
        (28, 'label_updated',       'label',   'SeedLABLAAA2'),
        (29, 'series_created',      'series',  'SeedSERSAAA6'),
        (30, 'episode_updated',     'episode', 'SeedEPSDAAA7'),
        (31, 'episode_created',     'episode', 'SeedEPSDAAA8'),
        (32, 'admin_mfa_enrolled',  'user',    'SeedADMNAAA1'),
        (33, 'creator_created',     'creator', 'SeedCRTRAAA3'),
        (34, 'series_created',      'series',  'SeedSERSAAA7'),
        (35, 'label_created',       'label',   'SeedLABLAAA3'),
        (36, 'episode_created',     'episode', 'SeedEPSDAAA9'),
        (37, 'series_updated',      'series',  'SeedSERSAAA7'),
        (38, 'episode_updated',     'episode', 'SeedEPSDAAA9'),
        (39, 'creator_updated',     'creator', 'SeedCRTRAAA3'),
        (40, 'series_created',      'series',  'SeedSERSAAA8'),
        (41, 'episode_created',     'episode', 'SeedEPSDAA1A'),
        (42, 'label_updated',       'label',   'SeedLABLAAA3'),
        (43, 'admin_mfa_enrolled',  'user',    'SeedADMNAAA1'),
        (44, 'episode_created',     'episode', 'SeedEPSDAA11'),
        (45, 'series_created',      'series',  'SeedSERSAAA9'),
        (46, 'episode_updated',     'episode', 'SeedEPSDAA11'),
        (47, 'creator_created',     'creator', 'SeedCRTRAAA4'),
        (48, 'series_updated',      'series',  'SeedSERSAAA9'),
        (49, 'label_created',       'label',   'SeedLABLAAA4'),
        (50, 'episode_created',     'episode', 'SeedEPSDAA12')
)
INSERT INTO audit_logs (
    id,
    tenant_id,
    actor_user_id,
    actor_role,
    action,
    target_type,
    target_id,
    outcome,
    reason,
    client_ip,
    created_at
)
SELECT
    (
        '018f0e74-'
        || LPAD(TO_HEX(ad.n), 4, '0')
        || '-7000-8000-'
        || LPAD(TO_HEX(ad.n), 12, '0')
    )::uuid,
    ts.tenant_id,
    au.user_id,
    'tenant_admin',
    ad.action,
    ad.target_type,
    ad.target_id,
    CASE WHEN ad.action = 'admin_mfa_enrolled' THEN 'failure' ELSE 'success' END,
    CASE WHEN ad.action = 'admin_mfa_enrolled' THEN 'invalid_code' END,
    FORMAT('192.168.1.%s', (ad.n % 10) + 1),
    NOW() - make_interval(
        days  => 30 - ((ad.n - 1) / 2),
        hours => (ad.n * 3) % 24,
        mins  => (ad.n * 7) % 60
    )
FROM audit_data ad
CROSS JOIN tenant_scope ts
CROSS JOIN admin_user au
ON CONFLICT (id) DO UPDATE
SET actor_user_id = EXCLUDED.actor_user_id,
    actor_role    = EXCLUDED.actor_role,
    action        = EXCLUDED.action,
    target_type   = EXCLUDED.target_type,
    target_id     = EXCLUDED.target_id,
    outcome       = EXCLUDED.outcome,
    reason        = EXCLUDED.reason,
    client_ip     = EXCLUDED.client_ip,
    created_at    = EXCLUDED.created_at;
