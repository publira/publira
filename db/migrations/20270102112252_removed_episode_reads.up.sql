-- A reader may take an episode out of their reading history, which deletes its
-- episode_reads row. Two things count the members who finished an episode from
-- those rows, and would change with it. The share of a subscription payment is
-- worked out when the month the payment's period ends in is closed, so a read
-- removed before then would move the money from that episode's Authors to the
-- others'. And a member counts once for each episode in the statistics, which
-- the read row alone remembers once its event is past the retention period.
-- This keeps what the two need, apart from the history.

-- TABLE: removed_episode_reads
-- The episodes a reader finished and then removed from their reading history,
-- with the id and the time of their first read of each. Nothing shows them to
-- the reader as read: subscription_payment_completions, the projection of
-- episode_complete, and the reader's data export are what read them.
--
-- Every reader's are kept, not only a subscriber's, because neither use can be
-- told at the time of the removal: a payment is recorded when Stripe reports
-- it, which can be after the reader finished an episode in the period it paid
-- for, and anyone may finish the episode again.
--
-- id is the id the episode_reads row had, which is the key its event is filed
-- under, so that a read removed before its event was filed can still get it.
CREATE TABLE removed_episode_reads (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    episode_id uuid NOT NULL,
    read_at timestamp with time zone NOT NULL
);

-- CONSTRAINT: removed_episode_reads removed_episode_reads_pkey
ALTER TABLE ONLY removed_episode_reads
    ADD CONSTRAINT removed_episode_reads_pkey PRIMARY KEY (tenant_id, user_id, episode_id);

-- FK CONSTRAINT: removed_episode_reads removed_episode_reads_tenant_episode_id_fkey
ALTER TABLE ONLY removed_episode_reads
    ADD CONSTRAINT removed_episode_reads_tenant_episode_id_fkey FOREIGN KEY (tenant_id, episode_id) REFERENCES episodes(tenant_id, id) ON DELETE CASCADE;

-- FK CONSTRAINT: removed_episode_reads removed_episode_reads_tenant_user_id_fkey
ALTER TABLE ONLY removed_episode_reads
    ADD CONSTRAINT removed_episode_reads_tenant_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE;

-- INDEX: removed_episode_reads idx_removed_episode_reads_tenant_episode_id
-- Serves the cascade from a deleted episode.
CREATE INDEX idx_removed_episode_reads_tenant_episode_id ON removed_episode_reads USING btree (tenant_id, episode_id);

-- ROW SECURITY: removed_episode_reads
ALTER TABLE removed_episode_reads ENABLE ROW LEVEL SECURITY;

-- POLICY: removed_episode_reads removed_episode_reads_member_isolation
CREATE POLICY removed_episode_reads_member_isolation ON removed_episode_reads
    USING (
        (tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)
        AND (user_id = (NULLIF(current_setting('app.current_user_id'::text, true), ''::text))::uuid)
    )
    WITH CHECK (
        (tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)
        AND (user_id = (NULLIF(current_setting('app.current_user_id'::text, true), ''::text))::uuid)
    );

-- POLICY: removed_episode_reads removed_episode_reads_console_read
-- What episode_reads_console_read is for episode_reads: the console closes a
-- royalty statement as publira_admin, which has to find these reads too.
CREATE POLICY removed_episode_reads_console_read ON removed_episode_reads
    AS PERMISSIVE
    FOR SELECT
    USING (
        (CURRENT_USER = 'publira_admin'::name)
        AND (tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)
    );

-- VIEW: subscription_payment_completions
-- The episodes of a payment's plan its subscriber finished in the period the
-- payment paid for, from episode_reads and, for the ones they have removed from
-- their history since, removed_episode_reads. A member finishes an episode once
-- here, the first time: one removed and finished again counts when it was first
-- finished and not again. An account deleted since takes both with it, and its
-- payments have no completion.
--
-- Each half names the payment's subscriber and period itself, so that it is
-- read by the subscriber rather than by the tenant.
CREATE OR REPLACE VIEW subscription_payment_completions WITH (security_invoker = true) AS
SELECT sp.tenant_id,
    sp.id AS subscription_payment_id,
    finished.episode_id
FROM subscription_payments sp
    JOIN subscriptions s ON s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    CROSS JOIN LATERAL (
        SELECT er.episode_id
        FROM episode_reads er
        WHERE er.tenant_id = sp.tenant_id
            AND er.user_id = s.user_id
            AND er.read_at >= sp.period_start
            AND er.read_at < sp.period_end
            AND NOT EXISTS (
                SELECT 1
                FROM removed_episode_reads earlier
                WHERE earlier.tenant_id = er.tenant_id
                    AND earlier.user_id = er.user_id
                    AND earlier.episode_id = er.episode_id
            )
        UNION ALL
        SELECT rr.episode_id
        FROM removed_episode_reads rr
        WHERE rr.tenant_id = sp.tenant_id
            AND rr.user_id = s.user_id
            AND rr.read_at >= sp.period_start
            AND rr.read_at < sp.period_end
    ) finished
    JOIN subscription_plan_episodes pe ON pe.tenant_id = sp.tenant_id
    AND pe.plan_id = sp.plan_id
    AND pe.episode_id = finished.episode_id;
