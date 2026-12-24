-- Fails while an account is linked through Microsoft, rather than taking away
-- what may be its only way to sign in.
ALTER TABLE ONLY user_identities
    DROP CONSTRAINT user_identities_provider_check,
    ADD CONSTRAINT user_identities_provider_check CHECK ((provider = ANY (ARRAY['apple'::text, 'google'::text])));

DROP TABLE tenant_microsoft_sign_in_config;
