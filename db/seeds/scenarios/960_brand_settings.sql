-- Scenario: the tenant whose brand the console rewrites
--
-- A logo, an icon, a theme color, and a font stack show on every page of the
-- site they belong to: while a logo is saved, the header's link is named for
-- it rather than for the site. `admin.brand-settings.spec.ts` saves and
-- deletes all of them, so it does so on this tenant, whose site no other suite
-- opens.
--
-- It owns no series. The password hash matches the dev seed (`adminpass`).
-- Constants are in e2e/src/scenarios/brand-settings.ts.
--   tenant BrndTNNTAAA1 (brand.localhost / admin.brand.localhost)
--   admin  BrndADMNAAA1 (brand-admin@example.com)
--
-- ID band: 018f1950-0001-7000-8000-0000000000NN.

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
    '018f1950-0001-7000-8000-000000000001'::uuid,
    'BrndTNNTAAA1',
    'brand.localhost:' || :'tenant_port',
    'admin.brand.localhost:' || :'tenant_port',
    'Brand Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
)
ON CONFLICT (public_id) DO UPDATE
SET domain = EXCLUDED.domain,
    admin_domain = EXCLUDED.admin_domain,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    default_locale = EXCLUDED.default_locale,
    supported_locales = EXCLUDED.supported_locales;

\set seed_tenant BrndTNNTAAA1
\ir ../creator_roles.sql
\ir ../tenant_theme_dark.sql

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
    '018f1950-0001-7000-8000-000000000011'::uuid,
    t.id,
    'BrndADMNAAA1',
    'brand-admin@example.com',
    '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
    'Brand E2E Admin',
    'active',
    NOW()
FROM tenants t
WHERE t.public_id = 'BrndTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status;

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    '018f1950-0001-7000-8000-000000000021'::uuid,
    u.id,
    'tenant_admin',
    u.tenant_id
FROM users u
WHERE u.public_id = 'BrndADMNAAA1'
ON CONFLICT (user_id, role) DO NOTHING;
