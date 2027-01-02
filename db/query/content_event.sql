-- The content_events log: the views and ratings a reader's request files into
-- it, and the projections that file a purchase, a completed read, or a comment
-- from the table that is the source of truth for it. content_stats.sql counts
-- the log per day, and content_event_purge.sql deletes it past its retention.
--
-- Expected plan (an empty table may still seq-scan; SET enable_seqscan = off
-- in the integration test confirms the index is eligible):
--   InsertDebouncedEpisodeViewEvent
--     -> idx_content_events_episode_view_debounce

-- Fixed 30-minute epoch bucket. Same actor + episode + bucket is a no-op.
-- :one returns no rows on conflict (same as CreateNotification).
-- name: InsertDebouncedEpisodeViewEvent :one
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    anonymous_id,
    series_id,
    episode_id,
    debounce_bucket,
    payload,
    occurred_at
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    'episode_view',
    sqlc.narg('user_id'),
    sqlc.narg('anonymous_id'),
    sqlc.arg('series_id')::uuid,
    sqlc.arg('episode_id')::uuid,
    sqlc.arg('debounce_bucket')::bigint,
    sqlc.arg('payload'),
    sqlc.arg('occurred_at')
)
ON CONFLICT (tenant_id, event_type, episode_id, actor_key, debounce_bucket)
WHERE event_type = 'episode_view'
DO NOTHING
RETURNING *;

-- name: InsertDebouncedSeriesViewEvent :one
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    anonymous_id,
    series_id,
    debounce_bucket,
    payload,
    occurred_at
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    'series_view',
    sqlc.narg('user_id'),
    sqlc.narg('anonymous_id'),
    sqlc.arg('series_id')::uuid,
    sqlc.arg('debounce_bucket')::bigint,
    sqlc.arg('payload'),
    sqlc.arg('occurred_at')
)
ON CONFLICT (tenant_id, event_type, series_id, actor_key, debounce_bucket)
WHERE event_type = 'series_view'
DO NOTHING
RETURNING *;

-- Projects the provider-confirmed purchase, found by the checkout it was
-- created from, without trusting webhook metadata for the actor or content
-- target. purchases stays the source of truth: its user is copied directly and
-- the episode resolves its owning series. A retry is a no-op after the source
-- unique index has accepted the first event.
--
-- The daily stats rebuild (internal/contentstats) counts purchases from the
-- purchases table directly. Do not add these events to that count, or every
-- purchase will be counted twice.
-- name: ProjectPurchaseContentEvent :one
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    series_id,
    episode_id,
    source_table,
    source_id,
    payload,
    occurred_at
)
SELECT
    sqlc.arg('id'),
    p.tenant_id,
    'purchase',
    p.user_id,
    e.series_id,
    p.episode_id,
    'purchases',
    p.id,
    '{}'::jsonb,
    p.purchased_at
FROM purchases p
JOIN episodes e
    ON e.tenant_id = p.tenant_id
    AND e.id = p.episode_id
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.provider = sqlc.arg('provider')::text
    AND p.provider_checkout_id = sqlc.arg('provider_checkout_id')::text
ON CONFLICT (tenant_id, source_table, source_id)
WHERE source_id IS NOT NULL
DO NOTHING
RETURNING *;

-- Projects a store purchase the way ProjectPurchaseContentEvent projects a
-- provider one, found by the purchase's own ID since a store purchase has no
-- checkout.
-- name: ProjectPurchaseContentEventByID :one
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    series_id,
    episode_id,
    source_table,
    source_id,
    payload,
    occurred_at
)
SELECT
    sqlc.arg('id'),
    p.tenant_id,
    'purchase',
    p.user_id,
    e.series_id,
    p.episode_id,
    'purchases',
    p.id,
    '{}'::jsonb,
    p.purchased_at
FROM purchases p
JOIN episodes e
    ON e.tenant_id = p.tenant_id
    AND e.id = p.episode_id
WHERE p.tenant_id = sqlc.arg('tenant_id')
    AND p.id = sqlc.arg('purchase_id')
ON CONFLICT (tenant_id, source_table, source_id)
WHERE source_id IS NOT NULL
DO NOTHING
RETURNING *;

