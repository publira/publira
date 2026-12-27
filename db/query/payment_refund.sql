-- name: LockPaymentRefund :exec
-- Holds, for the rest of the caller's transaction, the one refund of a payment
-- that may be at its provider, so that a refund of the same payment from any
-- other process waits until this one has been answered.
SELECT pg_advisory_xact_lock(hashtextextended(
    'payment-refund:' || sqlc.arg('tenant_id')::uuid::text || ':' || sqlc.arg('provider')::text || ':' || sqlc.arg('payment_id')::text,
    0
));

-- name: RecordRefundOnPurchase :one
-- Records what the provider has refunded against one purchase, matched by the
-- payment the refund notification names. Nothing matches when the payment
-- belongs to another tenant, another provider, or no purchase here, and the
-- caller reads that empty result as a delivery it has no sale for.
--
-- The amount the provider reports is cumulative over every refund against the
-- payment, so GREATEST keeps an out-of-order delivery from walking it back,
-- LEAST keeps it within the price, which is all a refund can take back, and
-- an event that reports no amount at all, or one in a currency other than the
-- purchase's, which says nothing comparable to its price, is recorded as a
-- refund of the whole price. refunded_at follows from the amount rather than from the event:
-- it is set once the refunded total reaches what was paid, and a repeated
-- delivery of the same refund leaves the instant already stored. The same
-- moment revokes the purchase, unless something revoked it first, whose reason
-- it keeps.
--
-- A refund in part staff asked for keeps waiting whatever total is recorded:
-- the total counts every refund of the payment, one made in the provider's
-- dashboard among them, so only SettleStaffRefundInPart, once the provider
-- answers that the refund made under its key is on the payment, ends it.
--
-- previous_amount is the total recorded before this write, so the caller can
-- tell a refund that added to it from a delivery of one already recorded.
WITH refund AS (
    SELECT p.id,
        COALESCE(p.refunded_amount, 0)::integer AS previous_amount,
        LEAST(
            p.price_at_purchase,
            GREATEST(
                COALESCE(p.refunded_amount, 0),
                COALESCE(
                    CASE
                        WHEN sqlc.narg('currency')::text = p.currency THEN sqlc.narg('refunded_amount')::integer
                    END,
                    p.price_at_purchase
                )
            )
        ) AS amount
    FROM purchases p
    WHERE p.tenant_id = sqlc.arg('tenant_id')
        AND p.provider = sqlc.arg('provider')::text
        AND p.provider_payment_id = sqlc.arg('provider_payment_id')::text
)
UPDATE purchases p
SET refunded_amount = refund.amount,
    refunded_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.refunded_at, NOW())
        ELSE p.refunded_at
    END,
    revoked_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revoked_at, NOW())
        ELSE p.revoked_at
    END,
    revocation_reason = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revocation_reason, 'refund')
        ELSE p.revocation_reason
    END
FROM refund
WHERE p.id = refund.id
RETURNING sqlc.embed(p), refund.previous_amount;

-- name: LiftStaffRevocation :one
-- Takes back the revocation RevokePurchaseForStaff made when the refund it was
-- made for did not happen, and moves the purchase on to staff's next attempt
-- when next_attempt is set: the provider refused or failed the refund, and
-- under the same idempotency key would only answer that again. A purchase a
-- refund has covered in full since, one whose payment has been disputed, or
-- one that something else revoked, is left alone.
UPDATE purchases
SET revoked_at = NULL,
    revocation_reason = NULL,
    staff_refund_attempt = staff_refund_attempt + CASE WHEN sqlc.arg('next_attempt')::boolean THEN 1 ELSE 0 END
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND revocation_reason = 'staff'
    AND refunded_at IS NULL
    AND disputed_at IS NULL
    AND dispute_lost_at IS NULL
RETURNING id;

