-- COLUMN: platform_policy_config inbound_email_reply_limit_per_message_per_hour
-- COLUMN: platform_policy_config inbound_email_reply_limit_per_message_per_day
-- COLUMN: platform_policy_config inbound_email_reply_limit_per_tenant_per_hour
-- COLUMN: platform_policy_config inbound_email_reply_limit_per_tenant_per_day
-- How many mailed replies ContactService.ProcessInboundEmailWebhook may
-- store under one contact message, and under all of one tenant's messages
-- together. These keep their defaults: the previous release's insert does not
-- name them.
ALTER TABLE platform_policy_config
    ADD COLUMN inbound_email_reply_limit_per_message_per_hour integer DEFAULT 10 NOT NULL,
    ADD COLUMN inbound_email_reply_limit_per_message_per_day integer DEFAULT 30 NOT NULL,
    ADD COLUMN inbound_email_reply_limit_per_tenant_per_hour integer DEFAULT 300 NOT NULL,
    ADD COLUMN inbound_email_reply_limit_per_tenant_per_day integer DEFAULT 3000 NOT NULL;

-- CONSTRAINT: platform_policy_config platform_policy_config_inbound_email_reply_limit_check
ALTER TABLE ONLY platform_policy_config
    ADD CONSTRAINT platform_policy_config_inbound_email_reply_limit_check CHECK (((inbound_email_reply_limit_per_message_per_hour >= 1) AND (inbound_email_reply_limit_per_message_per_day >= inbound_email_reply_limit_per_message_per_hour) AND (inbound_email_reply_limit_per_tenant_per_hour >= 1) AND (inbound_email_reply_limit_per_tenant_per_day >= inbound_email_reply_limit_per_tenant_per_hour)));
