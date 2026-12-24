-- Validates the CHECK constraint 20261224011549_sign_in_with_microsoft added
-- NOT VALID. On its own, VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE,
-- which lets reads and writes go on while it scans the table.
ALTER TABLE ONLY user_identities
    VALIDATE CONSTRAINT user_identities_provider_check;
