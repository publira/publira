DROP TABLE platform_mail_event_config;
DROP TABLE tenant_mail_event_config;
DROP TABLE notification_email_deliveries;
ALTER TABLE users
    DROP COLUMN email_complained_at,
    DROP COLUMN email_proven_at,
    DROP COLUMN email_changed_at;
