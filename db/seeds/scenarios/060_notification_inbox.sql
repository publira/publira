-- Scenario: a tenant whose notification inboxes only the bell specs fill
--
-- The bell's accessible name carries the unread count, and publishing an
-- episode fans a notification out to every admin of that episode's tenant and
-- to the readers who follow it. A spec that asserts what the bell counts
-- cannot share a tenant with the publish flow: `admin.publish-flow` publishes
-- into the dev seed tenant while `storefront.notifications` / `admin.notifications`
-- are reading the same accounts' inboxes.
--
-- This tenant owns no series, so no other spec in the suite delivers a
-- notification into it, and the two bell specs file and clear their own, each
-- on its own account. This file leaves the inboxes alone: the two specs run
-- beside each other, and either applies it while the other may be reading.
-- Password hashes match the dev seed (`adminpass` / `memberpass`). public_id
-- values are hard-coded in e2e/src/scenarios/notification-inbox.ts.
--   tenant NtfyTNNTAAA1 (notify.localhost / admin.notify.localhost)
--   admin  NtfyADMNAAA1
--   member NtfyMMBRAAA1

WITH tenant_seed AS (
    SELECT '018f0f20-0001-7000-8000-000000000001'::uuid AS id
)
INSERT INTO tenants (id, public_id, domain, admin_domain, name, status, default_locale, supported_locales)
SELECT
    ts.id,
    'NtfyTNNTAAA1',
    'notify.localhost:' || :'tenant_port',
    'admin.notify.localhost:' || :'tenant_port',
    'Notify Tenant',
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

\set seed_tenant NtfyTNNTAAA1
\ir ../creator_roles.sql

WITH admin_user_seed AS (
    SELECT '018f0f21-0001-7000-8000-000000000001'::uuid AS id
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
    aus.id,
    t.id,
    'NtfyADMNAAA1',
    'notify-admin@example.com',
    '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
    'Notify E2E Admin',
    'active',
    NOW()
FROM admin_user_seed aus
JOIN tenants t ON t.public_id = 'NtfyTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status;

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f0f22-0001-7000-8000-000000000001'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'NtfyADMNAAA1'
ON CONFLICT (user_id, role) DO NOTHING;

WITH member_user_seed AS (
    SELECT '018f0f23-0001-7000-8000-000000000001'::uuid AS id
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
    mus.id,
    t.id,
    'NtfyMMBRAAA1',
    'notify-member@example.com',
    '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
    'Notify E2E Member',
    'active',
    NOW()
FROM member_user_seed mus
JOIN tenants t ON t.public_id = 'NtfyTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status;
