-- A view's columns cannot be dropped by CREATE OR REPLACE VIEW, so the view
-- is made again as the tips migration left it. reader_may_open_episode reads
-- it from a function body, which records no dependency on it.
DROP VIEW episode_grants;

CREATE VIEW episode_grants WITH (security_invoker = true) AS
SELECT at.tenant_id,
    at.user_id,
    at.episode_id,
    'access_ticket'::text AS kind,
    NULL::text AS purchase_kind
FROM access_tickets at
WHERE at.revoked_at IS NULL
    AND (
        at.expires_at IS NULL
        OR at.expires_at > NOW()
    )
UNION ALL
SELECT p.tenant_id,
    p.user_id,
    p.episode_id,
    'purchase'::text AS kind,
    p.kind AS purchase_kind
FROM purchases p
WHERE p.episode_id IS NOT NULL
    AND p.kind <> 'tip'
    AND p.revoked_at IS NULL
    AND (
        p.expires_at IS NULL
        OR p.expires_at > NOW()
    )
UNION ALL
SELECT p.tenant_id,
    p.user_id,
    ve.episode_id,
    'purchase'::text AS kind,
    p.kind AS purchase_kind
FROM purchases p
    JOIN volume_episodes ve ON ve.tenant_id = p.tenant_id
    AND ve.volume_id = p.volume_id
WHERE p.revoked_at IS NULL
    AND (
        p.expires_at IS NULL
        OR p.expires_at > NOW()
    )
UNION ALL
SELECT p.tenant_id,
    p.user_id,
    sbe.episode_id,
    'purchase'::text AS kind,
    p.kind AS purchase_kind
FROM purchases p
    JOIN series_bundle_episodes sbe ON sbe.tenant_id = p.tenant_id
    AND sbe.series_bundle_id = p.series_bundle_id
WHERE p.revoked_at IS NULL
    AND (
        sbe.reading_period_hours IS NULL
        OR p.purchased_at + make_interval(hours => sbe.reading_period_hours) > NOW()
    )
UNION ALL
SELECT ec.tenant_id,
    ca.user_id,
    ec.episode_id,
    'creator'::text AS kind,
    NULL::text AS purchase_kind
FROM episode_creators ec
    JOIN creator_accounts ca ON ca.tenant_id = ec.tenant_id
    AND ca.creator_id = ec.creator_id
UNION ALL
SELECT tur.tenant_id,
    tur.user_id,
    e.id AS episode_id,
    'staff'::text AS kind,
    NULL::text AS purchase_kind
FROM tenant_user_roles tur
    JOIN episodes e ON e.tenant_id = tur.tenant_id
WHERE tur.role IN ('tenant_admin', 'tenant_editor', 'tenant_auditor')

UNION ALL
SELECT s.tenant_id,
    s.user_id,
    e.id AS episode_id,
    'subscription'::text AS kind,
    NULL::text AS purchase_kind
FROM subscriptions s
    JOIN subscription_plans sp ON sp.tenant_id = s.tenant_id
    AND sp.id = s.plan_id
    JOIN episodes e ON e.tenant_id = s.tenant_id
    JOIN series sr ON sr.tenant_id = e.tenant_id
    AND sr.id = e.series_id
WHERE s.status IN ('trialing', 'active', 'past_due')
    AND s.current_period_end > NOW()
    AND (
        sp.scope = 'all'
        OR EXISTS (
            SELECT 1
            FROM subscription_plan_targets t
            WHERE t.tenant_id = sp.tenant_id
                AND t.plan_id = sp.id
                AND (
                    (
                        sp.scope = 'series'
                        AND t.series_id = e.series_id
                    )
                    OR (
                        sp.scope = 'label'
                        AND t.label_id = sr.label_id
                    )
                )
        )
    );
