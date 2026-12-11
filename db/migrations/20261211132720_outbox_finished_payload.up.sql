-- Which outbox event types lose part of their payload once they finish, and
-- what they lose. Auth mail carries the raw token the token tables store only
-- as a hash, and the *_request events and the sign-up attempt notice carry
-- what a stranger typed into a form: the address, and for a sign-up the name,
-- the birth date, and the password hash of the account it may open. The
-- worker needs them until the event finishes and never after, so the terminal
-- updates in db/query/outbox.sql drop them through outbox_finished_payload,
-- and RequeueDeadOutboxEvents leaves these types dead because nothing is left
-- to send. Every one of those queries reads the list here, so a new type of
-- this kind is added once, by replacing outbox_strips_on_finish in a
-- migration that also strips the rows of that type already finished.
CREATE FUNCTION outbox_strips_on_finish(event_type text) RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT event_type IN (
        'admin_email_change_confirmation_email',
        'admin_password_reset_email',
        'admin_password_reset_request',
        'platform_email_change_confirmation_email',
        'platform_password_reset_email',
        'platform_password_reset_request',
        'reader_email_change_confirmation_email',
        'reader_email_verification_email',
        'reader_email_verification_request',
        'reader_password_reset_email',
        'reader_password_reset_request',
        'reader_signup_attempt_notice_email',
        'reader_signup_request',
        'tenant_admin_invitation_email'
    )
$$;

-- The payload a finished event keeps: the rest of it stays for diagnosis.
CREATE FUNCTION outbox_finished_payload(event_type text, payload jsonb) RETURNS jsonb
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT CASE
        WHEN outbox_strips_on_finish(event_type)
            THEN payload - '{token,password_hash,email,name,birth_date}'::text[]
        ELSE payload
    END
$$;

-- The sign-up attempt notice was missing from the list the terminal updates
-- used to spell out, so the ones already finished still hold the address the
-- sign-up typed. Pending and processing rows keep it until they finish.
UPDATE outbox_events
SET payload = outbox_finished_payload(event_type, payload)
WHERE status IN ('done', 'dead')
    AND outbox_strips_on_finish(event_type)
    AND payload <> outbox_finished_payload(event_type, payload);