-- name: RecordFailedRefundOnPurchase :one
-- Records that a refund of the purchase's payment failed after the provider
-- accepted it, taking the total that stays refunded from the provider as it
-- now stands, up to the price, which is the one place a recorded amount goes
-- down. Once that
-- total falls short of the price, the purchase is no longer refunded in full,
-- and a revocation that came from a refund, the provider's or the one staff
-- asked for, is lifted with it, so the reader keeps what they still pay for,
-- and lifting staff's moves the purchase on to staff's next attempt, which a
-- new request is sent under: the provider would answer the failed one again.
-- A refund in part staff asked for that is waiting for the provider stops
-- waiting for the same reason, and moves the purchase on to the next attempt,
-- when the failed refund is that one: refund_key is the key the failed refund
-- carries, and the waiting one carries the idempotency key of the purchase's
-- current attempt, as paymentprovider.StaffRefundKey spells it. Any other
-- failed refund, such as an earlier one whose notification arrives late or
-- again, leaves it waiting, since a new attempt would send its amount under a
-- new key while the provider may still make the one waiting.
-- A total of nothing is still recorded as an amount rather than as no refund:
-- royalty_uncarried_refunds reads a purchase with an amount, which is how a
-- refund a closed statement already carried is carried back. A dispute keeps
-- its revocation, and so does a purchase whose payment has been disputed,
-- whatever revoked it. Nothing matches a payment of another tenant,
-- another provider, no purchase here, or a total in a currency other than the
-- purchase's, which says nothing comparable to its price.
UPDATE purchases p
SET refunded_amount = LEAST(p.price_at_purchase, sqlc.arg('refunded_amount')::integer),
    refunded_at = CASE
        WHEN sqlc.arg('refunded_amount')::integer >= p.price_at_purchase THEN p.refunded_at
    END,
    revoked_at = CASE
        WHEN sqlc.arg('refunded_amount')::integer < p.price_at_purchase
            AND p.revocation_reason IN ('refund', 'staff')
            AND p.disputed_at IS NULL
            AND p.dispute_lost_at IS NULL THEN NULL
        ELSE p.revoked_at
    END,
    revocation_reason = CASE
        WHEN sqlc.arg('refunded_amount')::integer < p.price_at_purchase
            AND p.revocation_reason IN ('refund', 'staff')
            AND p.disputed_at IS NULL
            AND p.dispute_lost_at IS NULL THEN NULL
        ELSE p.revocation_reason
    END,
    staff_refund_attempt = p.staff_refund_attempt + CASE
        WHEN sqlc.arg('refunded_amount')::integer < p.price_at_purchase
            AND p.revocation_reason = 'staff'
            AND p.disputed_at IS NULL
            AND p.dispute_lost_at IS NULL THEN 1
        WHEN p.staff_refund_requested_amount IS NOT NULL
            AND sqlc.arg('refund_key')::text = format('publira-purchase-refund-%s-%s', p.id, p.staff_refund_attempt) THEN 1
        ELSE 0
    END,
    staff_refund_requested_amount = CASE
        WHEN sqlc.arg('refund_key')::text = format('publira-purchase-refund-%s-%s', p.id, p.staff_refund_attempt) THEN NULL
        ELSE p.staff_refund_requested_amount
    END
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.provider = sqlc.arg('provider')::text
    AND p.provider_payment_id = sqlc.arg('provider_payment_id')::text
    AND p.currency = sqlc.arg('currency')::text
RETURNING p.*;

