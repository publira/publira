-- The member's purchases of the priced Seed Episode 001-10: one that does not
-- expire, a 72-hour rental that ran out, one refunded in full, and one revoked
-- by a dispute, so the purchase library shows a readable row, an expired one,
-- a refunded one, and a canceled one. Each was paid through a Stripe checkout
-- of its own, as a sale on the web is.

WITH scope AS (
    SELECT
        t.id AS tenant_id,
        u.id AS user_id,
        e.id AS episode_id
    FROM tenants t
    JOIN users u ON u.tenant_id = t.id AND u.email = 'member@example.com'
    JOIN series s ON s.tenant_id = t.id
    JOIN LATERAL series_translation_for(s.id, '') st
        ON st.title = 'Seed Series 001'
    JOIN episodes e ON e.series_id = s.id
    JOIN LATERAL episode_translation_for(e.id, '') et
        ON et.title = 'Seed Episode 001-10'
    WHERE t.public_id = 'SeedTNNTAAA1'
),
purchase_seed (id, purchased_at, expires_at, refunded_at, revoked_at, revocation_reason, checkout_id, payment_id) AS (
    VALUES
        (
            '018f0e8f-1000-7000-8000-000000000001'::uuid,
            '2026-02-01T12:00:00Z'::timestamptz,
            NULL::timestamptz,
            NULL::timestamptz,
            NULL::timestamptz,
            NULL::text,
            'cs_dev_purchase_1',
            'pi_dev_purchase_1'
        ),
        (
            '018f0e8f-1000-7000-8000-000000000002'::uuid,
            '2026-01-10T12:00:00Z'::timestamptz,
            '2026-01-13T12:00:00Z'::timestamptz,
            NULL::timestamptz,
            NULL::timestamptz,
            NULL::text,
            'cs_dev_purchase_2',
            'pi_dev_purchase_2'
        ),
        (
            '018f0e8f-1000-7000-8000-000000000003'::uuid,
            '2025-12-20T12:00:00Z'::timestamptz,
            NULL::timestamptz,
            '2025-12-21T12:00:00Z'::timestamptz,
            '2025-12-21T12:00:00Z'::timestamptz,
            'refund',
            'cs_dev_purchase_3',
            'pi_dev_purchase_3'
        ),
        (
            '018f0e8f-1000-7000-8000-000000000004'::uuid,
            '2025-12-01T12:00:00Z'::timestamptz,
            NULL::timestamptz,
            NULL::timestamptz,
            '2025-12-05T12:00:00Z'::timestamptz,
            'dispute',
            'cs_dev_purchase_4',
            'pi_dev_purchase_4'
        )
)
INSERT INTO purchases (
    id,
    tenant_id,
    user_id,
    episode_id,
    price_at_purchase,
    currency,
    purchased_at,
    expires_at,
    provider,
    provider_checkout_id,
    provider_payment_id,
    refunded_amount,
    refunded_at,
    revoked_at,
    revocation_reason
)
SELECT
    ps.id,
    scope.tenant_id,
    scope.user_id,
    scope.episode_id,
    500,
    'JPY',
    ps.purchased_at,
    ps.expires_at,
    'stripe',
    ps.checkout_id,
    ps.payment_id,
    CASE WHEN ps.refunded_at IS NOT NULL THEN 500 END,
    ps.refunded_at,
    ps.revoked_at,
    ps.revocation_reason
FROM scope
CROSS JOIN purchase_seed ps
ON CONFLICT (id) DO UPDATE
SET user_id = EXCLUDED.user_id,
    episode_id = EXCLUDED.episode_id,
    price_at_purchase = EXCLUDED.price_at_purchase,
    currency = EXCLUDED.currency,
    purchased_at = EXCLUDED.purchased_at,
    expires_at = EXCLUDED.expires_at,
    provider = EXCLUDED.provider,
    provider_checkout_id = EXCLUDED.provider_checkout_id,
    provider_payment_id = EXCLUDED.provider_payment_id,
    refunded_amount = EXCLUDED.refunded_amount,
    refunded_at = EXCLUDED.refunded_at,
    revoked_at = EXCLUDED.revoked_at,
    revocation_reason = EXCLUDED.revocation_reason;
