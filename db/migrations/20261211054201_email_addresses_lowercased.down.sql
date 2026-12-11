-- An address keeps the case it was lowercased to, and an account moved to a
-- tag or to letter-case-collision.invalid keeps that address. The release
-- before signs them in and mails them like any other, and restoring what each
-- one held would mean keeping a copy of it beside the account for as long as
-- the schema could be taken back.
SELECT 1;
