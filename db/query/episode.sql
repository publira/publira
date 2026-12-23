-- name: CreateEpisodeBase :one
INSERT INTO episodes (
        id,
        series_id,
        public_id,
        order_index,
        tenant_id,
        availability,
        purchase_availability
    )
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: UpsertEpisodeListing :one
INSERT INTO episode_listings (
        episode_id,
        price,
        reading_period_hours,
        rental_price,
        rental_period_hours,
        preview_page_count,
        status,
        scheduled_at,
        published_at,
        tenant_id
    )
VALUES (
        sqlc.arg('episode_id'),
        sqlc.arg('price'),
        sqlc.narg('reading_period_hours'),
        sqlc.narg('rental_price'),
        sqlc.narg('rental_period_hours'),
        sqlc.arg('preview_page_count'),
        sqlc.arg('status'),
        sqlc.narg('scheduled_at'),
        sqlc.narg('published_at'),
        sqlc.arg('tenant_id')
    ) ON CONFLICT (episode_id) DO
UPDATE
SET price = EXCLUDED.price,
    reading_period_hours = EXCLUDED.reading_period_hours,
    rental_price = EXCLUDED.rental_price,
    rental_period_hours = EXCLUDED.rental_period_hours,
    preview_page_count = EXCLUDED.preview_page_count,
    status = EXCLUDED.status,
    scheduled_at = EXCLUDED.scheduled_at,
    published_at = EXCLUDED.published_at
RETURNING *;

-- name: ListPublishedEpisodesBySeries :many
SELECT e.id,
    e.series_id,
    e.public_id,
    et.title,
    e.order_index,
    e.created_at,
    el.price,
    el.reading_period_hours,
    el.status,
    el.scheduled_at,
    el.published_at
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON e.id = el.episode_id
WHERE s.tenant_id = $1
    AND e.series_id = $2
    AND el.status = 'published'
ORDER BY e.order_index ASC;

-- Reordering has to see every episode under the series, so this stays a list
-- without pagination. The list on screen uses the keyset scan below.
-- The order is (order_index, id), the same as ListEpisodes: ReorderEpisodes
-- compares it against what the client read back, and a different tiebreaker
-- would reject a request that never conflicted.
-- name: ListEpisodesBySeriesForTenant :many
SELECT e.id,
    e.public_id,
    et.title,
    e.order_index,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    e.availability
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
WHERE s.tenant_id = $1
    AND e.series_id = $2
ORDER BY e.order_index ASC,
    e.id ASC;

