-- Scenario: web-admin reporting screens (audit log and read-through)
--
-- Rows for the two read-only console screens, in shapes an E2E assertion can
-- count exactly (`e2e/tests/admin.reporting.spec.ts`). Constants are in
-- e2e/src/scenarios/admin-reporting.ts.
--
-- Audit log, development seed tenant (`localhost`): 45 entries dated
-- 2026-01-05 .. 2026-01-13, five per calendar day at 03:00 UTC plus one minute
-- per row, so a `from` / `to` filter bounding January 2026 isolates them from
-- the development seed's entries (dated relative to seed time) and from what
-- the parallel specs write while the suite runs. 03:00 UTC is the same calendar
-- day in every tenant time zone, so the filter reads them as the day named
-- here. NNN, the row's number, is also the order they list in, newest first.
--   made     by admin@example.com, 40 rows: `target_id` is `rpt-audit-NNN`, and
--            the action cycles series_created, episode_created, label_updated,
--            creator_updated, series_updated (n % 5 = 1, 2, 3, 4, 0), so
--            `label_updated` selects eight rows
--   refused  to auth-editor@example.com (public_id ScenEDTRAAA1, a
--            tenant_editor seeded by 040_auth_e2e.sql), five rows (n = 8, 17,
--            26, 35, 44): the editor mistyped the code that confirms an
--            authenticator, which the log files under the editor's own account
--
-- Audit log, Boundary Tenant (`other.localhost`, 010_multi_tenant.sql): three
-- entries its tenant admin, boundary-admin@example.com (public_id
-- BndrADMNAAA1, seeded by that file), made on 2026-01-10 (`rpt-boundary-NNN`).
-- The development seed tenant's console must never list them.
--
-- Read-through, development seed tenant: content_daily_stats rows for the
-- first 25 seed episodes, dated relative to the tenant's own calendar day this
-- file is applied on, because the report's window is the 28 tenant days ending
-- yesterday and the rows have to fall inside it whenever the suite runs. Dates
-- near a window edge are avoided so a local midnight between applying and
-- asserting moves nothing:
--   day -2    every episode: `Seed Episode 001-01` 30 / 60, the next 22 an odd
--             completion count from 45 down to 3 with twice as many member
--             views, `Seed Episode 003-04` 0 / 40, `Seed Episode 003-05` 40 / 40
--   day -15   `Seed Episode 001-01` again, 30 / 60, so its row is a sum
--   day +1    `Seed Episode 001-01` 1000 / 1000 — after the window, not counted
--   day -40   `Seed Episode 001-01` 1000 / 1000 — before the window, not counted
--   day -2    Boundary Tenant's `Boundary Episode 001-01` 777 / 777 — another
--             tenant, not counted here, and the one row that tenant's own
--             report counts, two of its Asia/Tokyo days back
-- Inside the window that is 628 completions over 1256 member views, a 50.0%
-- rate, across 25 episodes: a first page of 20 and a second of 5, with no two
-- episodes sharing a completion count.

