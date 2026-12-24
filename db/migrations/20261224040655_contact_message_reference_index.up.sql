-- INDEX: contact_messages_tenant_reference_key
-- One reference names one message of the tenant, and is what staff look it up
-- by. Partial, because a message that has none is never looked up by it.
--
-- CONCURRENTLY, so building it does not block the messages readers keep
-- sending, which is also why this statement is the whole file.
CREATE UNIQUE INDEX CONCURRENTLY contact_messages_tenant_reference_key ON contact_messages USING btree (tenant_id, reference) WHERE (reference IS NOT NULL);
