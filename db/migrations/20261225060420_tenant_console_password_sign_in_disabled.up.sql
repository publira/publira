-- Turns the password sign-in to the tenant's console off, leaving Google and
-- Microsoft as the ways in. No constraint asks for a client beside it: the
-- console also signs in with the clients of the site, which other tables hold.
ALTER TABLE tenant_console_sign_in_config
    ADD COLUMN password_sign_in_disabled boolean DEFAULT false NOT NULL;
