-- Which finished outbox events the purge keeps whatever their age: those whose
-- idempotency key is the only record that their side effect already happened,
-- for something that can ask for it again at any later time.
--
-- An episode's announcement is the one. Its key names the episode alone, and
-- the console and the scheduled publication queue it on every publication,
-- so an episode taken down and published again months later finds the
-- announcement, its push, and its mail already there and tells nobody twice.
-- Deleting those rows would announce it again. They are a few per episode,
-- so keeping them grows the table with the catalog rather than with traffic.
--
-- idx_outbox_events_finished_updated_at is partial on the negation of this
-- function, which is why it is IMMUTABLE, why it answers false rather than
-- NULL for a payload without a notification type, whose negation would leave
-- the row out of the purge as well, and why a change to the list also rebuilds
-- that index.
CREATE FUNCTION outbox_kept_after_finish(event_type text, payload jsonb) RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT event_type = 'episode_published_notification'
        OR (
            event_type IN ('member_push_notification', 'notification_email')
            AND COALESCE(payload ->> 'notification_type' = 'episode_published', false)
        )
$$;
