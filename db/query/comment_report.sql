-- Reader reports on episode comments, and the open-report counter they keep on
-- the comment they are about.
--
-- Expected plans:
--   GetReportableEpisodeCommentForTenant
--     -> episode_comments_tenant_id_id_key
--   CreateEpisodeCommentReport
--     -> episode_comment_reports_tenant_comment_reporter_key for the conflict
--   LockEpisodeCommentForReportCount
--     -> episode_comments_tenant_id_id_key
--   RefreshEpisodeCommentOpenReportCount
--     -> episode_comments_tenant_id_id_key, then
--        episode_comment_reports_tenant_comment_reporter_key for the count
--   AutoHideEpisodeCommentAtReportThreshold
--     -> episode_comments_pkey, then tenant_config_pkey for the threshold
--   ListEpisodeCommentReportsForModerationByCreatedAt*
--     -> idx_episode_comment_reports_tenant_status_created_at with a status
--        filter, idx_episode_comment_reports_tenant_created_at without one
--   GetEpisodeCommentReportForModerationByIDForTenant
--     -> episode_comment_reports_pkey
--   ResolveEpisodeCommentReportByIDForTenant
--     -> episode_comment_reports_pkey
--   RejectOpenEpisodeCommentReportsForComment
--     -> episode_comment_reports_tenant_comment_reporter_key

-- name: GetReportableEpisodeCommentForTenant :one
-- The comment a reader is allowed to report: one that is published, on an
-- episode that is itself public right now. Whether it is comes from
-- published_episode_surfaces for the calling surface, as it does for
-- GetPublishedEpisodeForTenant, so a comment on an episode that has been
-- unpublished since, or that the calling surface may not show, is as absent
-- here as one that never existed.
--
-- Every join carries the tenant because the catalog's foreign keys are
-- single-column: episodes.series_id names a series without naming its tenant.
-- Only the tenant on each side keeps the episode that is being read the same
-- tenant's as the comment.
--
-- The author is returned because a reader may not report their own comment, and
-- that is a decision the caller makes rather than a row this query hides: the
-- two cases are told apart in the answer the reporter gets.
--
-- The episode and the series the joins already visit are returned with it. The
-- staff notification the report raises names what the queue is about, and
-- reading it here keeps the report one round trip.
SELECT c.id,
    c.public_id,
    c.user_id,
    c.episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title
FROM episode_comments c
    JOIN episodes e ON e.tenant_id = c.tenant_id
        AND e.id = c.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.tenant_id = c.tenant_id
        AND s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE c.tenant_id = sqlc.arg('tenant_id')
    AND c.id = sqlc.arg('id')
    AND c.status = 'published'
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.tenant_id = c.tenant_id
            AND pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: CreateEpisodeCommentReport :one
-- One reader's report. A reader who has already reported this comment conflicts
-- with the unique constraint and no row is returned, which is how the caller
-- tells a first report from a repeat without asking first: asking would leave a
-- window in which two concurrent submissions both believed they were the first.
--
-- A repeat is deliberately not an update. The reason and the note are what the
-- reader said the first time, and the report queue is worked from them.
INSERT INTO episode_comment_reports (
    id,
    tenant_id,
    comment_id,
    reporter_user_id,
    reason,
    note
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    sqlc.arg('comment_id'),
    sqlc.arg('reporter_user_id'),
    sqlc.arg('reason'),
    sqlc.narg('note')
)
ON CONFLICT (tenant_id, comment_id, reporter_user_id) DO NOTHING
RETURNING *;

-- name: LockEpisodeCommentForReportCount :exec
-- Serializes the writes that move one comment's open report count, and runs
-- before every RefreshEpisodeCommentOpenReportCount, in a statement of its own.
--
-- The recount cannot take this lock itself. READ COMMITTED freezes a
-- statement's snapshot at its start, so a recount that waited for another
-- transaction's lock on the comment would go on counting the reports as they
-- were before that transaction committed, and two readers reporting at once
-- would leave the counter one short. Waiting here instead means the recount
-- starts after the other transaction has committed, and counts its report.
--
-- NO KEY UPDATE, the lock the recount's own UPDATE takes, rather than UPDATE:
-- the report each of them has just inserted holds a KEY SHARE lock on this row
-- through its foreign key, which FOR UPDATE would wait on, so two reports
-- would each wait for the other.
SELECT id
FROM episode_comments
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('comment_id')
FOR NO KEY UPDATE;

-- name: RefreshEpisodeCommentOpenReportCount :one
-- Recomputes the counter from the reports themselves, in the transaction that
-- just changed one of them, after LockEpisodeCommentForReportCount: that lock
-- is what makes the count include every report committed before it.
--
-- Recomputing rather than adding one is what makes the counter answer the same
-- question after a resolution as after a report: staff deciding on a report
-- lowers it by exactly the rows that stopped being open, and a counter that had
-- drifted for any reason is corrected by the next write instead of staying
-- wrong until someone notices.
UPDATE episode_comments c
SET open_report_count = (
        SELECT COUNT(*)
        FROM episode_comment_reports r
        WHERE r.tenant_id = c.tenant_id
            AND r.comment_id = c.id
            AND r.status = 'open'
    )