-- Projects one member's first completed read as the analytics event for that
-- read. episode_reads stays the source of truth for the business state: its
-- user, episode, and first read time are copied, and the owning series is
-- resolved from the catalog rather than taken from the caller.
--
-- The pair (source_table, source_id) is what makes this replayable. A repeated
-- notification returns the same episode_reads row, so the projection lands on
-- the same source key and the unique index turns the second attempt into a
-- no-op. Nothing here depends on knowing whether the read row was new.
--
-- A reader who removed the episode from their history and finished it again has
-- a new read row, under a new source key. Each member counts once for each
-- episode they finish, so that read files nothing. removed_episode_reads is
-- what tells, rather than the event of the first read, which the purge deletes
-- once it is past the retention period.
-- name: ProjectEpisodeCompleteEvent :one
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    series_id,
    episode_id,
    source_table,
    source_id,
    payload,
    occurred_at
)
SELECT
    sqlc.arg('id'),
    r.tenant_id,
    'episode_complete',
    r.user_id,
    e.series_id,
    r.episode_id,
    'episode_reads',
    r.id,
    '{}'::jsonb,
    r.read_at
FROM episode_reads r
JOIN episodes e
    ON e.tenant_id = r.tenant_id
    AND e.id = r.episode_id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND r.episode_id = sqlc.arg('episode_id')
    AND NOT EXISTS (
        SELECT 1
        FROM removed_episode_reads rr
        WHERE rr.tenant_id = r.tenant_id
            AND rr.user_id = r.user_id
            AND rr.episode_id = r.episode_id
    )
ON CONFLICT (tenant_id, source_table, source_id)
WHERE source_id IS NOT NULL
DO NOTHING
RETURNING *;

-- Reconciles episode_reads rows whose projection never landed, across every
-- tenant. The request path writes the event outside the transaction that
-- stored the read and swallows its failure, so a completion can outlive its
-- event; this is how that gap closes.
--
-- The anti-join and the unique index answer the same question at different
-- times, and both are needed: the anti-join keeps the statement from proposing
-- rows that already exist, and ON CONFLICT keeps a concurrent request-path
-- write from turning this run into a duplicate key error. Ordering by read_at
-- makes a run resumable — every batch takes the oldest unprojected reads — so
-- repeated runs converge instead of revisiting the same window.
--
-- Both counts come back because they answer different questions and can differ.
-- candidate_count is how many unprojected reads this batch claimed, and is what
-- tells the caller whether the backlog is exhausted; inserted_count is how many
-- events were actually written. A request-path write that lands between this
-- statement's select and its insert makes the second smaller than the first, so
-- a caller that looped on inserted_count would stop with reads still pending.
--
-- A read older than the furthest cutoff the content event purge has applied to
-- its tenant is left alone. Its event is one the purge deleted while
-- episode_reads kept the row, so without the bound every such read would look
-- unprojected again, and each day's purge and the next run would delete and
-- re-file the whole history past the retention period. The purge records the
-- cutoff before it deletes anything, so no run sees a read whose event is
-- already gone as pending.
--
-- A read its reader has removed from their history since is a candidate as
-- well, from removed_episode_reads and under the id it had, so a removal loses
-- no completion whose event was still missing. A later read of that episode is
-- left alone, as ProjectEpisodeCompleteEvent leaves it.
--
-- id is uuidv7() rather than a value passed in because the statement inserts a
-- whole batch; content_events ids are UUIDv7 so that events sharing an
-- occurred_at still order by when they were recorded.
-- name: ProjectPendingEpisodeCompleteEvents :one
WITH unprojected AS (
    SELECT er.id, er.tenant_id, er.user_id, er.episode_id, er.read_at
    FROM episode_reads er
    WHERE NOT EXISTS (
        SELECT 1
        FROM content_events ce
        WHERE ce.tenant_id = er.tenant_id
            AND ce.source_table = 'episode_reads'
            AND ce.source_id = er.id
    )
    UNION ALL
    SELECT rr.id, rr.tenant_id, rr.user_id, rr.episode_id, rr.read_at
    FROM removed_episode_reads rr
    WHERE NOT EXISTS (
        SELECT 1
        FROM content_events ce
        WHERE ce.tenant_id = rr.tenant_id
            AND ce.source_table = 'episode_reads'
            AND ce.source_id = rr.id
    )
), candidates AS (
    SELECT r.id,
        r.tenant_id,
        r.user_id,
        r.episode_id,
        r.read_at,
        e.series_id
    FROM unprojected r
    JOIN episodes e
        ON e.tenant_id = r.tenant_id
        AND e.id = r.episode_id
    WHERE NOT EXISTS (
            SELECT 1
            FROM removed_episode_reads earlier
            WHERE earlier.tenant_id = r.tenant_id
                AND earlier.user_id = r.user_id
                AND earlier.episode_id = r.episode_id
                AND earlier.id <> r.id
        )
        AND NOT EXISTS (
            SELECT 1
            FROM content_event_purges cep
            WHERE cep.tenant_id = r.tenant_id
                AND r.read_at < cep.purged_before
        )
    ORDER BY r.read_at, r.id
    LIMIT sqlc.arg('limit')
), inserted AS (
    INSERT INTO content_events (
        id,
        tenant_id,
        event_type,
        user_id,
        series_id,
        episode_id,
        source_table,
        source_id,
        payload,
        occurred_at
    )
    SELECT
        uuidv7(),
        c.tenant_id,
        'episode_complete',
        c.user_id,
        c.series_id,
        c.episode_id,
        'episode_reads',
        c.id,
        '{}'::jsonb,
        c.read_at
    FROM candidates c
    ON CONFLICT (tenant_id, source_table, source_id)
    WHERE source_id IS NOT NULL
    DO NOTHING
    RETURNING 1
)
SELECT (SELECT count(*) FROM candidates)::bigint AS candidate_count,
    (SELECT count(*) FROM inserted)::bigint AS inserted_count;