-- name: HoldUnappliedRefund :exec
-- Keeps a refund whose purchase is not here yet, so the notification that
-- creates the purchase can still apply it. The provider's payment is the
-- identity, so a repeated delivery updates the row rather than adding one.
--
-- A NULL amount means the event reported none, which is applied as a refund of
-- the whole price; it therefore outranks any number on a later merge, as two
-- amounts in different currencies do, since neither can be added to the
-- other, and between two numbers in one currency the larger wins, because the
-- provider reports the total refunded so far.
INSERT INTO unapplied_refunds (
    tenant_id,
    provider,
    provider_payment_id,
    refunded_amount,
    currency
)
VALUES (
    sqlc.arg('tenant_id'),
    sqlc.arg('provider')::text,
    sqlc.arg('provider_payment_id')::text,
    sqlc.narg('refunded_amount')::integer,
    sqlc.narg('currency')::text
)
ON CONFLICT (tenant_id, provider, provider_payment_id) DO
UPDATE
SET refunded_amount = CASE
        WHEN unapplied_refunds.refunded_amount IS NULL
            OR EXCLUDED.refunded_amount IS NULL
            OR unapplied_refunds.currency <> EXCLUDED.currency THEN NULL
        ELSE GREATEST(unapplied_refunds.refunded_amount, EXCLUDED.refunded_amount)
    END,
    currency = CASE
        WHEN unapplied_refunds.refunded_amount IS NULL
            OR EXCLUDED.refunded_amount IS NULL
            OR unapplied_refunds.currency <> EXCLUDED.currency THEN NULL
        ELSE EXCLUDED.currency
    END,
    received_at = NOW();

-- name: ApplyUnappliedRefundToPurchase :one
-- Writes a held refund onto the purchase that has since been created, by the
-- same rules RecordRefundOnPurchase uses. Nothing matches when no refund is
-- held for the payment, which is the ordinary case.
--
-- The held row is left for the caller to delete once this has committed. A
-- crash in between costs a repeat of an update that is idempotent, whereas
-- deleting here would lose the refund if the update never landed.
--
-- previous_amount is the total recorded before this write, as
-- RecordRefundOnPurchase answers it.
WITH held AS (
    SELECT r.tenant_id,
        r.provider,
        r.provider_payment_id,
        r.refunded_amount,
        r.currency
    FROM unapplied_refunds r
    WHERE r.tenant_id = sqlc.arg('tenant_id')
        AND r.provider = sqlc.arg('provider')::text
        AND r.provider_payment_id = sqlc.arg('provider_payment_id')::text
),
refund AS (
    SELECT p.id,
        COALESCE(p.refunded_amount, 0)::integer AS previous_amount,
        LEAST(
            p.price_at_purchase,
            GREATEST(
                COALESCE(p.refunded_amount, 0),
                COALESCE(
                    CASE
                        WHEN held.currency = p.currency THEN held.refunded_amount
                    END,
                    p.price_at_purchase
                )
            )
        ) AS amount
    FROM purchases p
        JOIN held ON held.tenant_id = p.tenant_id
            AND held.provider = p.provider
            AND held.provider_payment_id = p.provider_payment_id
)
UPDATE purchases p
SET refunded_amount = refund.amount,
    refunded_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.refunded_at, NOW())
        ELSE p.refunded_at
    END,
    revoked_at = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revoked_at, NOW())
        ELSE p.revoked_at
    END,
    revocation_reason = CASE
        WHEN refund.amount >= p.price_at_purchase THEN COALESCE(p.revocation_reason, 'refund')
        ELSE p.revocation_reason
    END
FROM refund
WHERE p.id = refund.id
RETURNING sqlc.embed(p), refund.previous_amount;

-- name: ReplaceUnappliedRefund :exec
-- Sets a held refund to the total that stays refunded once one of the refunds
-- it counted has failed, the one place a held amount goes down. Nothing is
-- held for the payment in the ordinary case, and nothing changes then.
UPDATE unapplied_refunds
SET refunded_amount = sqlc.arg('refunded_amount')::integer,
    currency = sqlc.arg('currency')::text,
    received_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text;

-- name: ReleaseUnappliedRefund :exec
DELETE FROM unapplied_refunds
WHERE tenant_id = sqlc.arg('tenant_id')
    AND provider = sqlc.arg('provider')::text
    AND provider_payment_id = sqlc.arg('provider_payment_id')::text;

