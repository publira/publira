-- Scenario: a reader for the storefront multi-factor authentication screenshots
--
-- e2e/tests/storefront.reader-mfa.docs-screenshots.spec.ts turns multi-factor
-- authentication on for this reader once for every locale, applying the file
-- before each to put the account back to signing in on a password alone. It
-- is not the reader of 820_storefront_reader_mfa.sql, whose suite may be part
-- way through its own enrollment meanwhile.
--
-- The tenant console's Readers screen is photographed whole beside that spec,
-- so e2e/tests/admin.docs-screenshots.setup.ts writes the account before any
-- shot is taken, and its dates are fixed. It signed up before every account
-- 160_screenshot_baseline.sql dates, which keeps it the last row.
-- public_id is hard-coded in e2e/src/scenarios/storefront-reader-mfa.ts.
--   reader MfaRMMBRAAA2
-- The password hash matches the dev seed's `memberpass`.

INSERT INTO users (
    id,
    tenant_id,
    public_id,
    email,
    password_hash,
    name,
    status,
    email_verified_at,
    created_at
)
SELECT
    '018f10f0-0820-7000-8000-000000000002'::uuid,
    t.id,
    'MfaRMMBRAAA2',
    'reader-mfa-docs@example.com',
    '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
    'Multi-factor Docs Reader',
    'active',
    TIMESTAMPTZ '2026-01-05 09:20:00+00',
    TIMESTAMPTZ '2026-01-05 09:15:00+00'
FROM tenants t
WHERE t.public_id = 'SeedTNNTAAA1'
ON CONFLICT (public_id) DO UPDATE
SET tenant_id = EXCLUDED.tenant_id,
    email = EXCLUDED.email,
    password_hash = EXCLUDED.password_hash,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    email_verified_at = EXCLUDED.email_verified_at,
    created_at = EXCLUDED.created_at;

DELETE FROM user_mfa_recovery_codes
WHERE user_id = (SELECT id FROM users WHERE public_id = 'MfaRMMBRAAA2');

DELETE FROM user_mfa_totp
WHERE user_id = (SELECT id FROM users WHERE public_id = 'MfaRMMBRAAA2');

DELETE FROM user_mfa_lockouts
WHERE user_id = (SELECT id FROM users WHERE public_id = 'MfaRMMBRAAA2');