-- Projects one comment's publication as the analytics event for that comment.
-- episode_comments stays the source of truth: the author, the episode and the
-- moment the comment became public are copied from the row, and the owning
-- series is resolved from the catalog rather than taken from the caller.
--
-- Only a 'published' row is projected, so a comment still waiting for approval
-- files nothing; the status CHECK on the table is what guarantees such a row
-- carries the published_at this event occurs at. A comment removed afterwards
-- keeps the event it already earned, because content_events is the history of
-- what happened rather than of what still stands — content_daily_stats counts
-- comments from episode_comments for exactly that reason.
--
-- The pair (source_table, source_id) is what makes this replayable: approval
-- and the immediate-mode insert both land on the comment's own id, so a second
-- attempt is turned into a no-op by the unique index.
-- name: ProjectCommentContentEvent :one
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    series_id,
    episode_id,
    source_table,
    source_id,
    payload,
    occurred_at
)
SELECT
    sqlc.arg('id'),
    c.tenant_id,
    'comment',
    c.user_id,
    e.series_id,
    c.episode_id,
    'episode_comments',
    c.id,
    '{}'::jsonb,
    c.published_at
FROM episode_comments c
JOIN episodes e
    ON e.tenant_id = c.tenant_id
    AND e.id = c.episode_id
WHERE c.tenant_id = sqlc.arg('tenant_id')
    AND c.id = sqlc.arg('comment_id')
    AND c.status = 'published'
ON CONFLICT (tenant_id, source_table, source_id)
WHERE source_id IS NOT NULL
DO NOTHING
RETURNING *;

-- name: InsertRatingEvent :one
-- One press of the rating control, carrying the points it added rather than
-- the score the reader now stands at: the day's rating_sum is what readers gave
-- that day, and episode_ratings is where the score they stand at lives.
--
-- Append-only, so a reader who presses again files another event and the day
-- keeps both. Nothing is ever taken back, which is why there is no query here
-- reading the latest event per actor: the current score is a row, not a
-- reduction over the log.
INSERT INTO content_events (
    id,
    tenant_id,
    event_type,
    user_id,
    series_id,
    episode_id,
    rating_score,
    occurred_at
) VALUES (
    sqlc.arg('id'),
    sqlc.arg('tenant_id'),
    'rating',
    sqlc.arg('user_id')::uuid,
    sqlc.arg('series_id')::uuid,
    sqlc.narg('episode_id'),
    sqlc.arg('rating_score')::smallint,
    sqlc.arg('occurred_at')
)
RETURNING *;
