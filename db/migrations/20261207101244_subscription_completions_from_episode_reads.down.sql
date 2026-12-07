CREATE OR REPLACE VIEW subscription_payment_completions WITH (security_invoker = true) AS
SELECT sp.tenant_id,
    sp.id AS subscription_payment_id,
    ce.episode_id
FROM subscription_payments sp
    JOIN subscriptions s ON s.tenant_id = sp.tenant_id
    AND s.id = sp.subscription_id
    JOIN content_events ce ON ce.tenant_id = sp.tenant_id
    AND ce.user_id = s.user_id
    AND ce.event_type = 'episode_complete'
    AND ce.occurred_at >= sp.period_start
    AND ce.occurred_at < sp.period_end
    JOIN subscription_plan_episodes pe ON pe.tenant_id = sp.tenant_id
    AND pe.plan_id = sp.plan_id
    AND pe.episode_id = ce.episode_id;

DROP POLICY episode_reads_console_read ON episode_reads;
