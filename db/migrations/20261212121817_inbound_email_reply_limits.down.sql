ALTER TABLE ONLY platform_policy_config
    DROP CONSTRAINT platform_policy_config_inbound_email_reply_limit_check;

ALTER TABLE platform_policy_config
    DROP COLUMN inbound_email_reply_limit_per_tenant_per_day,
    DROP COLUMN inbound_email_reply_limit_per_tenant_per_hour,
    DROP COLUMN inbound_email_reply_limit_per_message_per_day,
    DROP COLUMN inbound_email_reply_limit_per_message_per_hour;
