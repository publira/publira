-- A validated constraint cannot be marked NOT VALID again, so it is recreated
-- as 20261224011549_sign_in_with_microsoft left it.
ALTER TABLE ONLY user_identities
    DROP CONSTRAINT user_identities_provider_check,
    ADD CONSTRAINT user_identities_provider_check CHECK ((provider = ANY (ARRAY['apple'::text, 'google'::text, 'microsoft'::text]))) NOT VALID;
