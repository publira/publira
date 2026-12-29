-- Scenario: two tenants on the platform's SMTP settings, whose readers share
-- one email address
--
-- `platform.mail-event-settings.spec.ts` reports the mail sent to the reader
-- of one tenant as bounced and expects the reader of the other, who has the
-- same address, to go on being mailed. The report stops the notification mail
-- of an account for good, so no reader another suite waits on a mail to can
-- absorb it.
--
-- Applying it is also how the suite starts over: the tenants are deleted and
-- written again, with the mails sent in them and what the report recorded.
-- Password hashes match the dev seed (`memberpass` / `platformpass`).
-- public_id values are hard-coded in e2e/src/scenarios/platform-mail-events.ts.
--   tenant MevtTNNTAAA1 (bounced.localhost), whose reader's mail bounces
--   tenant MevtTNNTAAA2 (delivered.localhost), whose reader's mail arrives
--   member MevtMMBRAAA1 / MevtMMBRAAA2 (mail-events-reader@example.com)
--   platform user MevtPFUSAAA1 (mail-events-operator@example.com)
--   platform user MevtPFUSAAA2 (mail-events-auditor@example.com)

-- A tenant's audit entries hold its deletion back, so they go first.
DELETE FROM audit_logs
WHERE tenant_id IN (
    SELECT id FROM tenants WHERE public_id IN ('MevtTNNTAAA1', 'MevtTNNTAAA2')
);

DELETE FROM tenants
WHERE public_id IN ('MevtTNNTAAA1', 'MevtTNNTAAA2');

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
        '018f1920-0001-7000-8000-000000000001'::uuid,
        'MevtTNNTAAA1',
        'bounced.localhost:' || :'tenant_port',
        'admin.bounced.localhost:' || :'tenant_port',
        'Bounced Mail Tenant',
        'active',
        'en',
        ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
    ),
    (
        '018f1920-0001-7000-8000-000000000002'::uuid,
        'MevtTNNTAAA2',
        'delivered.localhost:' || :'tenant_port',
        'admin.delivered.localhost:' || :'tenant_port',
        'Delivered Mail Tenant',
        'active',
        'en',
        ARRAY['ja', 'en', 'ko', 'zh-Hans', 'zh-Hant']
    );

\set seed_tenant MevtTNNTAAA1
\ir ../creator_roles.sql
\set seed_tenant MevtTNNTAAA2
\ir ../creator_roles.sql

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
    seed.id,
    t.id,
    seed.public_id,
    'mail-events-reader@example.com',
    '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
    seed.name,
    'active',
    NOW()
FROM (
    VALUES
        (
            '018f1920-0002-7000-8000-000000000001'::uuid,
            'MevtTNNTAAA1',
            'MevtMMBRAAA1',
            'Mail Events E2E Bounced Reader'
        ),
        (
            '018f1920-0002-7000-8000-000000000002'::uuid,
            'MevtTNNTAAA2',
            'MevtMMBRAAA2',
            'Mail Events E2E Delivered Reader'
        )
) AS seed (id, tenant_public_id, public_id, name)
JOIN tenants t ON t.public_id = seed.tenant_public_id;

INSERT INTO platform_users (id, public_id, email, password_hash, name, status)
VALUES
    (
        '018f1920-0003-7000-8000-000000000001'::uuid,
        'MevtPFUSAAA1',
        'mail-events-operator@example.com',
        '$2a$10$iDBugdGIlP5aTi9E4HjDQeea05pSALsDUkIPq1D2ku/2AWUT40r6i',
        'Mail Events E2E Operator',
        'active'
    ),
    (
        '018f1920-0003-7000-8000-000000000002'::uuid,
        'MevtPFUSAAA2',
        'mail-events-auditor@example.com',
        '$2a$10$iDBugdGIlP5aTi9E4HjDQeea05pSALsDUkIPq1D2ku/2AWUT40r6i',
        'Mail Events E2E Auditor',
        'active'
    )
ON CONFLICT (public_id) DO UPDATE
SET email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status;

INSERT INTO platform_user_roles (id, platform_user_id, role)
SELECT seed.id, pu.id, seed.role
FROM (
    VALUES
        ('018f1920-0004-7000-8000-000000000001'::uuid, 'MevtPFUSAAA1', 'platform_operator'),
        ('018f1920-0004-7000-8000-000000000002'::uuid, 'MevtPFUSAAA2', 'platform_auditor')
) AS seed (id, public_id, role)
JOIN platform_users pu ON pu.public_id = seed.public_id
ON CONFLICT (platform_user_id, role) DO NOTHING;
