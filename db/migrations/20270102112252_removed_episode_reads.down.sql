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

DROP TABLE removed_episode_reads;