-- name: RevokePurchaseForStaff :one
-- Revokes a purchase staff are about to refund, before the provider is asked,
-- so that whatever the provider reports about the refund lands on a purchase
-- already revoked. It answers no row when there is nothing for this call to
-- change: staff revoked it already, which a second request racing the first
-- finds once that one commits, the reader's dispute revoked it first, which
-- the dispute keeps, or a refund in part staff asked for is waiting for the
-- provider, whose idempotency key this refund would be sent under. A refund
-- recorded first gives way to staff while its instant stays. It answers the
-- attempt the refund is sent under, as it stands on the row rather than on an
-- earlier read of it, which a refund in part settled since has moved on.
UPDATE purchases
SET revoked_at = COALESCE(revoked_at, NOW()),
    revocation_reason = 'staff'
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND revocation_reason IS DISTINCT FROM 'staff'
    AND revocation_reason IS DISTINCT FROM 'dispute'
    AND staff_refund_requested_amount IS NULL
RETURNING staff_refund_attempt;

-- name: RequestStaffRefundInPart :one
-- Marks a refund in part of amount as asked of the provider, before it is
-- asked, and answers the attempt the request belongs to, whose idempotency key
-- it is sent under. The purchase keeps opening its episode. It answers no row
-- when there is nothing for this call to mark: a refund in part is waiting
-- already, which a second request racing the first finds once that one
-- commits, something revoked the purchase, or the amount no longer leaves part
-- of the price unrefunded.
UPDATE purchases
SET staff_refund_requested_amount = sqlc.arg('amount')::integer
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND staff_refund_requested_amount IS NULL
    AND revocation_reason IS NULL
    AND refunded_at IS NULL
    AND COALESCE(refunded_amount, 0) + sqlc.arg('amount')::integer < price_at_purchase
RETURNING staff_refund_attempt;

-- name: ClearStaffRefundInPart :one
-- Takes back the mark RequestStaffRefundInPart made when the refund it was
-- made for did not happen, and moves the purchase on to staff's next attempt
-- when next_attempt is set: the provider refused or failed the refund, and
-- under the same idempotency key would only answer that again. A mark the
-- provider's notification has cleared since, or another request's, is left
-- alone: the mark is the attempt's as well as the amount's, since a refused
-- request's next attempt can ask for the same amount while a slower request of
-- the refused one is still to hear the refusal.
UPDATE purchases
SET staff_refund_requested_amount = NULL,
    staff_refund_attempt = staff_refund_attempt + CASE WHEN sqlc.arg('next_attempt')::boolean THEN 1 ELSE 0 END
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND staff_refund_attempt = sqlc.arg('attempt')::integer
    AND staff_refund_requested_amount = sqlc.arg('requested_amount')::integer
RETURNING id;

-- name: RecordStaffRefundAttempt :one
-- Adds attempt to the attempts whose refund the audit log holds, for the
-- request that writes that refund's entry in the same transaction. It answers
-- no row when the attempt is there already: another request that heard the
-- same refund wrote its entry, which a request racing that one finds once it
-- commits.
UPDATE purchases
SET staff_refund_recorded_attempts = array_append(staff_refund_recorded_attempts, sqlc.arg('attempt')::integer)
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND NOT sqlc.arg('attempt')::integer = ANY(staff_refund_recorded_attempts)
RETURNING id;

-- name: SettleStaffRefundInPart :one
-- Ends the wait of the refund in part staff asked for under attempt, once the
-- provider has answered that the refund that attempt's key made is on the
-- payment, and moves the purchase on to staff's next attempt, whose key the
-- provider has not answered yet. The refunded amount is the notification's to
-- record. It answers no row when the purchase has moved on from that attempt
-- already, as a repeated notification finds it.
UPDATE purchases
SET staff_refund_requested_amount = NULL,
    staff_refund_attempt = staff_refund_attempt + 1
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND staff_refund_attempt = sqlc.arg('attempt')::integer
    AND staff_refund_requested_amount IS NOT NULL
RETURNING id;
