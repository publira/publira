-- When a member of staff linked the provider account for the tenant console, by
-- accepting an invitation with it or from the console itself. NULL for a link
-- made on the site, which takes no more than a session there and does not sign
-- in to the console.
-- migration-lock: adding a nullable column without a default rewrites no row.
ALTER TABLE user_identities
    ADD COLUMN console_linked_at timestamp with time zone;
