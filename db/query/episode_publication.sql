-- name: ListEpisodesReadyToPublishWithTenantInfoAcrossTenants :many
SELECT el.episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    t.id AS tenant_id,
    t.public_id AS tenant_public_id,
    t.name AS tenant_name,
    t.domain AS tenant_domain
FROM episode_listings el
    JOIN episodes e ON e.id = el.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
    JOIN tenants t ON t.id = el.tenant_id
WHERE el.status = 'scheduled'
    AND el.scheduled_at IS NOT NULL
    AND el.scheduled_at <= NOW()
    AND episode_review_cleared(el.tenant_id, el.review_approved_at)
    AND episode_has_pages(el.tenant_id, el.episode_id);

-- name: GetNextEpisodeScheduledAt :one
-- When the next episode of a series is to be published, for readers on one
-- surface. It counts the episodes
-- ListEpisodesReadyToPublishWithTenantInfoAcrossTenants lists once their time
-- comes, so readers are never given the time of an episode that would not be
-- published at it. A series with none answers no row.
SELECT el.scheduled_at::timestamptz AS scheduled_at
FROM episodes e
    JOIN episode_listings el ON el.tenant_id = e.tenant_id
        AND el.episode_id = e.id
    JOIN episode_surfaces es ON es.tenant_id = e.tenant_id
        AND es.episode_id = e.id
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    AND es.surface = sqlc.arg('surface')::text
    AND el.status = 'scheduled'
    AND el.scheduled_at IS NOT NULL
    AND episode_review_cleared(el.tenant_id, el.review_approved_at)
    AND episode_has_pages(el.tenant_id, el.episode_id)
ORDER BY el.scheduled_at ASC
LIMIT 1;

-- name: GetPublishedEpisodeForFollowerNotification :one
-- Worker read: what the episode_published notification of an episode the
-- console published at once says. An episode that is no longer published by
-- the time the event drains answers no row, so its followers are not told.
SELECT e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
    JOIN episode_listings el ON el.episode_id = e.id
WHERE e.tenant_id = $1
    AND e.id = $2
    AND el.status = 'published';

-- name: MarkEpisodePublished :execrows
-- The scheduled publication job's promotion of an episode it listed as due.
-- The job lists before it publishes, so the listing is matched again here: one
-- the console published, took back to a draft, moved later, sent back to
-- review, or took the last page of in between counts no row and is left as the
-- console saved it.
UPDATE episode_listings
SET status = 'published',
    published_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id')
    AND status = 'scheduled'
    AND scheduled_at <= NOW()
    AND episode_review_cleared(tenant_id, review_approved_at)
    AND episode_has_pages(tenant_id, episode_id);

-- name: LockEpisodeListingForScheduleSave :exec
-- Locks the listing a save of its publish schedule is about to replace, in the
-- save's transaction and ahead of it. A publication the job has written but not
-- committed holds the save here until it commits, so the save's own statement
-- then reads the listing as published and reports taking that publication back.
-- Without the lock the statement would wait inside itself and still read the
-- listing it started on, which was not published yet.
SELECT 1
FROM episode_listings
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id')
FOR UPDATE;

-- name: UpdateEpisodePublishScheduleByIDForTenant :one
-- Taking the episode off the site settles what it owed: no reader can open it,
-- and the publication that puts it back owes its own announcement if its
-- series is still not public then.
--
-- A draft has no time to review, so taking an episode back to one clears its
-- review state as well; the rounds already decided stay in episode_reviews.
--
-- withdraws_publication answers whether the episode was published, so that
-- this save takes it off the site, and withdrawn_published_at is the instant
-- of the publication it takes back. The old row is read through the
-- self-join, which sees it as it was when this statement started, so the
-- caller locks the listing first with LockEpisodeListingForScheduleSave. An id
-- naming no episode answers no row.
UPDATE episode_listings el
SET status = CASE
        WHEN sqlc.narg('scheduled_at')::timestamptz IS NULL THEN 'draft'
        ELSE 'scheduled'
    END,
    scheduled_at = sqlc.narg('scheduled_at')::timestamptz,
    published_at = CASE
        WHEN sqlc.narg('scheduled_at')::timestamptz IS NULL THEN NULL
        ELSE el.published_at
    END,
    announcement_owed = false,
    review_state = CASE
        WHEN sqlc.narg('scheduled_at')::timestamptz IS NULL THEN NULL
        ELSE el.review_state
    END,
    review_approved_at = CASE
        WHEN sqlc.narg('scheduled_at')::timestamptz IS NULL THEN NULL
        ELSE el.review_approved_at
    END
FROM episodes e
    JOIN series s ON s.id = e.series_id,
    episode_listings old
WHERE el.episode_id = e.id
    AND old.episode_id = el.episode_id
    AND s.tenant_id = sqlc.arg('tenant_id')
    AND e.id = sqlc.arg('id')
RETURNING (old.status = 'published')::boolean AS withdraws_publication,
    old.published_at AS withdrawn_published_at;

-- name: PublishEpisodeNowByIDForTenant :one
-- The console's publication of an episode given a time that has already
-- passed: what MarkEpisodePublished does once the time is reached, done in the
-- write that saves it. An episode with no body, neither pages nor text, is
-- scheduled for that time instead, as a time still ahead would schedule it, and
-- the scheduled publication job publishes it once its body is there.
--
-- published answers whether this write published the episode, which is what
-- tells the caller its followers have news. An episode already published is
-- left as it is, its published_at included, so it answers no row, as an id
-- naming no episode does.
UPDATE episode_listings el
SET status = CASE
        WHEN episode_has_pages(el.tenant_id, el.episode_id) THEN 'published'
        ELSE 'scheduled'
    END,
    scheduled_at = sqlc.arg('scheduled_at')::timestamptz,
    published_at = CASE
        WHEN episode_has_pages(el.tenant_id, el.episode_id) THEN NOW()
        ELSE el.published_at
    END
