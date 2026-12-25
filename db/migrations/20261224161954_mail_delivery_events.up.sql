-- A mail provider can report, after it took a notification mail, that the
-- mailbox does not exist or that the reader marked the mail as spam. These are
-- what the server needs to act on such a report: which reader one sent mail
-- went to, the credentials the report is verified with, and what a reader's
-- address is known for.

-- COLUMN: users email_complained_at
-- When the reader first marked a notification mail to the address in email as
-- spam. NULL is an address no complaint is known for. Unlike
-- email_undeliverable_at, proving the same address again keeps it: that shows
-- the address takes mail, not that the reader wants notifications by mail.
-- Replacing the address clears it.
--
-- COLUMN: users email_proven_at
-- When the reader last proved the address in email takes mail, each time
-- email_undeliverable_at is cleared. A bounce of a mail sent before it says
-- nothing about the address since. NULL is an address not proven since this
-- column was added.
--
-- COLUMN: users email_changed_at
-- When email was last replaced with another address. A complaint about a mail
-- sent before it is about an earlier use of the address. NULL is an address
-- not replaced since this column was added.
ALTER TABLE users
    ADD COLUMN email_complained_at timestamp with time zone,
    ADD COLUMN email_proven_at timestamp with time zone,
    ADD COLUMN email_changed_at timestamp with time zone;

-- TABLE: notification_email_deliveries
-- One attempt to hand one reader's notification mail to a relay, written
-- before the attempt. The mail's Message-ID is what a provider's report of a
-- bounce or a complaint names it by, and the only thing that ties the report
-- to a reader: one address can belong to readers of several tenants.
CREATE TABLE notification_email_deliveries (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    -- Without its angle brackets.
    message_id character varying(998) NOT NULL,
    -- Whose SMTP settings the mail went out with: the tenant's own, or the
    -- platform's. A report is acted on only when it arrives at the endpoint of
    -- the relay recorded here.
    relay character varying(16) NOT NULL,
    -- The address the mail was sent to.
    email character varying(255) NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    -- When a report of each kind was first acted on. A report delivered again
    -- does nothing, even once the reader has cleared what the first one did.
    bounced_at timestamp with time zone,
    complained_at timestamp with time zone,
    CONSTRAINT notification_email_deliveries_relay_check CHECK (((relay)::text = ANY (ARRAY['tenant'::text, 'platform'::text])))
);

-- CONSTRAINT: notification_email_deliveries notification_email_deliveries_pkey
ALTER TABLE ONLY notification_email_deliveries
    ADD CONSTRAINT notification_email_deliveries_pkey PRIMARY KEY (id);

-- CONSTRAINT: notification_email_deliveries notification_email_deliveries_message_id_key
ALTER TABLE ONLY notification_email_deliveries
    ADD CONSTRAINT notification_email_deliveries_message_id_key UNIQUE (message_id);

-- INDEX: idx_notification_email_deliveries_tenant_user
CREATE INDEX idx_notification_email_deliveries_tenant_user ON notification_email_deliveries USING btree (tenant_id, user_id);

-- INDEX: idx_notification_email_deliveries_sent_at
-- The purge walks the oldest deliveries of every tenant first.
CREATE INDEX idx_notification_email_deliveries_sent_at ON notification_email_deliveries USING btree (sent_at);

-- FK CONSTRAINT: notification_email_deliveries notification_email_deliveries_tenant_id_fkey
ALTER TABLE ONLY notification_email_deliveries
    ADD CONSTRAINT notification_email_deliveries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- FK CONSTRAINT: notification_email_deliveries notification_email_deliveries_user_fkey
ALTER TABLE ONLY notification_email_deliveries
    ADD CONSTRAINT notification_email_deliveries_user_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE;

-- ROW SECURITY: notification_email_deliveries
ALTER TABLE notification_email_deliveries ENABLE ROW LEVEL SECURITY;

-- POLICY: notification_email_deliveries notification_email_deliveries_tenant_isolation
CREATE POLICY notification_email_deliveries_tenant_isolation ON notification_email_deliveries USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));

-- TABLE: tenant_mail_event_config
-- The provider behind a tenant's own SMTP settings that reports bounces and
-- complaints to the tenant's storefront, and the credentials its reports are
-- verified with. Which credential fields a provider has, and which are
-- required, is the provider's declaration in the server, as it is for
-- tenant_inbound_email_config.
CREATE TABLE tenant_mail_event_config (
    tenant_id uuid NOT NULL,
    provider character varying(32) NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    -- Field name to a secretcrypto envelope of its value, one envelope per
    -- field so a single field can be replaced or cleared without the others.
    credentials_encrypted jsonb DEFAULT '{}'::jsonb NOT NULL,
    -- Field name to what the console shows for a stored field without
    -- decrypting it.
    credential_hints jsonb DEFAULT '{}'::jsonb NOT NULL,
    -- Moves with every write, so a save can state which version it is based
    -- on.
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_mail_event_config_credentials_encrypted_envelope_check CHECK (((jsonb_typeof(credentials_encrypted) = 'object'::text) AND (NOT jsonb_path_exists(credentials_encrypted, '$.* ? (@.type() != "string" || !(@ starts with "enc:"))'::jsonpath)))),
    CONSTRAINT tenant_mail_event_config_credential_hints_object_check CHECK ((jsonb_typeof(credential_hints) = 'object'::text))
);

-- CONSTRAINT: tenant_mail_event_config tenant_mail_event_config_pkey
ALTER TABLE ONLY tenant_mail_event_config
    ADD CONSTRAINT tenant_mail_event_config_pkey PRIMARY KEY (tenant_id);

-- FK CONSTRAINT: tenant_mail_event_config tenant_mail_event_config_tenant_id_fkey
ALTER TABLE ONLY tenant_mail_event_config
    ADD CONSTRAINT tenant_mail_event_config_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ROW SECURITY: tenant_mail_event_config
ALTER TABLE tenant_mail_event_config ENABLE ROW LEVEL SECURITY;

-- POLICY: tenant_mail_event_config tenant_mail_event_config_tenant_isolation
CREATE POLICY tenant_mail_event_config_tenant_isolation ON tenant_mail_event_config USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));

-- TABLE: platform_mail_event_config
-- tenant_mail_event_config for the platform's relay, which every tenant
-- without SMTP settings of its own sends through.
CREATE TABLE platform_mail_event_config (
    singleton boolean DEFAULT true NOT NULL,
    provider character varying(32) NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    credentials_encrypted jsonb DEFAULT '{}'::jsonb NOT NULL,
    credential_hints jsonb DEFAULT '{}'::jsonb NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_mail_event_config_singleton_check CHECK (singleton),
    CONSTRAINT platform_mail_event_config_credentials_encrypted_envelope_check CHECK (((jsonb_typeof(credentials_encrypted) = 'object'::text) AND (NOT jsonb_path_exists(credentials_encrypted, '$.* ? (@.type() != "string" || !(@ starts with "enc:"))'::jsonpath)))),
    CONSTRAINT platform_mail_event_config_credential_hints_object_check CHECK ((jsonb_typeof(credential_hints) = 'object'::text))
);

-- CONSTRAINT: platform_mail_event_config platform_mail_event_config_pkey
ALTER TABLE ONLY platform_mail_event_config
    ADD CONSTRAINT platform_mail_event_config_pkey PRIMARY KEY (singleton);
