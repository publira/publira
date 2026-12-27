-- name: RecordDisputeOnPurchase :one
-- Revokes the purchase of the payment a dispute names. A disputed charge opens
-- nothing while the reader's bank holds the money, whatever the dispute later
-- decides. A purchase something else revoked first keeps that reason, and
-- disputed_at records the dispute whatever the reason, so that taking back a
-- refund does not open it. A repeated delivery leaves the instants and the
-- reason already stored. Nothing matches when the payment belongs to another
-- tenant, another provider, or no purchase here.
UPDATE purchases
SET disputed_at = COALESCE(disputed_at, NOW()),
    revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = COALESCE(revocation_reason, 'dispute')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text
RETURNING *;

-- name: RecordLostDisputeOnPurchase :one
-- Records that the dispute of the payment was lost: the reader's bank has
-- returned the money to them for good, so royalty statements no longer count
-- the purchase as a sale. The purchase is recorded disputed, and revoked as a
-- dispute unless something revoked it first, since the notification that
-- opened the dispute need not have arrived. A repeated delivery leaves the
-- instants and the reason already stored. Nothing matches when the payment
-- belongs to another tenant, another provider, or no purchase here.
UPDATE purchases
SET dispute_lost_at = COALESCE(dispute_lost_at, NOW()),
    disputed_at = COALESCE(disputed_at, NOW()),
    revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = COALESCE(revocation_reason, 'dispute')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text
RETURNING *;

-- name: HoldUnappliedDispute :exec
-- Keeps a dispute whose purchase is not here yet, so the notification that
-- creates the purchase can still revoke it, and record it lost when lost is
-- set. A dispute held as lost stays lost through a later delivery of the one
-- that opened it.
INSERT INTO unapplied_disputes (
    tenant_id,
    provider,
    provider_payment_id,
    lost_at
)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('provider')::text,
    sqlc.arg('provider_payment_id')::text,
    CASE WHEN sqlc.arg('lost')::boolean THEN NOW() END
)
ON CONFLICT (tenant_id, provider, provider_payment_id) DO
UPDATE
SET lost_at = COALESCE(unapplied_disputes.lost_at, EXCLUDED.lost_at),
    received_at = NOW();

-- name: ApplyUnappliedDisputeToPurchase :one
-- Revokes the purchase that has since been created for a held dispute, and
-- records the dispute lost if it was held as lost, by the same rules
-- RecordDisputeOnPurchase and RecordLostDisputeOnPurchase use. Nothing matches
-- when no dispute is held for the payment, which is the ordinary case. The
-- held row is deleted by the caller in the same transaction.
UPDATE purchases p
SET disputed_at = COALESCE(p.disputed_at, NOW()),
    revoked_at = COALESCE(p.revoked_at, NOW()),
    revocation_reason = COALESCE(p.revocation_reason, 'dispute'),
    dispute_lost_at = COALESCE(p.dispute_lost_at, d.lost_at)
FROM unapplied_disputes d
WHERE d.tenant_id = p.tenant_id
    AND d.provider = p.provider
    AND d.provider_payment_id = p.provider_payment_id
    AND p.tenant_id = sqlc.arg('tenant_id')
    AND p.provider = sqlc.arg('provider')::text
    AND p.provider_payment_id = sqlc.arg('provider_payment_id')::text
RETURNING p.*;

-- name: ReleaseUnappliedDispute :exec
DELETE FROM unapplied_disputes
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text;
