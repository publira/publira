-- A series as one row: locked, read, written, and listed for the console. The
-- keyset scans behind the public series list are in published_series.sql.

-- name: LockSeriesByIDForTenant :one
-- Lock the series row so concurrent CreateEpisode and ReorderEpisodes
-- calls serialize. The following read of the current order (or
-- MAX(order_index)) must be a separate statement: READ COMMITTED
-- freezes its snapshot at statement start, so waiting for the lock in
-- the same statement would still see the pre-wait rows.
SELECT id,
    public_id
FROM series
WHERE tenant_id = $1
    AND id = $2
FOR UPDATE;

-- name: GetSeriesDetail :one
-- The title and the synopsis are those of the translation
-- series_translation_for picks for the reader's locale, and each episode's
-- title and each genre's name are picked the same way. Each names the locale
-- of the translation it came from.
--
-- previewed_series_id is the series a preview grant names, which is answered
-- whether or not it is published, and NULL for a request without one.
SELECT s.id,
    s.public_id,
    tr.title,
    l.public_id AS label_public_id,
    l.name AS label_name,
    s.eye_catch_image_id,
    si.updated_at AS eye_catch_image_updated_at,
    tr.synopsis,
    tr.locale AS title_locale,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    -- The series' own comment mode, and NULL when it follows the tenant's. The
    -- caller resolves the two, so this read carries the override rather than
    -- the answer.
    sl.comment_mode,
    (
        SELECT COUNT(*)
        FROM readable_free_episodes(sqlc.narg('previewed_series_id')::uuid) fe
        WHERE fe.series_id = s.id
            AND EXISTS (
                SELECT 1
                FROM episode_surfaces es
                WHERE es.episode_id = fe.episode_id
                    AND es.surface = sqlc.arg('surface')::text
            )
    )::int4 AS free_episode_count,
    -- Collect the several creators into one column as a JSON array
    COALESCE(
        json_agg(
            json_build_object(
                    'id',
                    c.id,
                    'public_id',
                    c.public_id,
                'name',
                c.name,
                    'role_public_id',
                    cr.public_id,
                    'role_name',
                    cr.name,
                    'profile_text',
                    c.profile_text,
                    'icon_image_id',
                    c.icon_image_id,
                    'icon_image_file_size_bytes',
                    COALESCE(civ.file_size_bytes, 0),
                    'icon_image_updated_at',
                    COALESCE(ci.updated_at::TEXT, '')
            )
            -- Role priority first, so the leading role opens the list. A
            -- credit written before roles existed states none and comes last.
            ORDER BY cr.display_priority ASC NULLS LAST,
                sc.display_order ASC,
                c.name ASC
        ) FILTER (
            WHERE c.id IS NOT NULL
        ),
        '[]'
    )::jsonb AS creators,
    -- The classification the list carries, so a detail page states the same
    -- genres and tags a card did. Sub-selects rather than joins, because this
    -- row is already grouped for the creators.
    COALESCE(
        (
            SELECT json_agg(
                    json_build_object(
                        'public_id',
                        g.public_id,
                        'name',
                        gt.name,
                        'locale',
                        gt.locale,
                        'slug',
                        g.slug
                    )
                    ORDER BY g.display_order ASC,
                        g.id ASC
                )
            FROM series_genres sg
                JOIN genres g ON g.id = sg.genre_id
                CROSS JOIN LATERAL genre_translation_for(g.id, sqlc.arg('locale')::text) gt
            WHERE sg.series_id = s.id
        ),
        '[]'
    )::jsonb AS genres,
    COALESCE(
        (
            SELECT json_agg(
                    json_build_object(
                        'name',
                        t.name,
                        'slug',
                        t.slug
                    )
                    ORDER BY t.name ASC,
                        t.id ASC
                )
            FROM series_tags st
                JOIN tags t ON t.id = st.tag_id
            WHERE st.series_id = s.id
        ),
        '[]'
    )::jsonb AS tags,
    COALESCE(
        (
            SELECT json_agg(
                    json_build_object(
                        'id',
                        e.id,
                        'public_id',
                        e.public_id,
                        'title',
                        et.title,
                        'locale',
                        et.locale,
                        'order_index',
                        e.order_index,
                        'price',
                        el.price,
                        'reading_period_hours',
                        el.reading_period_hours,
                        'rental_price',
                        el.rental_price,
                        'rental_period_hours',
                        el.rental_period_hours,
                        'status',
                        el.status,
                        'scheduled_at',
                        el.scheduled_at,
                        'published_at',
                        el.published_at,
                        'purchase_availability',
                        epa.purchase_availability,
                        -- The end of the free window open on the episode, read
                        -- where GetPublishedEpisodeForTenant reads it, so a row
                        -- here and the episode it links to agree on it.
                        'free_until',
                        fe.free_until,
                        -- The campaign open on the episode, read where
                        -- GetPublishedEpisodeForTenant reads it.
                        'campaign_price',
                        ocp.campaign_price,
                        'campaign_ends_at',
                        ocp.campaign_ends_at
                    )
                    -- order_index can tie, so the UUIDv7 id is the
                    -- tiebreaker that keeps the order unique. It is the order
                    -- the episode detail's neighbour links are found in, and
                    -- the two have to agree: a reader following "next" from
                    -- this list must land where the list said they would.
                    ORDER BY e.order_index ASC,
                        e.id ASC
                )
            FROM episodes e
                CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
                JOIN episode_listings el ON el.episode_id = e.id
                JOIN readable_episode_surfaces(sqlc.narg('previewed_series_id')::uuid) pes ON pes.episode_id = e.id
                JOIN episode_purchase_availability epa ON epa.episode_id = e.id
                -- LIMIT keeps each of these a lookup for one episode. As plain
                -- joins they take the list past the number of tables Postgres
                -- reorders (join_collapse_limit), and it reads them for every
                -- episode of the tenant.
                LEFT JOIN LATERAL (
                    SELECT rfe.free_until
                    FROM readable_free_episodes(sqlc.narg('previewed_series_id')::uuid) rfe
                    WHERE rfe.episode_id = e.id
                    LIMIT 1
                ) fe ON TRUE
                LEFT JOIN LATERAL (
                    SELECT rcp.campaign_price,
                        rcp.campaign_ends_at
                    FROM readable_episode_campaign_prices(sqlc.narg('previewed_series_id')::uuid) rcp
                    WHERE rcp.episode_id = e.id
                    LIMIT 1
                ) ocp ON TRUE
            WHERE e.series_id = s.id
                AND pes.surface = sqlc.arg('surface')::text
        ),
        '[]'
    )::jsonb AS episodes,
    -- Every locale the series has a translation in that the tenant offers, in
    -- code order: the language alternates of the series. It includes the
    -- served locale whenever the tenant offers it.
    ARRAY(
        SELECT alternate.locale
        FROM series_translations alternate
            JOIN tenants t ON t.id = alternate.tenant_id
        WHERE alternate.series_id = s.id
            AND alternate.locale = ANY (t.supported_locales)
        ORDER BY alternate.locale
    )::text [] AS published_locales
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) tr
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN labels l ON s.label_id = l.id
    LEFT JOIN series_creators sc ON s.id = sc.series_id
    LEFT JOIN creators c ON sc.creator_id = c.id
    LEFT JOIN creator_roles cr ON cr.id = sc.role_id
    LEFT JOIN series_images si ON si.id = s.eye_catch_image_id
    LEFT JOIN creator_images ci ON ci.id = c.icon_image_id
    -- The size of the widest variant, the one the console's Author reads
    -- report as the icon's size.
    LEFT JOIN LATERAL (
        SELECT file_size_bytes
        FROM creator_image_variants
        WHERE creator_image_id = ci.id
        ORDER BY width DESC
        LIMIT 1
    ) civ ON true