WHERE c.tenant_id = sqlc.arg('tenant_id')
    AND c.id = sqlc.arg('comment_id')
RETURNING c.open_report_count;

-- name: AutoHideEpisodeCommentAtReportThreshold :one
-- The tenant's own threshold applied to the comment a report has just moved,
-- in the transaction that moved it.
--
-- The threshold is read and compared inside the statement rather than fetched
-- and checked around it, against the count RefreshEpisodeCommentOpenReportCount
-- has just written under the comment's lock. Of two readers reporting the same
-- comment at once, the second waits for the first's lock and recounts after it
-- commits, so the second sees both reports and hides the comment when the two
-- of them reach the threshold.
-- No row comes back when the comment is still short of the threshold, which is
-- how the caller tells a report that removed a comment from one that did not.
--
-- A threshold of 0 is a tenant that wants no automatic removal, so it matches
-- nothing however many reports arrive. 'published' is named as the state the
-- comment moves from, so a comment staff removed between the report and this
-- statement is not removed a second time under a reason that would rewrite
-- theirs.
--
-- The threshold is read through a sub-select with a fallback rather than by
-- joining tenant_config in, because a comment can exist on a tenant that has
-- no config row: a series overriding series_listings.comment_mode turns
-- commenting on by itself, and nothing about that write creates the tenant's
-- own comment settings. A join would answer that comment with no row at all
-- and leave it the one comment on the site the threshold never reaches.
--
-- The fallback is the default tenant_config.comment_auto_hide_report_threshold
-- carries, so a tenant that has saved nothing is protected by the same number
-- as one that saved the default; change the two together.
UPDATE episode_comments c
SET status = 'hidden',
    hidden_at = NOW(),
    hidden_by = NULL,
    hidden_reason = 'auto_reports',
    updated_at = NOW()
FROM (
        SELECT COALESCE(
                (
                    SELECT tc.comment_auto_hide_report_threshold
                    FROM tenant_config tc
                    WHERE tc.tenant_id = sqlc.arg('tenant_id')
                ),
                3
            ) AS threshold
    ) t
WHERE c.tenant_id = sqlc.arg('tenant_id')
    AND c.id = sqlc.arg('comment_id')
    AND c.status = 'published'
    AND t.threshold > 0
    AND c.open_report_count >= t.threshold
RETURNING c.public_id;

-- name: ListEpisodeCommentReportsForModerationByCreatedAtDesc :many
-- The report queue: one row per report rather than per reported comment,
-- because a report is what staff decide on. A comment several readers reported
-- is therefore here once per report, and open_report_count on it says how many
-- of those are still waiting.
--
-- The reported comment travels with the report, joined the same way
-- ListEpisodeCommentsForModerationByCreatedAtDesc joins it, creator columns
-- included: a report cannot be judged without the text it is about and who
-- wrote it, and the queue offers the removal actions from the same row.
SELECT r.id AS report_id,
    r.reason,
    r.note,
    r.status AS report_status,
    r.created_at AS report_created_at,
    r.resolved_at,
    reporter.public_id AS reporter_public_id,
    reporter.name AS reporter_name,
    c.id,
    c.public_id,
    c.body,
    c.status,
    c.hidden_reason,
    c.created_at,
    c.published_at,
    c.hidden_at,
    c.withdrawn_at,
    c.open_report_count,
    u.public_id AS author_public_id,
    u.name AS author_name,
    c.user_id AS author_user_id,
    EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    ) AS author_is_staff,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title,
    cc.id AS creator_id,
    cc.public_id AS creator_public_id,
    cc.name AS creator_name
FROM episode_comment_reports r
    JOIN episode_comments c ON c.tenant_id = r.tenant_id
        AND c.id = r.comment_id
    JOIN users reporter ON reporter.tenant_id = r.tenant_id
        AND reporter.id = r.reporter_user_id
    JOIN users u ON u.tenant_id = c.tenant_id
        AND u.id = c.user_id
    JOIN episodes e ON e.tenant_id = c.tenant_id
        AND e.id = c.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.tenant_id = e.tenant_id
        AND s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
    LEFT JOIN creators cc ON cc.id = credited_creator_of_account(c.tenant_id, c.user_id, c.episode_id)
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND (sqlc.narg('status')::text IS NULL OR r.status = sqlc.narg('status')::text)
    AND (
        sqlc.narg('cursor_created_at')::timestamptz IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.created_at, r.id) <= (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.created_at, r.id) < (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.created_at DESC,
    r.id DESC
LIMIT sqlc.arg('limit');

-- name: ListEpisodeCommentReportsForModerationByCreatedAtAsc :many
-- The previous-page half of ListEpisodeCommentReportsForModerationByCreatedAtDesc.
-- The handler reverses the returned rows to preserve the newest-first order.
SELECT r.id AS report_id,
    r.reason,
    r.note,
    r.status AS report_status,
    r.created_at AS report_created_at,
    r.resolved_at,
    reporter.public_id AS reporter_public_id,
    reporter.name AS reporter_name,
    c.id,
    c.public_id,
    c.body,
    c.status,
    c.hidden_reason,
    c.created_at,
    c.published_at,
    c.hidden_at,
    c.withdrawn_at,
    c.open_report_count,
    u.public_id AS author_public_id,
    u.name AS author_name,
    c.user_id AS author_user_id,
    EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    ) AS author_is_staff,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title,
    cc.id AS creator_id,
    cc.public_id AS creator_public_id,
    cc.name AS creator_name
