-- The attempts to hand a notification mail to a relay, and the reports of a
-- bounce or a complaint matched to them.
--
-- Expected plans:
--   Get...Delivery -> notification_email_deliveries_message_id_key
--   Mark...        -> notification_email_deliveries_pkey
--   ...SentBefore  -> idx_notification_email_deliveries_sent_at

-- name: CreateNotificationEmailDelivery :one
-- Records one attempt before it is made, so a report that arrives while the
-- relay is still answering finds it. sent_at is the database's clock, the one
-- users.email_proven_at and users.email_changed_at are compared with.
INSERT INTO notification_email_deliveries (
    id,
    tenant_id,
    user_id,
    message_id,
    relay,
    email
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('user_id'),
    sqlc.arg('message_id'),
    sqlc.arg('relay'),
    sqlc.arg('email')
)
RETURNING sent_at;

-- name: GetTenantRelayEmailDelivery :one
-- The delivery a report that arrived at a tenant's own endpoint names: one the
-- tenant sent through its own relay, to the address reported.
SELECT id, tenant_id, user_id, email, sent_at
FROM notification_email_deliveries
WHERE tenant_id = sqlc.arg('tenant_id')
    AND relay = 'tenant'
    AND message_id = sqlc.arg('message_id')
    AND lower(email) = lower(sqlc.arg('recipient')::text);

-- name: GetPlatformRelayEmailDeliveryAcrossTenants :one
-- The delivery a report that arrived at the platform's endpoint names: one any
-- tenant sent through the platform's relay, to the address reported.
SELECT id, tenant_id, user_id, email, sent_at
FROM notification_email_deliveries
WHERE relay = 'platform'
    AND message_id = sqlc.arg('message_id')
    AND lower(email) = lower(sqlc.arg('recipient')::text);

-- name: MarkNotificationEmailDeliveryBounced :execrows
-- Claims the delivery's one bounce. No row is a report delivered again.
UPDATE notification_email_deliveries
SET bounced_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND bounced_at IS NULL;

-- name: MarkNotificationEmailDeliveryComplained :execrows
-- Claims the delivery's one complaint. No row is a report delivered again.
UPDATE notification_email_deliveries
SET complained_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND complained_at IS NULL;

-- name: CountNotificationEmailDeliveriesSentBeforeAcrossTenants :one
-- How many deliveries DeleteNotificationEmailDeliveriesSentBeforeAcrossTenants
-- would take.
SELECT count(*)::bigint AS count
FROM notification_email_deliveries
WHERE sent_at < sqlc.arg('cutoff');

-- name: DeleteNotificationEmailDeliveriesSentBeforeAcrossTenants :execrows
-- Deletes at most chunk_size of the deliveries sent before the cutoff, across
-- every tenant, oldest first. SKIP LOCKED leaves one a report is being applied
-- to for the next run.
WITH expired AS (
    SELECT s.id
    FROM notification_email_deliveries s
    WHERE s.sent_at < sqlc.arg('cutoff')
    ORDER BY s.sent_at
    LIMIT sqlc.arg('chunk_size') FOR
    UPDATE SKIP LOCKED
)
DELETE FROM notification_email_deliveries d USING expired
WHERE d.id = expired.id;