WHERE s.public_id = sqlc.arg('public_id')
    AND s.tenant_id = sqlc.arg('tenant_id')
    -- A series that is unpublished, scheduled, or one the calling surface may
    -- not show is no row, so the caller answers it exactly as it answers a
    -- public id that names nothing.
    AND EXISTS (
        SELECT 1
        FROM readable_series_surfaces(sqlc.narg('previewed_series_id')::uuid) pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
GROUP BY s.id,
    tr.title,
    tr.synopsis,
    tr.locale,
    l.id,
    sl.series_id,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    sl.comment_mode,
    si.updated_at;

-- name: CreateSeriesBase :one
INSERT INTO series (
        id,
        tenant_id,
        label_id,
        public_id,
        availability,
        purchase_availability
    )
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: UpdateSeriesBase :one
-- Every save moves the series to its next revision. With expected_revision,
-- the save matches no row once another one has moved the series past it, and
-- the row lock the update waits on makes that comparison against what the
-- other save committed. The revision it returns is the one this save wrote,
-- which a read after the commit may already have moved past.
UPDATE series
SET label_id = sqlc.arg('label_id'),
    availability = sqlc.arg('availability'),
    purchase_availability = sqlc.arg('purchase_availability'),
    revision = revision + 1,
    updated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND (
        sqlc.narg('expected_revision')::bigint IS NULL
        OR revision = sqlc.narg('expected_revision')::bigint
    )
RETURNING revision;

-- name: CreateSeriesListing :one
INSERT INTO series_listings (
        tenant_id,
        series_id,
        reading_period_hours,
        rental_period_hours,
        bundle_discount_percent,
        status,
        schedule_weekdays,
        age_rating,
        comment_mode,
        reading_direction,
        spread_start_index
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('series_id'),
        sqlc.arg('reading_period_hours'),
        sqlc.arg('rental_period_hours'),
        sqlc.narg('bundle_discount_percent')::integer,
        sqlc.arg('status'),
        sqlc.arg('schedule_weekdays'),
        sqlc.arg('age_rating'),
        sqlc.narg('comment_mode'),
        sqlc.arg('reading_direction'),
        sqlc.arg('spread_start_index')
    )
RETURNING *;

-- name: UpdateSeriesListing :one
-- Each write_* flag says whether the admin save stated that field. A column it
-- did not state keeps the value the row holds, and the INSERT only runs for a
-- series that has no row yet, where the caller passes the column defaults.
INSERT INTO series_listings (
        tenant_id,
        series_id,
        reading_period_hours,
        rental_period_hours,
        bundle_discount_percent,
        status,
        schedule_weekdays,
        age_rating,
        comment_mode,
        reading_direction,
        spread_start_index
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('series_id'),
        sqlc.arg('reading_period_hours'),
        sqlc.arg('rental_period_hours'),
        sqlc.narg('bundle_discount_percent')::integer,
        sqlc.arg('status'),
        sqlc.arg('schedule_weekdays'),
        sqlc.arg('age_rating'),
        sqlc.narg('comment_mode'),
        sqlc.arg('reading_direction'),
        sqlc.arg('spread_start_index')
    ) ON CONFLICT (series_id) DO
UPDATE
SET reading_period_hours = CASE
        WHEN sqlc.arg('write_reading_period_hours')::boolean THEN EXCLUDED.reading_period_hours
        ELSE series_listings.reading_period_hours
    END,
    rental_period_hours = CASE
        WHEN sqlc.arg('write_rental_period_hours')::boolean THEN EXCLUDED.rental_period_hours
        ELSE series_listings.rental_period_hours
    END,
    bundle_discount_percent = CASE
        WHEN sqlc.arg('write_bundle_discount_percent')::boolean THEN EXCLUDED.bundle_discount_percent
        ELSE series_listings.bundle_discount_percent
    END,
    status = CASE
        WHEN sqlc.arg('write_status')::boolean THEN EXCLUDED.status
        ELSE series_listings.status
    END,
    schedule_weekdays = CASE
        WHEN sqlc.arg('write_schedule_weekdays')::boolean THEN EXCLUDED.schedule_weekdays
        ELSE series_listings.schedule_weekdays
    END,
    age_rating = CASE
        WHEN sqlc.arg('write_age_rating')::boolean THEN EXCLUDED.age_rating
        ELSE series_listings.age_rating
    END,
    comment_mode = CASE
        WHEN sqlc.arg('write_comment_mode')::boolean THEN EXCLUDED.comment_mode
        ELSE series_listings.comment_mode
    END,
    reading_direction = CASE
        WHEN sqlc.arg('write_reading_direction')::boolean THEN EXCLUDED.reading_direction
        ELSE series_listings.reading_direction
    END,
    spread_start_index = CASE
        WHEN sqlc.arg('write_spread_start_index')::boolean THEN EXCLUDED.spread_start_index
        ELSE series_listings.spread_start_index
    END
RETURNING *;

-- name: UpdateSeriesPublication :one
-- The save drops the site caches itself when the instant it stores has already
-- passed, so it marks that drop done here; an instant still ahead is left for
-- the worker's apply-series-publications job to drop once it passes.
--
-- applies_publication answers whether this save is the one that makes the
-- series public: it was not public, or its instant had passed without the
-- job applying it yet, and the instant stored now has passed. The caller then
-- does what the job would have done, since the job will not list the series
-- any more. The old row is read through the self-join, which sees it as
-- it was before this statement.
--
-- applied_publication_revalidated_at is the publication_revalidated_at this
-- save stores, which names the publication it applies: it differs each time the
-- series is made public, even with the same instant. continues_publication
-- answers whether that publication is instead one the series was already
-- public at, which the job had yet to apply. The job of the previous release
-- may already have announced it under its instant without marking it: the save
-- then names it by that instant, which withdrawn_published_at carries, as the
-- job does.
--
-- withdraws_publication answers whether this save takes a public series off
-- the site, and the two withdrawn_ columns are the publication it ends: its
-- instant, and when the save or the job applied it, null while nothing has.
UPDATE series s
SET published_at = sqlc.narg(published_at)::timestamptz,
    is_published = CASE
        WHEN sqlc.narg(published_at)::timestamptz IS NULL THEN false
        ELSE true
    END,
    publication_revalidated_at = CASE
        WHEN sqlc.narg(published_at)::timestamptz <= NOW() THEN NOW()
        ELSE NULL
    END,
    updated_at = NOW()
FROM series old
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('id')
    AND old.id = s.id
RETURNING (
    old.publication_revalidated_at IS NULL
    AND s.publication_revalidated_at IS NOT NULL
)::boolean AS applies_publication,
    (
        old.is_published
        AND old.published_at IS NOT NULL
        AND old.published_at <= NOW()
        AND NOT (
            s.is_published
            AND s.published_at IS NOT NULL
            AND s.published_at <= NOW()
        )
    )::boolean AS withdraws_publication,
    (
        old.is_published
        AND old.published_at IS NOT NULL
        AND old.published_at <= NOW()
    )::boolean AS continues_publication,
    s.publication_revalidated_at AS applied_publication_revalidated_at,
    old.published_at AS withdrawn_published_at,
    old.publication_revalidated_at AS withdrawn_publication_revalidated_at;

-- name: ListSeriesPublicationsDueAcrossTenants :many
-- Every published series whose publication instant has passed and whose drop
-- of the site caches the worker's apply-series-publications job has not
-- recorded yet.
--
-- This spans every tenant, so the connection must bypass RLS.
SELECT s.id,
    s.tenant_id,
    s.public_id,
    tr.title,
    s.published_at
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, '') tr
WHERE s.is_published
    AND s.publication_revalidated_at IS NULL
    AND s.published_at <= NOW()
