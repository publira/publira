-- A host keeps the letter case it was lowered to. The release before serves a
-- tenant by it like any other, and restoring the case each one was typed in
-- would mean keeping a copy of it beside the tenant for as long as the schema
-- could be taken back.
SELECT 1;