-- Audit log: development seed tenant.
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
editor_user AS (
    SELECT u.id AS user_id, u.public_id
    FROM users u
    WHERE u.public_id = 'ScenEDTRAAA1'
),
audit_seed AS (
    SELECT
        gs.n,
        (
            '018f0f50-'
            || LPAD(TO_HEX(gs.n), 4, '0')
            || '-7000-8000-'
            || LPAD(TO_HEX(gs.n), 12, '0')
        )::uuid AS id,
        (gs.n % 9 = 8) AS refused,
        CASE gs.n % 5
            WHEN 1 THEN 'series_created'
            WHEN 2 THEN 'episode_created'
            WHEN 3 THEN 'label_updated'
            WHEN 4 THEN 'creator_updated'
            ELSE 'series_updated'
        END AS action,
        CASE gs.n % 5
            WHEN 1 THEN 'series'
            WHEN 2 THEN 'episode'
            WHEN 3 THEN 'label'
            WHEN 4 THEN 'creator'
            ELSE 'series'
        END AS target_type,
        (
            TIMESTAMPTZ '2026-01-05 03:00:00+00'
            + make_interval(days => (gs.n - 1) / 5, mins => (gs.n - 1) % 5)
        ) AS created_at
    FROM GENERATE_SERIES(1, 45) AS gs(n)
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
    a.id,
    ts.tenant_id,
    CASE WHEN a.refused THEN eu.user_id ELSE au.user_id END,
    CASE WHEN a.refused THEN 'tenant_editor' ELSE 'tenant_admin' END,
    CASE WHEN a.refused THEN 'admin_mfa_enrolled' ELSE a.action END,
    CASE WHEN a.refused THEN 'user' ELSE a.target_type END,
    CASE
        WHEN a.refused THEN eu.public_id
        ELSE FORMAT('rpt-audit-%s', LPAD(a.n::text, 3, '0'))
    END,
    CASE WHEN a.refused THEN 'failure' ELSE 'success' END,
    CASE WHEN a.refused THEN 'invalid_code' END,
    '192.0.2.10',
    a.created_at
FROM audit_seed a
CROSS JOIN tenant_scope ts
CROSS JOIN admin_user au
CROSS JOIN editor_user eu
ON CONFLICT (id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    actor_user_id = EXCLUDED.actor_user_id,
    actor_role = EXCLUDED.actor_role,
    action = EXCLUDED.action,
    target_type = EXCLUDED.target_type,
    target_id = EXCLUDED.target_id,
    outcome = EXCLUDED.outcome,
    reason = EXCLUDED.reason,
    client_ip = EXCLUDED.client_ip,
    created_at = EXCLUDED.created_at;

-- Audit log: Boundary Tenant.
WITH audit_seed AS (
    SELECT
        gs.n,
        (
            '018f0f53-'
            || LPAD(TO_HEX(gs.n), 4, '0')
            || '-7000-8000-'
            || LPAD(TO_HEX(gs.n), 12, '0')
        )::uuid AS id,
        (
            TIMESTAMPTZ '2026-01-10 03:10:00+00'
            + make_interval(mins => gs.n)
        ) AS created_at
    FROM GENERATE_SERIES(1, 3) AS gs(n)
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
    client_ip,
    created_at
)
SELECT
    a.id,
    u.tenant_id,
    u.id,
    'tenant_admin',
    'series_created',
    'series',
    FORMAT('rpt-boundary-%s', LPAD(a.n::text, 3, '0')),
    'success',
    '192.0.2.20',
    a.created_at
FROM audit_seed a
CROSS JOIN users u
WHERE u.public_id = 'BndrADMNAAA1'
ON CONFLICT (id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    actor_user_id = EXCLUDED.actor_user_id,
    actor_role = EXCLUDED.actor_role,
    action = EXCLUDED.action,
    target_type = EXCLUDED.target_type,
    target_id = EXCLUDED.target_id,
    outcome = EXCLUDED.outcome,
    client_ip = EXCLUDED.client_ip,
    created_at = EXCLUDED.created_at;

-- Read-through. The dates move with the day the file is applied on, taken in
-- each tenant's own time zone because that is the day the aggregate files a
-- row under. The zone is trimmed the way tenanttz.Resolve trims it, so a
-- stored value with surrounding spaces — which the not-blank CHECK still
-- admits — dates these rows on the same day the aggregate would.
--
-- (tenant_id, stat_date, entity_type, entity_id) is unique, so a row re-dated
-- by a later apply could land on the date another of these rows still holds.
-- Removing this scenario's rows first keeps the apply idempotent on any day.
DELETE FROM content_daily_stats
WHERE id >= '018f0f54-0000-7000-8000-000000000000'::uuid
  AND id <= '018f0f54-ffff-7000-8000-ffffffffffff'::uuid;

WITH seed_episode AS (
    -- Seed episode by sequence number (db/seeds/dev/010_catalog.sql).
    SELECT
        gs.n,
        (
            '018f0e73-'
            || LPAD(TO_HEX(gs.n), 4, '0')
            || '-7000-8000-'
            || LPAD(TO_HEX(gs.n), 12, '0')
        )::uuid AS episode_id
    FROM GENERATE_SERIES(1, 25) AS gs(n)
),
in_window AS (
    SELECT
        se.n,
        se.episode_id,
        CASE
            WHEN se.n = 1 THEN 30
            WHEN se.n = 24 THEN 0
            WHEN se.n = 25 THEN 40
            ELSE 2 * (24 - se.n) + 1
        END AS complete_count,
        CASE
            WHEN se.n = 1 THEN 60
            WHEN se.n = 24 THEN 40
            WHEN se.n = 25 THEN 40
            ELSE 2 * (2 * (24 - se.n) + 1)
        END AS member_view_count
    FROM seed_episode se
),
stats_seed (n, tenant_public_id, episode_id, day_offset, complete_count, member_view_count) AS (
    SELECT iw.n, 'SeedTNNTAAA1', iw.episode_id, -2, iw.complete_count, iw.member_view_count
    FROM in_window iw
    UNION ALL
    SELECT 26, 'SeedTNNTAAA1', se.episode_id, -15, 30, 60
    FROM seed_episode se
    WHERE se.n = 1
    UNION ALL
    SELECT 27, 'SeedTNNTAAA1', se.episode_id, 1, 1000, 1000
    FROM seed_episode se
    WHERE se.n = 1
    UNION ALL
    SELECT 28, 'SeedTNNTAAA1', se.episode_id, -40, 1000, 1000
    FROM seed_episode se
    WHERE se.n = 1
    UNION ALL
    SELECT 29, 'BndrTNNTAAA1', e.id, -2, 777, 777
    FROM episodes e
    WHERE e.public_id = 'BndrEPSDAAA1'
)
INSERT INTO content_daily_stats (
    id,
    tenant_id,
    stat_date,
    entity_type,
    entity_id,
    view_count,
    unique_viewer_count,
    member_view_count,
    purchase_count,
    complete_count,
    rating_count,
    rating_sum,
    favorite_count
)
SELECT
    (
        '018f0f54-'
        || LPAD(TO_HEX(ss.n), 4, '0')
        || '-7000-8000-'
        || LPAD(TO_HEX(ss.n), 12, '0')
    )::uuid,
    t.id,
    (NOW() AT TIME ZONE BTRIM(t.timezone))::date + ss.day_offset,
    'episode',
    ss.episode_id,
    ss.member_view_count,
    ss.member_view_count,
    ss.member_view_count,
    0,
    ss.complete_count,
    0,
    0,
    0
FROM stats_seed ss
JOIN tenants t ON t.public_id = ss.tenant_public_id;