ORDER BY s.published_at ASC,
    s.id ASC;

-- name: MarkSeriesPublicationRevalidated :execrows
-- The first write of the transaction in which the apply-series-publications
-- job applies a publication, so it holds the series until everything that
-- publication owes has committed with it. It marks the series only while the
-- publication is still the one the job listed: public, at the instant the
-- listing read, passed, and not applied yet. A save that hides, reschedules,
-- or applies the series updates the same row, so the two take turns. A save
-- that commits first leaves no row to mark, since an update that waited checks
-- its conditions again against the row the save left; one that comes second
-- waits until the publication's events have committed ahead of its own.
UPDATE series
SET publication_revalidated_at = NOW()
WHERE tenant_id = sqlc.arg('tenant_id')
    AND id = sqlc.arg('id')
    AND is_published
    AND published_at = sqlc.arg('published_at')::timestamptz
    AND published_at <= NOW()
    AND publication_revalidated_at IS NULL;

-- Admin ListSeries is (created_at, id) DESC. Forward uses the DESC query;
-- backward uses ASC so idx_series_tenant_created_at can be scanned in
-- reverse. The handler flips ASC rows back into display order. id is a
-- UUIDv7, so the order stays unique even when created_at ties.
-- cursor rules: proto/README.md.
--
-- The console's reads carry the translation in the tenant's default locale;
-- each translation is read on its own through series_translation.sql.
--
-- query narrows the list in SQL, because matching only the page the handler has
-- read would miss a series on a later one. query_id is the same text as a UUID,
-- NULL when it is not one.
-- name: ListSeriesByTenantDesc :many
SELECT s.id,
    s.public_id,
    tr.title,
    l.public_id AS label_public_id,
    l.name AS label_name,
    tr.synopsis,
    sl.reading_period_hours,
    sl.rental_period_hours,
    sl.bundle_discount_percent,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    s.is_published,
    s.published_at,
    s.created_at,
    s.eye_catch_image_id,
    si.updated_at AS eye_catch_image_updated_at,
    COALESCE(siv.file_size_bytes, 0)::bigint AS eye_catch_image_file_size_bytes,
    s.availability
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, '') tr
    LEFT JOIN labels l ON l.id = s.label_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN series_images si ON si.id = s.eye_catch_image_id
    LEFT JOIN LATERAL (
        SELECT file_size_bytes
        FROM series_image_variants
        WHERE series_image_id = si.id
        ORDER BY width DESC
        LIMIT 1
    ) siv ON true
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND (
        sqlc.narg('status')::text IS NULL
        OR sl.status = sqlc.narg('status')::text
    )
    AND (
        sqlc.narg('age_rating')::text IS NULL
        OR sl.age_rating = sqlc.narg('age_rating')::text
    )
    AND (
        sqlc.narg('label_id')::uuid IS NULL
        OR s.label_id = sqlc.narg('label_id')::uuid
    )
    AND (
        sqlc.narg('query')::text IS NULL
        OR strpos(lower(tr.title), lower(sqlc.narg('query')::text)) > 0
        OR s.public_id = sqlc.narg('query')::text
        OR s.id = sqlc.narg('query_id')::uuid
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) <= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) < (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY s.created_at DESC, s.id DESC
LIMIT sqlc.arg('limit');

-- name: ListSeriesByTenantAsc :many
SELECT s.id,
    s.public_id,
    tr.title,
    l.public_id AS label_public_id,
    l.name AS label_name,
    tr.synopsis,
    sl.reading_period_hours,
    sl.rental_period_hours,
    sl.bundle_discount_percent,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    s.is_published,
    s.published_at,
    s.created_at,
    s.eye_catch_image_id,
    si.updated_at AS eye_catch_image_updated_at,
    COALESCE(siv.file_size_bytes, 0)::bigint AS eye_catch_image_file_size_bytes,
    s.availability
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, '') tr
    LEFT JOIN labels l ON l.id = s.label_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN series_images si ON si.id = s.eye_catch_image_id
    LEFT JOIN LATERAL (
        SELECT file_size_bytes
        FROM series_image_variants
        WHERE series_image_id = si.id
        ORDER BY width DESC
        LIMIT 1
    ) siv ON true
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND (
        sqlc.narg('status')::text IS NULL
        OR sl.status = sqlc.narg('status')::text
    )
    AND (
        sqlc.narg('age_rating')::text IS NULL
        OR sl.age_rating = sqlc.narg('age_rating')::text
    )
    AND (
        sqlc.narg('label_id')::uuid IS NULL
        OR s.label_id = sqlc.narg('label_id')::uuid
    )
    AND (
        sqlc.narg('query')::text IS NULL
        OR strpos(lower(tr.title), lower(sqlc.narg('query')::text)) > 0
        OR s.public_id = sqlc.narg('query')::text
        OR s.id = sqlc.narg('query_id')::uuid
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) >= (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (s.created_at, s.id) > (sqlc.narg('cursor_created_at')::timestamptz, sqlc.narg('cursor_id')::uuid)
        )
    )
