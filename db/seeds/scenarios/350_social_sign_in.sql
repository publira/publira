-- Scenario: tenants that sign readers in with Apple, Google, and Microsoft
--
-- `storefront.social-sign-in.spec.ts` signs readers in through the sign-in-provider
-- stand-in the E2E stack runs, which signs ID tokens for the client IDs below.
-- Which providers a tenant offers changes its sign-in screen, so no tenant
-- another suite reads can offer them.
--
-- The first tenant offers every provider and holds a member with a password,
-- whose address a Google account links to. The second offers Google and names
-- a terms page, so a first sign-in there asks for consent before the account
-- is created.
--
-- Applying it is also how the suite starts over: the tenants are deleted and
-- written again, which takes the accounts and the links the suite created.
-- public_id values and client IDs are hard-coded in
-- e2e/src/scenarios/social-sign-in.ts.
--   tenant SosnTNNTAAA1 (social.localhost / admin.social.localhost)
--   member SosnMMBRAAA1 (social-member@example.com, memberpass)
--   tenant SosnTNNTAAA2 (social-consent.localhost /
--     admin.social-consent.localhost)

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id IN ('SosnTNNTAAA1', 'SosnTNNTAAA2'));

DELETE FROM tenants
WHERE public_id IN ('SosnTNNTAAA1', 'SosnTNNTAAA2');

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
VALUES
    (
        '018f1050-0001-7000-8000-000000000001'::uuid,
        'SosnTNNTAAA1',
        'social.localhost:' || :'tenant_port',
        'admin.social.localhost:' || :'tenant_port',
        'Social Sign-in Tenant',
        'active',
        'en',
        ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
    ),
    (
        '018f1050-0001-7000-8000-000000000002'::uuid,
        'SosnTNNTAAA2',
        'social-consent.localhost:' || :'tenant_port',
        'admin.social-consent.localhost:' || :'tenant_port',
        'Social Consent Tenant',
        'active',
        'en',
        ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
    );

\set seed_tenant SosnTNNTAAA1
\ir ../creator_roles.sql
\set seed_tenant SosnTNNTAAA2
\ir ../creator_roles.sql

INSERT INTO tenant_google_sign_in_config (tenant_id, enabled, web_client_id)
SELECT t.id, TRUE, '123456789012-e2esocial.apps.googleusercontent.com'
FROM tenants t
WHERE t.public_id IN ('SosnTNNTAAA1', 'SosnTNNTAAA2');

INSERT INTO tenant_microsoft_sign_in_config (tenant_id, enabled, client_id)
SELECT t.id, TRUE, '5f3c1a52-7d0e-4b7a-9c55-2e8f6d1b0a94'
FROM tenants t
WHERE t.public_id = 'SosnTNNTAAA1';

-- The key decrypts to a P-256 private key in PKCS #8 PEM, generated for this
-- seed and registered with no Apple account, and the hint is its fingerprint. It
-- is sealed with the E2E stack's secret encryption key
-- (PUBLIRA_SECRET_ENCRYPTION_KEYS in e2e/scripts/lib.sh) for this tenant.
INSERT INTO tenant_apple_sign_in_config (
    tenant_id,
    enabled,
    services_id,
    team_id,
    key_id,
    private_key_encrypted,
    private_key_hint
)
SELECT
    t.id,
    TRUE,
    'com.example.social.web',
    'ABCDE12345',
    'KEYID12345',
    'enc:v2:e2e:aaMM7jhqvfa21CYd:gxUd88dOyg2g6afk7E7HSI1Q2JuROUY0ZUr0gYF-Zz3T5UO8SvawfJiTXZyxSfujjlAOpsHRH-mK7CNr8biALKj5wYkbVMVCQjIgZCdNDRdGg95zERxsHS_XbWSRhEN7iRf55JjH-NKOBSATDSdIS9CgsqS2jCcydbZ16PL0r9Tm96XNw8H6oJr_HcCLkO_whKvgfsppYDlXoWqFsgXT2G79t2j5VilcNO-W0AhybT-jcgxobJK-3NSM8BtvUA7-mbN35OPP-enYotQjWwO6UXZtlDJiCNjjjHwaQ9IKwyY7cQONvCuIIKMb3ndW3148a52ZkUgnnEw_ixxEfxgJnJE',
    'SHA256:QSyt7sxF0z88MmsVsJr4oO8At9dkF6NCOlF1s6ZrJEc'
FROM tenants t
WHERE t.public_id = 'SosnTNNTAAA1';

-- Password hash matches the dev seed (`memberpass`).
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
    '018f1050-0002-7000-8000-000000000001'::uuid,
    t.id,
    'SosnMMBRAAA1',
    'social-member@example.com',
    '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
    'Social Sign-in E2E Member',
    'active',
    NOW()
FROM tenants t
WHERE t.public_id = 'SosnTNNTAAA1';

INSERT INTO pages (id, tenant_id, slug)
SELECT '018f1050-0003-7000-8000-000000000001'::uuid, t.id, '/terms'
FROM tenants t
WHERE t.public_id = 'SosnTNNTAAA2';

INSERT INTO page_translations (id, page_id, tenant_id, locale, title)
SELECT
    '018f1050-0004-7000-8000-000000000001'::uuid,
    '018f1050-0003-7000-8000-000000000001'::uuid,
    t.id,
    t.default_locale,
    'Terms of service'
FROM tenants t
WHERE t.public_id = 'SosnTNNTAAA2';

INSERT INTO page_versions (
    id,
    page_id,
    translation_id,
    tenant_id,
    version_number,
    content_markdown,
    status,
    published_at
)
SELECT
    '018f1050-0005-7000-8000-000000000001'::uuid,
    pt.page_id,
    pt.id,
    pt.tenant_id,
    1,
    E'## Terms\n\nThe terms of service.',
    'published',
    NOW()
FROM page_translations pt
WHERE pt.id = '018f1050-0004-7000-8000-000000000001'::uuid;

UPDATE page_translations
SET published_version_id = '018f1050-0005-7000-8000-000000000001'::uuid
WHERE id = '018f1050-0004-7000-8000-000000000001'::uuid;

INSERT INTO tenant_config (tenant_id, terms_page_id)
SELECT t.id, '018f1050-0003-7000-8000-000000000001'::uuid
FROM tenants t
WHERE t.public_id = 'SosnTNNTAAA2';
