-- The reads of the series page and the episode page as a preview grant answers
-- them. Each is the published query it names with four relations exchanged, so
-- that a draft or a scheduled episode is answered with the terms it will open
-- on, and TestPreviewedQueriesAreThePublishedOnes fails when the two differ in
-- anything else. The comments are on the published query.
--
-- They are queries of their own rather than a branch in the published ones,
-- which every reader's page load runs: with the branch, Postgres read hundreds
-- of times more for them on a database whose statistics it had not gathered.
--
-- None of them asks whether anything is published. A caller runs one only for
-- the series a grant names, and drops a row of any other series.

-- name: GetPreviewedSeriesDetail :one
-- GetSeriesDetail, previewed.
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
    sl.comment_mode,
    (
        SELECT COUNT(*)
        FROM previewed_free_episodes fe
        WHERE fe.series_id = s.id
            AND EXISTS (
                SELECT 1
                FROM episode_surfaces es
                WHERE es.episode_id = fe.episode_id
                    AND es.surface = sqlc.arg('surface')::text
            )
    )::int4 AS free_episode_count,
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
            ORDER BY cr.display_priority ASC NULLS LAST,
                sc.display_order ASC,
                c.name ASC
        ) FILTER (
            WHERE c.id IS NOT NULL
        ),
        '[]'
    )::jsonb AS creators,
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
                        'free_until',
                        fe.free_until,
                        'campaign_price',
                        ocp.campaign_price,
                        'campaign_ends_at',
                        ocp.campaign_ends_at
                    )
                    ORDER BY e.order_index ASC,
                        e.id ASC
                )
            FROM episodes e
                CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
                JOIN episode_listings el ON el.episode_id = e.id
                JOIN episode_surfaces pes ON pes.episode_id = e.id
                JOIN episode_purchase_availability epa ON epa.episode_id = e.id
                LEFT JOIN previewed_free_episodes fe ON fe.episode_id = e.id
                LEFT JOIN previewed_episode_campaign_prices ocp ON ocp.episode_id = e.id
            WHERE e.series_id = s.id
                AND pes.surface = sqlc.arg('surface')::text
        ),
        '[]'
    )::jsonb AS episodes,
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
    LEFT JOIN LATERAL (
        SELECT file_size_bytes
        FROM creator_image_variants
        WHERE creator_image_id = ci.id
        ORDER BY width DESC
        LIMIT 1
    ) civ ON true
WHERE s.public_id = sqlc.arg('public_id')
    AND s.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM series_surfaces pss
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

-- name: GetPreviewedSeriesAgeRating :one
-- GetPublishedSeriesAgeRating, previewed.
SELECT s.id,
    sl.age_rating