ORDER BY s.created_at ASC, s.id ASC
LIMIT sqlc.arg('limit');

-- Resolves a currently public series to its internal ID and nothing else.
-- Shared by every member-facing RPC that acts on a series (follow, rating), so
-- they all treat a foreign, unpublished, or missing series the same way.
-- name: GetPublishedSeriesID :one
SELECT s.id
FROM series s
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('id')
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: GetPublishedSeriesAgeRating :one
-- A currently public series and the rating the tenant's age rule is applied
-- to, for a read that decides access to its episodes.
--
-- previewed_series_id is the series a preview grant names, which is answered
-- whether or not it is published, and NULL for a request without one.
SELECT s.id,
    sl.age_rating
FROM series s
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('id')
    AND EXISTS (
        SELECT 1
        FROM readable_series_surfaces(sqlc.narg('previewed_series_id')::uuid) pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: GetSeriesByPublicIDForTenant :one
SELECT s.id,
    s.public_id,
    tr.title,
    l.id AS label_id,
    l.public_id AS label_public_id,
    l.name AS label_name,
    tr.synopsis,
    sl.reading_period_hours,
    sl.rental_period_hours,
    sl.bundle_discount_percent,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    sl.comment_mode,
    sl.reading_direction,
    sl.spread_start_index,
    s.is_published,
    s.published_at,
    s.eye_catch_image_id,
    si.updated_at AS eye_catch_image_updated_at,
    COALESCE(siv.file_size_bytes, 0)::bigint AS eye_catch_image_file_size_bytes,
    s.availability,
    -- The series' own purchase availability, NULL where it follows the tenant.
    s.purchase_availability,
    s.revision
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, '') tr
    LEFT JOIN labels l ON l.id = s.label_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN series_images si ON si.id = s.eye_catch_image_id
    LEFT JOIN LATERAL (
        SELECT file_size_bytes
        FROM series_image_variants
        WHERE series_image_id = si.id
        ORDER BY width DESC
        LIMIT 1
    ) siv ON true
