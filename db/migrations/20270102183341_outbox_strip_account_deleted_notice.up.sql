-- The notice that an account was deleted is mailed after the account's row is
-- gone, so its payload carries the address. A finished notice drops it, so
-- that the event does not keep the address of a reader who asked to be
-- forgotten. No row of the type exists yet, so there is none to strip.
CREATE OR REPLACE FUNCTION outbox_strips_on_finish(event_type text) RETURNS boolean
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
        'reader_account_deleted_notice_email',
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