FROM episode_comment_reports r
    JOIN episode_comments c ON c.tenant_id = r.tenant_id
        AND c.id = r.comment_id
    JOIN users reporter ON reporter.tenant_id = r.tenant_id
        AND reporter.id = r.reporter_user_id
    JOIN users u ON u.tenant_id = c.tenant_id
        AND u.id = c.user_id
    JOIN episodes e ON e.tenant_id = c.tenant_id
        AND e.id = c.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.tenant_id = e.tenant_id
        AND s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
    LEFT JOIN creators cc ON cc.id = credited_creator_of_account(c.tenant_id, c.user_id, c.episode_id)
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND (sqlc.narg('status')::text IS NULL OR r.status = sqlc.narg('status')::text)
    AND (
        sqlc.narg('cursor_created_at')::timestamptz IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.created_at, r.id) >= (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.created_at, r.id) > (
                sqlc.narg('cursor_created_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.created_at ASC,
    r.id ASC
LIMIT sqlc.arg('limit');

-- name: GetEpisodeCommentReportForModerationByIDForTenant :one
-- One report in the shape the queue returns. A decision reads it before acting
-- and again after writing, so the answer describes the stored rows rather than
-- what the transition was assumed to produce.
SELECT r.id AS report_id,
    r.reason,
    r.note,
    r.status AS report_status,
    r.created_at AS report_created_at,
    r.resolved_at,
    reporter.public_id AS reporter_public_id,
    reporter.name AS reporter_name,
    c.id,
    c.public_id,
    c.body,
    c.status,
    c.hidden_reason,
    c.created_at,
    c.published_at,
    c.hidden_at,
    c.withdrawn_at,
    c.open_report_count,
    u.public_id AS author_public_id,
    u.name AS author_name,
    c.user_id AS author_user_id,
    EXISTS (
        SELECT 1
        FROM tenant_user_roles tur
        WHERE tur.user_id = u.id
    ) AS author_is_staff,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title,
    cc.id AS creator_id,
    cc.public_id AS creator_public_id,
    cc.name AS creator_name
FROM episode_comment_reports r
    JOIN episode_comments c ON c.tenant_id = r.tenant_id
        AND c.id = r.comment_id
    JOIN users reporter ON reporter.tenant_id = r.tenant_id
        AND reporter.id = r.reporter_user_id
    JOIN users u ON u.tenant_id = c.tenant_id
        AND u.id = c.user_id
    JOIN episodes e ON e.tenant_id = c.tenant_id
        AND e.id = c.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.tenant_id = e.tenant_id
        AND s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
    LEFT JOIN creators cc ON cc.id = credited_creator_of_account(c.tenant_id, c.user_id, c.episode_id)
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.id = sqlc.arg('id');

-- name: ResolveEpisodeCommentReportByIDForTenant :one
-- Staff deciding one report, either way. It names 'open' as the state it moves
-- from, so a report a second moderator decided in between returns no row and
-- the caller answers "already decided" rather than overwriting the first
-- decision.
--
-- The comment is untouched here: agreeing with a report is not the same act as
-- removing what it is about. Only the counter follows, through
-- RefreshEpisodeCommentOpenReportCount in the same transaction.
UPDATE episode_comment_reports
SET status = sqlc.arg('status')::text,
    resolved_at = NOW(),
    resolved_by = sqlc.arg('resolved_by')::uuid
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND status = 'open'
RETURNING *;

-- name: RejectOpenEpisodeCommentReportsForComment :execrows
-- Every open report on one comment, decided at once by a restore.
--
-- Putting a removed comment back is staff saying the comment stands, so the
-- reports against it do not; leaving them open would let the same reports carry
-- the comment past the removal threshold again the moment it came back.
UPDATE episode_comment_reports
SET status = 'rejected',
    resolved_at = NOW(),
    resolved_by = sqlc.arg('resolved_by')::uuid
WHERE tenant_id = sqlc.arg('tenant_id')
    AND comment_id = sqlc.arg('comment_id')
    AND status = 'open';
