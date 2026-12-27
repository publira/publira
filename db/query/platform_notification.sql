-- name: CreatePlatformNotification :one
INSERT INTO platform_notifications (
    id,
    platform_user_id,
    notification_type,
    subject_key,
    payload
)
VALUES (
    sqlc.arg('id'),
    sqlc.arg('platform_user_id'),
    sqlc.arg('notification_type'),
    sqlc.arg('subject_key'),
    sqlc.arg('payload')
)
ON CONFLICT (platform_user_id, notification_type, subject_key) DO NOTHING
RETURNING *;

-- name: ListPlatformNotificationsForUserDesc :many
SELECT
    n.id,
    n.platform_user_id,
    n.notification_type,
    n.subject_key,
    n.payload,
    n.created_at,
    (nr.platform_notification_id IS NOT NULL)::bool AS is_read,
    nr.read_at
FROM platform_notifications n
    LEFT JOIN platform_notification_reads nr ON nr.platform_notification_id = n.id
    AND nr.platform_user_id = sqlc.arg('platform_user_id')
WHERE n.platform_user_id = sqlc.arg('platform_user_id')
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (n.created_at, n.id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (n.created_at, n.id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY n.created_at DESC, n.id DESC
LIMIT sqlc.arg('limit');

-- name: ListPlatformNotificationsForUserAsc :many
SELECT
    n.id,
    n.platform_user_id,
    n.notification_type,
    n.subject_key,
    n.payload,
    n.created_at,
    (nr.platform_notification_id IS NOT NULL)::bool AS is_read,
    nr.read_at
FROM platform_notifications n
    LEFT JOIN platform_notification_reads nr ON nr.platform_notification_id = n.id
    AND nr.platform_user_id = sqlc.arg('platform_user_id')
WHERE n.platform_user_id = sqlc.arg('platform_user_id')
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (n.created_at, n.id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (n.created_at, n.id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY n.created_at ASC, n.id ASC
LIMIT sqlc.arg('limit');

-- name: CountUnreadPlatformNotificationsForUser :one
SELECT COUNT(*)::int AS unread_count
FROM platform_notifications n
WHERE n.platform_user_id = sqlc.arg('platform_user_id')
    AND NOT EXISTS (
        SELECT 1
        FROM platform_notification_reads nr
        WHERE nr.platform_notification_id = n.id
            AND nr.platform_user_id = sqlc.arg('platform_user_id')
    );

-- name: MarkPlatformNotificationAsRead :one
INSERT INTO platform_notification_reads (platform_notification_id, platform_user_id, read_at)
SELECT n.id, sqlc.arg('platform_user_id'), NOW()
FROM platform_notifications n
WHERE n.id = sqlc.arg('id')
    AND n.platform_user_id = sqlc.arg('platform_user_id')
ON CONFLICT (platform_notification_id, platform_user_id) DO UPDATE
SET read_at = platform_notification_reads.read_at
RETURNING *;

-- name: MarkAllPlatformNotificationsAsRead :execrows
INSERT INTO platform_notification_reads (platform_notification_id, platform_user_id, read_at)
SELECT n.id, sqlc.arg('platform_user_id'), NOW()
FROM platform_notifications n
WHERE n.platform_user_id = sqlc.arg('platform_user_id')
    AND NOT EXISTS (
        SELECT 1
        FROM platform_notification_reads nr
        WHERE nr.platform_notification_id = n.id
            AND nr.platform_user_id = sqlc.arg('platform_user_id')
    )
ON CONFLICT (platform_notification_id, platform_user_id) DO NOTHING;
