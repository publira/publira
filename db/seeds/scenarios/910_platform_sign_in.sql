-- Scenario: a platform operator whose sign-in methods the Platform Console
-- sign-in E2E may change
--
-- `platform.sign-in.spec.ts` links Google and Microsoft to this operator,
-- signs in with each, unlinks them, and turns multi-factor authentication on.
-- `platform.mfa-sign-in.spec.ts` signs them in with Google while the platform
-- requires a second factor they have not set up. No operator another suite
-- signs in as can absorb that.
--
-- Applying it is also how the suites put the operator back, so it deletes the
-- provider accounts linked to them and the second factor they set up. Password
-- hash matches the dev seed (`platformpass`). Constants are in e2e/src/scenarios/platform-sign-in.ts.
--   platform user PsgnPFUSAAA1 (platform-sign-in@example.com)

INSERT INTO platform_users (id, public_id, email, password_hash, name, status)
VALUES (
    '018f1910-0001-7000-8000-000000000001'::uuid,
    'PsgnPFUSAAA1',
    'platform-sign-in@example.com',
    '$2a$10$iDBugdGIlP5aTi9E4HjDQeea05pSALsDUkIPq1D2ku/2AWUT40r6i',
    'Platform Sign-in E2E Operator',
    'active'
)
ON CONFLICT (public_id) DO UPDATE
SET email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status;

INSERT INTO platform_user_roles (id, platform_user_id, role)
SELECT
    '018f1910-0002-7000-8000-000000000001'::uuid,
    pu.id,
    'platform_operator'
FROM platform_users pu
WHERE pu.public_id = 'PsgnPFUSAAA1'
ON CONFLICT (platform_user_id, role) DO NOTHING;

DELETE FROM platform_user_identities
WHERE platform_user_id IN (
    SELECT id FROM platform_users WHERE public_id = 'PsgnPFUSAAA1'
);

DELETE FROM platform_user_mfa_recovery_codes
WHERE platform_user_id IN (
    SELECT id FROM platform_users WHERE public_id = 'PsgnPFUSAAA1'
);

DELETE FROM platform_user_mfa_totp
WHERE platform_user_id IN (
    SELECT id FROM platform_users WHERE public_id = 'PsgnPFUSAAA1'
);
