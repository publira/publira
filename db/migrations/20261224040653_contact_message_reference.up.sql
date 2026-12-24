-- COLUMN: contact_messages reference
-- The code a reader quotes to name their message: it is on the confirmation of
-- the form and in the mail of every answer, and staff find the message by it.
-- It is apart from public_id because public_id is also the reader's half of
-- the inbound address replies are mailed to, contact+<public_id>@<domain>: a
-- code made to be passed on must not let whoever hears it write into the
-- exchange.
--
-- NULL on a message stored before this column, and on one the previous
-- release stores while an upgrade replaces it. Answering such a message gives
-- it one.
ALTER TABLE contact_messages
    ADD COLUMN reference character varying(11);
