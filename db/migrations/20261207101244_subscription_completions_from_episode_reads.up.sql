-- The share of a subscription payment takes its completions from episode_reads,
-- which is never purged, instead of from the episode_complete events, which
-- the content-event purge deletes once they are older than the tenant's
-- retention period. A payment is shared when the month that holds the end of
-- its period is closed, which for a yearly plan is long after the events of
-- most of its period are gone.

-- POLICY: episode_reads episode_reads_console_read
-- The console closes a royalty statement as publira_admin, which member
-- isolation shows no read to, so subscription_payment_completions would find
-- no completion for it. This lets that role read the reads of its tenant, the
-- same completions it reads as episode_complete events for as long as those
-- are kept, and nothing more: it writes none, and publira_public still reads
-- only the reader's own. It names the role by current_user rather than with
-- TO, because the migrations run before the roles exist on a new install.
CREATE POLICY episode_reads_console_read ON episode_reads
    AS PERMISSIVE
    FOR SELECT
    USING (
        (CURRENT_USER = 'publira_admin'::name)
        AND (tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)
    );

-- VIEW: subscription_payment_completions
-- The episodes of a payment's plan its subscriber finished in the period the
-- payment paid for, from episode_reads. A member has one read per episode, the
-- first time they finished it, so an episode finished again in a later period
-- counts in none. An account deleted since takes its reads with it, and its
-- payments have no completion. The columns are those the view had, so the
-- previous release's queries read it as they did.
CREATE OR REPLACE VIEW subscription_payment_completions WITH (security_invoker = true) AS
SELECT sp.tenant_id,
    sp.id AS subscription_payment_id,
    er.episode_id
FROM subscription_payments sp
    JOIN subscriptions s ON s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    JOIN episode_reads er ON er.tenant_id = sp.tenant_id
    AND er.user_id = s.user_id
    AND er.read_at >= sp.period_start
    AND er.read_at < sp.period_end
    JOIN subscription_plan_episodes pe ON pe.tenant_id = sp.tenant_id
    AND pe.plan_id = sp.plan_id
    AND pe.episode_id = er.episode_id;
