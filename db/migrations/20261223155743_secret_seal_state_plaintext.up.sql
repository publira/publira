-- COLUMN: secret_seal_state plaintext_refused_at
-- Set once `publiractl db reseal` has found no value left in a sealed column
-- that is not in an envelope. The processes refuse to open one from then on.
-- NULL in a row written by a release whose reseal passed over such values, so
-- that one is not refused before a run has looked for it.
ALTER TABLE secret_seal_state
    ADD COLUMN plaintext_refused_at timestamp with time zone;
