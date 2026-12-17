-- COLUMN: purchases staff_refund_recorded_attempts
-- The staff_refund_attempt numbers whose refund the provider made and whose
-- entry the tenant's audit log holds. Each attempt is sent under its own
-- idempotency key, so it stands for one refund at the provider, and a request
-- that hears the provider made it writes the entry once its number is added
-- here, in the same transaction: a retry of a request that could not write
-- the entry writes it, and two requests that both heard the same refund
-- write one between them, whichever order the attempts finish in.
--
-- A constant default makes the column a change to the catalog alone, so the
-- ACCESS EXCLUSIVE lock it takes on purchases is brief.
ALTER TABLE purchases
    ADD COLUMN staff_refund_recorded_attempts integer[] DEFAULT '{}' NOT NULL;
