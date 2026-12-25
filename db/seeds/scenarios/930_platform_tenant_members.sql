-- Scenario: an Auditor for the Platform Console tenant members E2E
--
-- `platform.tenant-members.spec.ts` has this operator open a tenant's Members
-- screen, and send the changes the screen does not offer an Auditor. It is an
-- account of its own so that no other suite's sign-ins share it. The tenants
-- are the ones the spec creates.
--
-- Password hash matches the dev seed (`platformpass`). Constants are in
-- e2e/src/scenarios/platform-tenant-members.ts.
--   platform user PmbrPFUSAAA1 (members-auditor@example.com)

INSERT INTO platform_users (id, public_id, email, password_hash, name, status)
VALUES (
    '018f1930-0001-7000-8000-000000000001'::uuid,
    'PmbrPFUSAAA1',
    'members-auditor@example.com',
    '$2a$10$iDBugdGIlP5aTi9E4HjDQeea05pSALsDUkIPq1D2ku/2AWUT40r6i',
    'Members E2E Auditor',
    'active'
)
ON CONFLICT (public_id) DO UPDATE
SET email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status;

INSERT INTO platform_user_roles (id, platform_user_id, role)
SELECT
    '018f1930-0002-7000-8000-000000000001'::uuid,
    pu.id,
    'platform_auditor'
FROM platform_users pu
WHERE pu.public_id = 'PmbrPFUSAAA1'
ON CONFLICT (platform_user_id, role) DO NOTHING;