FROM series s
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('id')
    AND EXISTS (
        SELECT 1
        FROM series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: GetPreviewedEpisodeForTenant :one
-- GetPublishedEpisodeForTenant, previewed.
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
    (e.text_block_count IS NOT NULL)::boolean AS has_text,
    el.status,
    el.scheduled_at,
    el.published_at,
    s.public_id AS series_public_id,
    str.title AS series_title,
    str.locale AS series_title_locale,
    s.eye_catch_image_id AS series_eye_catch_image_id,
    si.updated_at AS series_eye_catch_image_updated_at,
    sl.age_rating AS series_age_rating,
    sl.comment_mode AS series_comment_mode,
    e.reading_direction,
    e.spread_start_index,
    sl.reading_direction AS series_reading_direction,
    sl.spread_start_index AS series_spread_start_index,
    (fe.episode_id IS NOT NULL)::boolean AS is_free,
    fe.free_until,
    ocp.campaign_price,
    ocp.campaign_ends_at,
    COALESCE(erc.count, 0)::bigint AS rating_count,
    epa.purchase_availability,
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
    LEFT JOIN previewed_free_episodes fe ON fe.episode_id = e.id
    LEFT JOIN previewed_episode_campaign_prices ocp ON ocp.episode_id = e.id
    LEFT JOIN episode_rating_counts erc ON erc.tenant_id = s.tenant_id
    AND erc.episode_id = e.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND (
        e.id = sqlc.narg('id')::uuid
        OR e.public_id = sqlc.narg('public_id')::text
    )
    AND EXISTS (
        SELECT 1
        FROM episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: ListPreviewedEpisodeNeighborsForTenant :many
-- ListPublishedEpisodeNeighborsForTenant, previewed.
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
            FROM previewed_free_episodes fe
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
        LEFT JOIN previewed_episode_campaign_prices ocp ON ocp.episode_id = e.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND e.series_id = sqlc.arg('series_id')
        AND (e.order_index, e.id) < (sqlc.arg('order_index')::int4, sqlc.arg('episode_id')::uuid)
        AND EXISTS (
            SELECT 1
            FROM episode_surfaces pes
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
            FROM previewed_free_episodes fe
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
        LEFT JOIN previewed_episode_campaign_prices ocp ON ocp.episode_id = e.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND e.series_id = sqlc.arg('series_id')
        AND (e.order_index, e.id) > (sqlc.arg('order_index')::int4, sqlc.arg('episode_id')::uuid)
        AND EXISTS (
            SELECT 1
            FROM episode_surfaces pes
            WHERE pes.episode_id = e.id
                AND pes.surface = sqlc.arg('surface')::text
        )
    ORDER BY e.order_index ASC,
        e.id ASC
    LIMIT 1
);

-- name: GetNextPreviewedFreeEpisodeForTenant :one
-- GetNextPublishedFreeEpisodeForTenant, previewed.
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
    JOIN previewed_free_episodes fe ON fe.episode_id = e.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    AND (e.order_index, e.id) > (sqlc.arg('order_index')::int4, sqlc.arg('episode_id')::uuid)
    AND EXISTS (
        SELECT 1
        FROM episode_surfaces pes
        WHERE pes.episode_id = e.id
            AND pes.surface = sqlc.arg('surface')::text
    )
ORDER BY e.order_index ASC,
    e.id ASC
LIMIT 1;

-- name: ListPreviewedEpisodeAccessInSeries :many
-- ListPublishedEpisodeAccessInSeries, previewed.
SELECT e.id,
    e.public_id,
    EXISTS (
        SELECT 1
        FROM previewed_free_episodes fe
        WHERE fe.episode_id = e.id
    ) AS free_to_everyone,
    COALESCE((
        SELECT g.kind
        FROM episode_grants g
        WHERE g.tenant_id = e.tenant_id
            AND g.user_id = sqlc.narg('user_id')::uuid
            AND g.episode_id = e.id
        ORDER BY CASE g.kind
                WHEN 'creator' THEN 0
                WHEN 'purchase' THEN 1
                WHEN 'access_ticket' THEN 2
                WHEN 'subscription' THEN 3
                ELSE 4
            END
        LIMIT 1
    ), '')::text AS grant_kind,
    EXISTS (
        SELECT 1
        FROM episode_grants g
        WHERE g.tenant_id = e.tenant_id
            AND g.user_id = sqlc.narg('user_id')::uuid
            AND g.episode_id = e.id
            AND g.purchase_kind = 'purchase'
    ) AS owned
FROM episodes e
    JOIN episode_surfaces pes ON pes.episode_id = e.id
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    AND pes.surface = sqlc.arg('surface')::text
ORDER BY e.order_index ASC,
    e.id ASC;

-- name: GetPreviewedSeriesForRemainderSale :one
-- GetSeriesForRemainderSale, previewed.
SELECT s.id,
    s.public_id,
    sl.bundle_discount_percent
FROM series s
    LEFT JOIN series_listings sl ON sl.series_id = s.id
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = sqlc.arg('id')
    AND EXISTS (
        SELECT 1
        FROM series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
LIMIT 1;

-- name: ListPreviewedSeriesRemainderEpisodes :many
-- ListSeriesRemainderEpisodes, previewed.
SELECT e.id,
    et.title,
    COALESCE(ocp.campaign_price, el.price)::integer AS price,
    el.reading_period_hours,
    EXISTS (
        SELECT 1
        FROM episode_grants g
        WHERE g.tenant_id = e.tenant_id
            AND g.user_id = sqlc.narg('user_id')::uuid
            AND g.episode_id = e.id
            AND g.purchase_kind = 'purchase'
    ) AS held,
    EXISTS (
        SELECT 1
        FROM episode_creators ec
            JOIN creator_accounts ca ON ca.tenant_id = ec.tenant_id
            AND ca.creator_id = ec.creator_id
        WHERE ec.tenant_id = e.tenant_id
            AND ec.episode_id = e.id
            AND ca.user_id = sqlc.narg('user_id')::uuid
    ) AS credited
FROM episodes e
    CROSS JOIN LATERAL episode_translation_for(e.id, sqlc.arg('locale')::text) et
    JOIN episode_surfaces pes ON pes.episode_id = e.id
    JOIN episode_listings el ON el.episode_id = e.id
    JOIN episode_purchase_availability epa ON epa.episode_id = e.id
    LEFT JOIN previewed_episode_campaign_prices ocp ON ocp.episode_id = e.id
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.series_id = sqlc.arg('series_id')
    AND pes.surface = sqlc.arg('surface')::text
    AND el.price > 0
    AND epa.purchase_availability = ANY (ARRAY['all'::text, sqlc.arg('surface')::text])
ORDER BY e.order_index ASC,
    e.id ASC;

-- name: GetPreviewedEpisodeImageAccess :one
-- What a previewed media token opens of one page, which image-server reads in
-- place of the publication state and the access the image queries answer for
-- this moment: whether any surface will show the episode, and whether the page
-- will be open to the reader, or to a guest with a NULL user_id, once it is
-- public. A free window open now and closed by then opens nothing.
SELECT EXISTS (
        SELECT 1
        FROM episode_surfaces es
        WHERE es.episode_id = e.id
    ) AS is_shown,
    (
        EXISTS (
            SELECT 1
            FROM previewed_free_episodes fe
            WHERE fe.episode_id = e.id
        )
        OR EXISTS (
            SELECT 1
            FROM episode_grants g
            WHERE g.tenant_id = e.tenant_id
                AND g.user_id = sqlc.narg('user_id')::uuid
                AND g.episode_id = e.id
        )
        OR episode_page_in_preview(e.id, ei.id)
    )::boolean AS has_access
FROM episode_images ei
    JOIN episodes e ON e.id = ei.episode_id
WHERE ei.tenant_id = sqlc.arg('tenant_id')
    AND ei.id = sqlc.arg('image_id');
