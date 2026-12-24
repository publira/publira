-- A host keeps the form it was brought into. The release before resolves a
-- request that spells it with a trailing dot too, and restoring the form each
-- one was stored in would mean keeping a copy of it beside the tenant for as
-- long as the schema could be taken back.
SELECT 1;
