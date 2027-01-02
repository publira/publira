-- Lets each console take a Google or Microsoft sign-in's own second factor in
-- place of the console's. No constraint asks for a client of the console's own
-- beside it: the previous release removes the last one without knowing the
-- column, and the setting lets nobody past while there is none.
ALTER TABLE tenant_console_sign_in_config
    ADD COLUMN provider_mfa_accepted boolean DEFAULT false NOT NULL;

ALTER TABLE platform_sign_in_config
    ADD COLUMN provider_mfa_accepted boolean DEFAULT false NOT NULL;