-- Admin ListEpisodes is (order_index, id) ASC. Forward uses the ASC query;
-- backward uses DESC so idx_episodes_series_order_index can be scanned in
-- reverse. The handler flips DESC rows back into display order. order_index
-- can tie, so the UUIDv7 id is the tiebreaker that keeps the order unique.
-- cursor rules: proto/README.md.
-- name: ListEpisodesBySeriesForTenantAsc :many
SELECT e.id,
    e.public_id,
    et.title,
    e.order_index,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    -- The episode's own availability, NULL where it follows the series.
    e.availability
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    -- NULL lists every episode; a state lists only the episodes whose latest
    -- review decision it is.
    AND (
        sqlc.narg('review_state')::text IS NULL
        OR el.review_state = sqlc.narg('review_state')::text
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (e.order_index, e.id) >= (sqlc.narg('cursor_order_index')::int4, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (e.order_index, e.id) > (sqlc.narg('cursor_order_index')::int4, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY e.order_index ASC,
    e.id ASC
LIMIT sqlc.arg('limit');

-- name: ListEpisodesBySeriesForTenantDesc :many
SELECT e.id,
    e.public_id,
    et.title,
    e.order_index,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    -- The episode's own availability, NULL where it follows the series.
    e.availability
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    -- NULL lists every episode; a state lists only the episodes whose latest
    -- review decision it is.
    AND (
        sqlc.narg('review_state')::text IS NULL
        OR el.review_state = sqlc.narg('review_state')::text
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (e.order_index, e.id) <= (sqlc.narg('cursor_order_index')::int4, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (e.order_index, e.id) < (sqlc.narg('cursor_order_index')::int4, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY e.order_index DESC,
    e.id DESC
LIMIT sqlc.arg('limit');

-- name: GetMaxEpisodeOrderIndexBySeriesForTenant :one
SELECT COALESCE(MAX(e.order_index), 0)::int4 AS max_order_index
FROM episodes e
    JOIN series s ON s.id = e.series_id
WHERE s.tenant_id = $1
    AND e.series_id = $2;

-- name: EpisodeOrderIndexTakenForTenantAndSeries :one
SELECT EXISTS (
        SELECT 1
        FROM episodes e
        WHERE e.tenant_id = sqlc.arg('tenant_id')
            AND e.series_id = sqlc.arg('series_id')
            AND e.order_index = sqlc.arg('order_index')
    )::boolean AS taken;

-- name: ReorderEpisodesForTenantAndSeries :exec
-- Numbers the series' episodes in the order given, the first at 1, and writes
-- only the ones whose number changes.
UPDATE episodes e
SET order_index = o.ordinality::int4
FROM unnest(sqlc.arg('episode_ids')::uuid[]) WITH ORDINALITY AS o(episode_id, ordinality)
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    AND e.id = o.episode_id
    AND e.order_index <> o.ordinality;

-- name: LockEpisodeByIDForTenant :one
-- Lock the episode row so two calls that rewrite a set hanging off it — its
-- credits, or the order of its pages — serialize. Locking the credit rows
-- themselves would not do it: a replacement deletes and recreates the whole
-- set, so an episode credited to nobody has no row to lock and two
-- replacements would both write.
--
-- The read of the current credits must be a separate statement, for the reason
-- the series lock's is: READ COMMITTED freezes a statement's snapshot at its
-- start, so a read that waited for the lock inside the same statement would
-- still answer from before the wait.
--
-- FOR NO KEY UPDATE, because no holder changes the episode's keys. It still
-- serializes the holders, and it leaves alone the share lock that a foreign
-- key check takes on the episode when a row referencing it is inserted — a
-- page, or a review round. FOR UPDATE would make such an insert wait for the
-- holder, and deadlock with a transaction that locked the episode and then
-- waits for a row the inserting one already holds, as a page reorder waits for
-- the listing that a review submission holds while it inserts its round.
SELECT id,
    public_id
FROM episodes
WHERE tenant_id = $1
    AND id = $2
FOR NO KEY UPDATE;

-- name: LockEpisodesByIDsForTenantAndSeries :many
-- The episodes a range edit names, resolved and locked in one statement. The
-- lock is the one LockEpisodeByIDForTenant takes, for the same reason: a
-- credit save on one of these episodes rewrites the whole set hanging off it,
-- so the two have to serialize on the episode row rather than on credit rows a
-- replacement is about to delete.
--
-- An id of another series or another tenant simply does not come back,
-- which is what lets the handler refuse the request by comparing counts
-- instead of checking each episode.
--
-- ORDER BY e.id is what keeps two range edits over overlapping ranges from
-- deadlocking: both take the row locks in the same order.
SELECT e.id,
    e.public_id
FROM episodes e
    JOIN series s ON s.id = e.series_id
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('series_id')
    AND e.id = ANY(sqlc.arg('ids')::uuid[])
ORDER BY e.id
FOR NO KEY UPDATE OF e;

-- name: HoldEpisodeForNotification :one
-- The episode's listing, held against deletion for the transaction that files
-- a notification about the episode. DeleteEpisode locks the listing for
-- update, so a deletion that started first is waited for and leaves no row
-- here, and one that starts after waits until the notification is committed,
-- where the removal the deletion queues finds it. No row means the episode is
-- gone and nothing is to be filed about it. The listing rather than the
-- episode is held because the ticker role may lock it.
SELECT el.episode_id
FROM episode_listings el
    JOIN episodes e ON e.tenant_id = el.tenant_id
    AND e.id = el.episode_id
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.public_id = sqlc.arg('public_id')
FOR KEY SHARE OF el;

-- name: GetEpisodeByPublicIDForTenant :one
SELECT e.id,
    e.public_id,
    et.title,
    e.order_index,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    -- The episode's own layout, NULL where it follows the series, beside the
    -- series' values it follows. The console form tells the two apart, and the
    -- resolved pair is derived from them in Go.
    e.reading_direction,
    e.spread_start_index,
    sl.reading_direction AS series_reading_direction,
    sl.spread_start_index AS series_spread_start_index,
    -- The episode's own availability, NULL where it follows the series.
    e.availability,
    -- Where the episode may be bought: its own value, NULL where it follows
    -- the series, beside the value resolved through the series and the tenant.
    e.purchase_availability,
    epa.purchase_availability AS resolved_purchase_availability,
    e.series_id
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE s.tenant_id = $1
    AND e.public_id = $2
LIMIT 1;

-- name: GetEpisodeByIDForTenant :one
SELECT e.id,
    e.public_id,
    et.title,
    e.order_index,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    -- The episode's own layout, NULL where it follows the series, beside the
    -- series' values it follows. The console form tells the two apart, and the
    -- resolved pair is derived from them in Go.
    e.reading_direction,
    e.spread_start_index,
    sl.reading_direction AS series_reading_direction,
    sl.spread_start_index AS series_spread_start_index,
    -- The episode's own availability, NULL where it follows the series.
    e.availability,
    -- Where the episode may be bought: its own value, NULL where it follows
    -- the series, beside the value resolved through the series and the tenant.
    e.purchase_availability,
    epa.purchase_availability AS resolved_purchase_availability,
    e.series_id
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE s.tenant_id = $1
    AND e.id = $2
LIMIT 1;

-- name: GetEpisodeSeriesByIDForTenant :one
-- The episode an image upload names and the series it belongs to, so an
-- upload that also names a series is refused for an episode of another one.
SELECT e.id,
    e.public_id,
    e.series_id
FROM episodes e
WHERE e.tenant_id = $1
    AND e.id = $2
LIMIT 1;

-- name: GetEpisodeByPublicIDForTenantAndSeries :one
SELECT e.id,
    e.public_id,
    et.title,
    e.order_index,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    -- The same layout columns GetEpisodeByPublicIDForTenant reads.
    e.reading_direction,
    e.spread_start_index,
    sl.reading_direction AS series_reading_direction,
    sl.spread_start_index AS series_spread_start_index,
    e.availability,
    e.purchase_availability,
    epa.purchase_availability AS resolved_purchase_availability
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE s.tenant_id = $1
    AND s.public_id = $2
    AND e.public_id = $3
LIMIT 1;

-- name: GetPublishedEpisodeForTenant :one
-- A URL names the episode by its public ID and a reader's request by its ID;
-- the caller passes the one it holds. The episode's title and its series' are
-- those of the translations picked for the reader's locale, each beside the
-- locale it was picked in.
SELECT e.id,
    e.public_id,
    et.title,
    et.locale AS title_locale,
    e.order_index,
    e.series_id,
    el.price,
    el.reading_period_hours,
    el.rental_price,
    el.rental_period_hours,
    el.preview_page_count,
    el.status,
    el.scheduled_at,
    el.published_at,
    s.public_id AS series_public_id,
    str.title AS series_title,
    str.locale AS series_title_locale,
    -- The work's artwork, which the links to the neighbouring episodes show.
    s.eye_catch_image_id AS series_eye_catch_image_id,
    si.updated_at AS series_eye_catch_image_updated_at,
    -- The rating a client interposes its confirmation on. Reading it here
    -- keeps the episode detail one round trip.
    sl.age_rating AS series_age_rating,
    -- The series' own comment mode, and NULL when it follows the tenant's.
    -- Posting resolves the two, and reads the episode either way, so the
    -- override travels with the episode rather than costing a query of its own.
    sl.comment_mode AS series_comment_mode,
    -- How the body is laid out: the episode's own values where it states them,
    -- and the series' where it does not. Both halves travel so the handler
    -- resolves them the one way the console's reads do.
    e.reading_direction,
    e.spread_start_index,
    sl.reading_direction AS series_reading_direction,
    sl.spread_start_index AS series_spread_start_index,
    -- Whether the body is free to everyone right now, and the end of the free
    -- window that makes it so, which the response shows as a countdown.
    (fe.episode_id IS NOT NULL)::boolean AS is_free,
    fe.free_until,
    -- What the permanent copy sells for while a campaign is open on it, and
    -- when that ends: the price StartEpisodeCheckout would charge for it now.
    ocp.campaign_price,
    ocp.campaign_ends_at,
    -- How many readers have rated this episode. The stored tally, so the join
    -- is one row rather than a scan of the ratings, and an episode nobody has
    -- rated has no row at all and reads as 0.
    COALESCE(erc.count, 0)::bigint AS rating_count,
    -- Where the episode may be bought, resolved through its series and the
    -- tenant, so a client draws the purchase action without resolving it.
    epa.purchase_availability,
    -- Every locale the episode has a translation in that the tenant offers, in
    -- code order: the language alternates of the episode. It includes the
    -- served locale whenever the tenant offers it.
    ARRAY(
        SELECT alternate.locale
        FROM episode_translations alternate
            JOIN tenants t ON t.id = alternate.tenant_id
        WHERE alternate.episode_id = e.id
            AND alternate.locale = ANY (t.supported_locales)
        ORDER BY alternate.locale
    )::text [] AS published_locales
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN series_images si ON si.id = s.eye_catch_image_id
    LEFT JOIN published_free_episodes fe ON fe.episode_id = e.id
    LEFT JOIN open_episode_campaign_prices ocp ON ocp.episode_id = e.id
    LEFT JOIN episode_rating_counts erc ON erc.tenant_id = s.tenant_id
    AND erc.episode_id = e.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND (
        e.id = sqlc.narg('id')::uuid
        OR e.public_id = sqlc.narg('public_id')::text
    )
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: ListPublishedEpisodeNeighborsForTenant :many
-- The published episodes on either side of one episode within its own series,
-- in the (order_index, id) order the series detail lists them in. `direction`
-- is -1 for the one before and 1 for the one after. A missing neighbour is a
-- missing row rather than a null column, so an episode at an end of the series
-- returns one row and the only episode of a series returns none.
--
-- Both branches read published_episode_surfaces so the query answers for
-- itself which episodes count as published: an episode of a series that has
-- been taken down is not a link the storefront may offer, whichever episode
-- was asked about.
--
-- `is_free` reads published_free_episodes, the free half of the body access
-- rule, so a link cannot say "paid" about an episode that is free at the
-- moment the reader would follow it. `purchase_availability` is resolved
-- through the series and the tenant as the episode read resolves it, and the
-- campaign price is read from open_episode_campaign_prices as the episode read
-- reads it, so a link quotes what the checkout would charge.
(
    SELECT -1::int4 AS direction,
        e.id,
        e.public_id,
        et.title,
        et.locale AS title_locale,
        e.order_index,
        el.price,
        EXISTS (
            SELECT 1
            FROM published_free_episodes fe
            WHERE fe.episode_id = e.id
        ) AS is_free,
        epa.purchase_availability,
        ocp.campaign_price,
        ocp.campaign_ends_at
    FROM episodes e
        CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
        JOIN series s ON s.id = e.series_id
        JOIN episode_listings el ON el.episode_id = e.id
        JOIN episode_purchase_availability epa ON epa.episode_id = e.id
        LEFT JOIN open_episode_campaign_prices ocp ON ocp.episode_id = e.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND e.series_id = sqlc.arg('series_id')
        AND (e.order_index, e.id) < (sqlc.arg('order_index')::int4, sqlc.arg('episode_id')::uuid)
        AND EXISTS (
            SELECT 1
            FROM published_episode_surfaces pes
            WHERE pes.episode_id = e.id
                AND pes.surface = sqlc.arg('surface')::text
        )
    ORDER BY e.order_index DESC,
        e.id DESC
    LIMIT 1
)
UNION ALL
(
    SELECT 1::int4 AS direction,
        e.id,
        e.public_id,
        et.title,
        et.locale AS title_locale,
        e.order_index,
        el.price,
        EXISTS (
            SELECT 1
            FROM published_free_episodes fe
            WHERE fe.episode_id = e.id
        ) AS is_free,
        epa.purchase_availability,
        ocp.campaign_price,
        ocp.campaign_ends_at
    FROM episodes e
        CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
        JOIN series s ON s.id = e.series_id
        JOIN episode_listings el ON el.episode_id = e.id
        JOIN episode_purchase_availability epa ON epa.episode_id = e.id
        LEFT JOIN open_episode_campaign_prices ocp ON ocp.episode_id = e.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND e.series_id = sqlc.arg('series_id')
        AND (e.order_index, e.id) > (sqlc.arg('order_index')::int4, sqlc.arg('episode_id')::uuid)
        AND EXISTS (
            SELECT 1
            FROM published_episode_surfaces pes
            WHERE pes.episode_id = e.id
                AND pes.surface = sqlc.arg('surface')::text
        )
    ORDER BY e.order_index ASC,
        e.id ASC
    LIMIT 1
);

-- name: GetNextPublishedFreeEpisodeForTenant :one
-- The first published episode after one episode in its own series whose body
-- is public at the moment of the read: priced at 0, or inside an open free
-- window, which is what published_free_episodes answers. It is where a reader
-- stopped at a paid episode can go on reading for nothing, so it is found by
-- the same (order_index, id) order and the same publication and surface rules
-- as ListPublishedEpisodeNeighborsForTenant, and is no row when the rest of the
-- series has no such episode.
SELECT e.id,
    e.public_id,
    et.title,
    et.locale AS title_locale,
    e.order_index,
    el.price,
    epa.purchase_availability
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    JOIN published_free_episodes fe ON fe.episode_id = e.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    AND (e.order_index, e.id) > (sqlc.arg('order_index')::int4, sqlc.arg('episode_id')::uuid)
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
ORDER BY e.order_index ASC,
    e.id ASC
LIMIT 1;

-- name: MarkPublishedEpisodeAsRead :one
-- Inserts the first completed read only after checking publication and body
-- access in the same statement. A duplicate returns the preserved read_at.
--
-- The returned id is likewise the one the first insert stored, so a repeated
-- notification projects onto the same content_events row rather than a second
-- completion for the same member and episode.
INSERT INTO episode_reads (id, tenant_id, user_id, episode_id)
SELECT sqlc.arg('id'), sqlc.arg('tenant_id'), sqlc.arg('user_id'), e.id
FROM episodes e
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.id = sqlc.arg('episode_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND reader_may_open_episode(sqlc.arg('tenant_id'), sqlc.arg('user_id'), e.id)
ON CONFLICT (tenant_id, user_id, episode_id) DO UPDATE
SET read_at = episode_reads.read_at
RETURNING *;

-- name: ListMyEpisodeReadsDesc :many
-- The episodes this reader has finished, most recently finished first.
--
-- Publication and the calling surface are re-checked here through
-- published_episode_surfaces, so a history entry never names an episode the
-- storefront has taken down or the surface may not show; that is the same rule
-- ListMyRecentSeries applies to a series. Body access is not re-checked: the
-- reader did finish the episode, and a rental that has since expired is still
-- part of what they read, which is also how ListMyPurchases keeps an expired
-- purchase.
--
-- The scan starts from the (tenant_id, user_id) prefix of
-- idx_episode_reads_tenant_user_read_at, so it is bounded by one reader's
-- history rather than by the tenant's.
--
-- Backward calls ListMyEpisodeReadsAsc, and the caller sorts the rows back.
-- cursor rules: proto/README.md.
SELECT r.id,
    r.read_at,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    et.locale AS episode_title_locale,
    e.order_index AS episode_order_index,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    str.locale AS series_title_locale,
    s.eye_catch_image_id AS series_eye_catch_image_id,
    sl.age_rating AS series_age_rating
FROM episode_reads r
    JOIN episodes e ON e.id = r.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND (
        sqlc.narg('cursor_read_at')::timestamptz IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) <= (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) < (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.read_at DESC,
    r.id DESC
LIMIT sqlc.arg('limit');

-- name: ListMyEpisodeReadsAsc :many
-- The backward direction of ListMyEpisodeReadsDesc.
SELECT r.id,
    r.read_at,
    e.id AS episode_id,
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    et.locale AS episode_title_locale,
    e.order_index AS episode_order_index,
    s.id AS series_id,
    s.public_id AS series_public_id,
    str.title AS series_title,
    str.locale AS series_title_locale,
    s.eye_catch_image_id AS series_eye_catch_image_id,
    sl.age_rating AS series_age_rating
FROM episode_reads r
    JOIN episodes e ON e.id = r.episode_id
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) str
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND EXISTS (
        SELECT 1
        FROM published_episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
    AND (
        sqlc.narg('cursor_read_at')::timestamptz IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) >= (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (r.read_at, r.id) > (
                sqlc.narg('cursor_read_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY r.read_at ASC,
    r.id ASC
LIMIT sqlc.arg('limit');

-- name: ListMyFinishedEpisodePublicIDsInSeries :many
-- Which episodes of one series this reader has already finished, so the series
-- detail can mark the rows of its episode list.
--
-- Publication and the surface are left to the caller: the list this answers
-- is the episode list the series detail already holds for its surface, so an id
-- that matches nothing in it marks nothing. What the query is scoped to is the reader, through the
-- member RLS policy episode_reads carries and the columns repeated here.
SELECT e.public_id
FROM episode_reads r
    JOIN episodes e ON e.id = r.episode_id
    JOIN series s ON s.id = e.series_id
WHERE r.tenant_id = sqlc.arg('tenant_id')
    AND r.user_id = sqlc.arg('user_id')
    AND s.id = sqlc.arg('series_id')
ORDER BY e.order_index ASC,
    e.id ASC;

-- name: UpdateEpisodePricingByIDForTenant :execrows
-- A NULL reading period gives the permanent copy no expiry, and a NULL rental
-- stops renting the episode. A NULL preview length keeps the stored one, so a
-- console that does not send it leaves the preview as it was.
UPDATE episode_listings
SET price = sqlc.arg('price'),
    reading_period_hours = sqlc.narg('reading_period_hours'),
    rental_price = sqlc.narg('rental_price'),
    rental_period_hours = sqlc.narg('rental_period_hours'),
    preview_page_count = COALESCE(sqlc.narg('preview_page_count')::int4, preview_page_count)
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id');

-- name: UpdateEpisodeLayoutByIDForTenant :exec
-- Both overrides are written together, and NULL returns a value to following
-- the series.
UPDATE episodes
SET reading_direction = sqlc.narg('reading_direction'),
    spread_start_index = sqlc.narg('spread_start_index')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');

-- name: UpdateEpisodeAvailabilityByIDForTenant :exec
-- NULL returns the episode to following its series.
UPDATE episodes
SET availability = sqlc.narg('availability')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');

-- name: GetResolvedEpisodePurchaseAvailability :one
-- Where one episode may be bought, resolved through its series and the tenant.
SELECT purchase_availability
FROM episode_purchase_availability
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id');

-- name: UpdateEpisodePurchaseAvailabilityByIDForTenant :exec
-- NULL returns the episode to following its series.
UPDATE episodes
SET purchase_availability = sqlc.narg('purchase_availability')
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id');

-- name: CountDraftEpisodesForTenant :one
-- For the tenant dashboard.
SELECT COUNT(*)::int AS draft_episode_count
FROM episodes e
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
WHERE s.tenant_id = $1
    AND el.status = 'draft';

-- name: CountScheduledEpisodesForTenant :one
-- For the tenant dashboard.
SELECT COUNT(*)::int AS scheduled_episode_count
FROM episodes e
    JOIN series s ON s.id = e.series_id
    JOIN episode_listings el ON el.episode_id = e.id
WHERE s.tenant_id = $1
    AND el.status = 'scheduled';

-- name: ListRecentEpisodesForDashboard :many
-- The most recent draft and scheduled episodes, for the publish queue on the
-- dashboard.
SELECT
    e.public_id AS episode_public_id,
    et.title AS episode_title,
    s.public_id AS series_public_id,
    str.title AS series_title,
    el.status,
    el.scheduled_at,
    el.review_state
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, '') et
    JOIN series s ON s.id = e.series_id
    CROSS JOIN LATERAL series_translation_for(s.id, '') str
    JOIN episode_listings el ON el.episode_id = e.id
WHERE s.tenant_id = $1
    AND el.status IN ('draft', 'scheduled')
ORDER BY
    CASE WHEN el.status = 'scheduled' THEN 0 ELSE 1 END ASC,
    el.scheduled_at ASC NULLS LAST,
    e.created_at DESC
LIMIT $2;
