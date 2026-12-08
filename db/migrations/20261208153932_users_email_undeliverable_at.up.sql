-- A reader's confirmed address can stop taking mail long after it was
-- confirmed. The worker records the moment the relay refused a notification
-- mail to it for good, so that later notification mail leaves the reader out
-- instead of repeating a send that cannot go through: tenants without an SMTP
-- override share the platform's relay, and a reputation lost to dead
-- addresses would delay every tenant's password reset and verification mail.

-- COLUMN: users email_undeliverable_at
-- When the relay first refused a notification mail to the address in email
-- for good. NULL is an address no such refusal is known for. Proving the
-- address again — confirming it, following a password reset link mailed to
-- it, or replacing it with another — clears it.
ALTER TABLE users
    ADD COLUMN email_undeliverable_at timestamp with time zone;