FROM episodes e
    JOIN series s ON s.id = e.series_id
WHERE el.episode_id = e.id
    AND s.tenant_id = sqlc.arg('tenant_id')
    AND e.id = sqlc.arg('id')
    AND el.status <> 'published'
RETURNING (el.status = 'published')::boolean AS published;

-- name: OweEpisodeAnnouncementWhileSeriesHidden :exec
-- Run in the transaction that publishes the episode, by the scheduled
-- publication job and by the console alike: an episode published while its
-- series is not public owes its followers the announcement the fan-out cannot
-- make yet, and publishing the series later makes it. Recorded with the
-- publication rather than by the fan-out that drains after it, so a series
-- published in between still finds the debt.
--
-- Only a series that is not public owes one. An episode published into a
-- public series but shown on no surface is not announced later when it is
-- shown, so it owes nothing.
UPDATE episode_listings el
SET announcement_owed = true
FROM episodes e
    JOIN series s ON s.tenant_id = e.tenant_id
        AND s.id = e.series_id
WHERE el.tenant_id = sqlc.arg('tenant_id')
    AND el.episode_id = sqlc.arg('episode_id')
    AND e.tenant_id = el.tenant_id
    AND e.id = el.episode_id
    AND el.status = 'published'
    AND NOT (
        s.is_published
        AND s.published_at IS NOT NULL
        AND s.published_at <= NOW()
    );

-- name: RedateEpisodesForSeriesPublication :many
-- The episodes a series becoming public owes an announcement: published while
-- no reader could open them, so their followers were never told, and open to a
-- reader now. Each is dated from the series' publication instant, because no
-- reader could open it before then, unless its own publication came later
-- still, as it does under a series saved with an instant in the past.
--
-- The answer is the episodes the caller queues an announcement for, with the
-- instant that names this publication of the series; the caller then clears
-- what they owed with ClearEpisodeAnnouncementsOwed. Until it does, a second
-- run dates them to the same instant and answers them again, so a caller that
-- failed in between is retried in full. An episode already announced while the
-- series was public before owes nothing, so it is not among them and keeps its
-- date. A series that is not public yet answers no row, and the
-- apply-series-publications job asks again once its instant has passed.
UPDATE episode_listings el
SET published_at = GREATEST(el.published_at, s.published_at)
FROM series s
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('series_id')
    AND el.tenant_id = s.tenant_id
    AND el.announcement_owed
    AND el.episode_id IN (
        SELECT pes.episode_id
        FROM published_episode_surfaces pes
        WHERE pes.tenant_id = sqlc.arg('tenant_id')
            AND pes.series_id = sqlc.arg('series_id')
    )
RETURNING el.episode_id,
    s.published_at::timestamptz AS series_published_at;

-- name: ClearEpisodeAnnouncementsOwed :exec
-- The episodes RedateEpisodesForSeriesPublication answered, once their
-- announcements are queued: the outbox owns them from there.
UPDATE episode_listings
SET announcement_owed = false
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = ANY(sqlc.arg('episode_ids')::uuid[]);

-- name: ListEpisodesByPublicationTimeForTenantAsc :many
-- The console's publishing schedule: every episode of the tenant, across its
-- series, whose publication falls in [from_time, to_time). A scheduled episode
-- is placed at the time it is to be published, and a published one at the
-- time it was, which is later than the time it was scheduled for when the
-- worker reached it late.
--
-- The list is (publication time, id) ascending; the id is the UUIDv7 that
-- keeps episodes published at one instant in creation order. The Desc query
-- reads the page before a token, and the handler flips its rows back. Cursor
-- rules: proto/README.md.
--
-- Both queries spell the publication time as the CASE that
-- idx_episode_listings_tenant_publication indexes, and key on el.episode_id
-- rather than e.id, so a page reads the index in order and stops at its limit.
SELECT el.episode_id AS id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title,
    el.status,
    el.review_state,
    (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END)::timestamptz AS published_at
FROM episode_listings el
    JOIN episodes e ON e.tenant_id = el.tenant_id
        AND e.id = el.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.tenant_id = e.tenant_id
        AND s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE el.tenant_id = sqlc.arg('tenant_id')
    AND el.status IN ('scheduled', 'published')
    AND (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) >= sqlc.arg('from_time')::timestamptz
    AND (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) < sqlc.arg('to_time')::timestamptz
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) >= (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) > (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) ASC,
    el.episode_id ASC
LIMIT sqlc.arg('limit');

-- name: ListEpisodesByPublicationTimeForTenantDesc :many
-- ListEpisodesByPublicationTimeForTenantAsc read backwards from a token.
SELECT el.episode_id AS id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title,
    el.status,
    el.review_state,
    (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END)::timestamptz AS published_at
FROM episode_listings el
    JOIN episodes e ON e.tenant_id = el.tenant_id
        AND e.id = el.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.tenant_id = e.tenant_id
        AND s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
WHERE el.tenant_id = sqlc.arg('tenant_id')
    AND el.status IN ('scheduled', 'published')
    AND (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) >= sqlc.arg('from_time')::timestamptz
    AND (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) < sqlc.arg('to_time')::timestamptz
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) <= (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND ((CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END), el.episode_id) < (sqlc.narg('cursor_published_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY (CASE WHEN el.status = 'published' THEN el.published_at ELSE el.scheduled_at END) DESC,
    el.episode_id DESC
LIMIT sqlc.arg('limit');