WHERE s.tenant_id = $1
    AND s.public_id = $2
LIMIT 1;

-- name: GetSeriesByIDForTenant :one
SELECT s.id,
    s.public_id,
    tr.title,
    l.id AS label_id,
    l.public_id AS label_public_id,
    l.name AS label_name,
    tr.synopsis,
    sl.reading_period_hours,
    sl.rental_period_hours,
    sl.bundle_discount_percent,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    sl.comment_mode,
    sl.reading_direction,
    sl.spread_start_index,
    s.is_published,
    s.published_at,
    s.eye_catch_image_id,
    si.updated_at AS eye_catch_image_updated_at,
    COALESCE(siv.file_size_bytes, 0)::bigint AS eye_catch_image_file_size_bytes,
    s.availability,
    -- The series' own purchase availability, NULL where it follows the tenant.
    s.purchase_availability,
    s.revision
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, '') tr
    LEFT JOIN labels l ON l.id = s.label_id
    LEFT JOIN series_listings sl ON sl.series_id = s.id
    LEFT JOIN series_images si ON si.id = s.eye_catch_image_id
    LEFT JOIN LATERAL (
        SELECT file_size_bytes
        FROM series_image_variants
        WHERE series_image_id = si.id
        ORDER BY width DESC
        LIMIT 1
    ) siv ON true
WHERE s.tenant_id = $1
    AND s.id = $2
LIMIT 1;

-- name: CountPublishedSeriesForTenant :one
-- For the tenant dashboard: the series readers can see now. A series saved
-- with a future publication time is is_published at once, so published_at
-- leaves it out until that time, as the reader-facing queries do.
SELECT COUNT(*)::int AS published_series_count
FROM series
WHERE tenant_id = $1
    AND is_published = true
    AND published_at IS NOT NULL
    AND published_at <= NOW();
