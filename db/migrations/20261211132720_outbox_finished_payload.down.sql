-- The addresses stripped from finished sign-up attempt notices cannot be
-- restored; only the functions go.
DROP FUNCTION outbox_finished_payload(text, jsonb);
DROP FUNCTION outbox_strips_on_finish(text);
