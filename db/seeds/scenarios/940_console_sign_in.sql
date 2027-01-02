-- Scenario: a tenant whose staff sign in to the console with Google and Microsoft
--
-- `admin.console-sign-in.spec.ts` registers the tenant's console-only Google
-- and Microsoft clients and removes them again, accepts invitations with a
-- Google and a Microsoft account, and links both to the editor below.
-- `admin.mfa-sign-in.spec.ts` signs the admin in with Google while the platform
-- requires a second factor they have not set up. The
-- clients decide what the console's sign-in screen offers, so no tenant
-- another suite signs in on can absorb them.
--
-- Applying it is also how the suite starts over: the tenant is deleted and
-- written again, which takes its clients, the accounts the invitations
-- created, and every linked account with it.
-- Constants are in e2e/src/scenarios/console-sign-in.ts.
--   tenant  CsgnTNNTAAA1 (console-sign-in.localhost /
--           admin.console-sign-in.localhost), whose readers sign in with Google
--   admin   CsgnADMNAAA1 (console-sign-in-admin@example.com), whose Google
--           account was linked for the console
--   editor  CsgnEDTRAAA1 (console-sign-in-editor@example.com), whose Google
--           account was linked on the site

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (SELECT id FROM tenants WHERE public_id = 'CsgnTNNTAAA1');

DELETE FROM tenants
WHERE public_id = 'CsgnTNNTAAA1';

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
    '018f1940-0001-7000-8000-000000000001'::uuid,
    'CsgnTNNTAAA1',
    'console-sign-in.localhost:' || :'tenant_port',
    'admin.console-sign-in.localhost:' || :'tenant_port',
    'Console Sign-in Tenant',
    'active',
    'en',
    ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
);

\set seed_tenant CsgnTNNTAAA1
\ir ../creator_roles.sql

-- The client the tenant's readers sign in with, which the console uses until
-- it has one of its own.
INSERT INTO tenant_google_sign_in_config (tenant_id, enabled, web_client_id)
VALUES (
    '018f1940-0001-7000-8000-000000000001'::uuid,
    true,
    '123456789012-readers.apps.googleusercontent.com'
);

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
    u.id,
    '018f1940-0001-7000-8000-000000000001'::uuid,
    u.public_id,
    u.email,
    '$2a$10$IWG04mPtZmFUnCi7UTCT6uMdMwgBorh/EYQDZdmReiMcqdSpcNT9.',
    u.name,
    'active',
    NOW()
FROM (
    VALUES
        (
            '018f1940-0002-7000-8000-000000000001'::uuid,
            'CsgnADMNAAA1',
            'console-sign-in-admin@example.com',
            'Console Sign-in E2E Admin'
        ),
        (
            '018f1940-0002-7000-8000-000000000002'::uuid,
            'CsgnEDTRAAA1',
            'console-sign-in-editor@example.com',
            'Console Sign-in E2E Editor'
        )
) AS u (id, public_id, email, name);

INSERT INTO tenant_user_roles (id, user_id, role, tenant_id)
SELECT
    r.id,
    u.id,
    r.role,
    u.tenant_id
FROM (
    VALUES
        (
            '018f1940-0003-7000-8000-000000000001'::uuid,
            'CsgnADMNAAA1',
            'tenant_admin'
        ),
        (
            '018f1940-0003-7000-8000-000000000002'::uuid,
            'CsgnEDTRAAA1',
            'tenant_editor'
        )
) AS r (id, public_id, role)
JOIN users u ON u.public_id = r.public_id;

-- The editor's is linked on the site, so `console_linked_at` stays NULL and it
-- does not sign in to the console.
INSERT INTO user_identities (
    id,
    tenant_id,
    user_id,
    provider,
    subject,
    email_at_link,
    console_linked_at
)
SELECT
    i.id,
    u.tenant_id,
    u.id,
    'google',
    i.subject,
    i.email_at_link,
    i.console_linked_at
FROM (
    VALUES
        (
            '018f1940-0004-7000-8000-000000000001'::uuid,
            'CsgnEDTRAAA1',
            'google-console-sign-in-editor',
            'console-sign-in-editor@google.example',
            NULL::timestamptz
        ),
        (
            '018f1940-0004-7000-8000-000000000002'::uuid,
            'CsgnADMNAAA1',
            'google-console-sign-in-admin',
            'console-sign-in-admin@google.example',
            NOW()
        )
) AS i (id, public_id, subject, email_at_link, console_linked_at)
JOIN users u ON u.public_id = i.public_id;
