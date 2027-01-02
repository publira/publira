UPDATE platform_user_mfa_totp t
SET failed_attempts = l.failed_attempts,
    locked_until = l.locked_until
FROM platform_user_mfa_lockouts l
WHERE l.platform_user_id = t.platform_user_id;

DROP TABLE platform_user_mfa_lockouts;

DROP TABLE platform_user_webauthn_ceremonies;

DROP TABLE platform_user_webauthn_credentials;
