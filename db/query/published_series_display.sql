-- name: ListActiveSeriesByIDs :many
-- Display data for the published series, narrowed by tenant id and by the
-- surface the caller names.
-- No ORDER BY: the caller sorts the rows into the id order stage one settled
-- on.
SELECT s.id,
    s.public_id,
    tr.title,
    tr.synopsis,
    tr.locale AS title_locale,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    s.published_at,
    s.eye_catch_image_id,
    si.updated_at AS eye_catch_image_updated_at,
    (
        SELECT COUNT(*)
        FROM published_free_episodes fe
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
    -- The classification rides on this row rather than on queries of its own,
    -- so a page costs the round trips it did before series carried genres and
    -- tags. Both are sub-selects rather than joins because the row is already
    -- grouped for the creators, and a second and third join would multiply
    -- what that aggregate counts.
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
                    -- The tenant's own genre order rather than the order the
                    -- series was assigned them in, so every series presents
                    -- them the way the genre list does.
                    ORDER BY g.display_order ASC,
                        g.id ASC
                )
            FROM series_genres sg
                JOIN genres g ON g.id = sg.genre_id
                CROSS JOIN LATERAL genre_translation_for(g.id, sqlc.arg('locale')::text) gt
            WHERE sg.tenant_id = sqlc.arg('tenant_id')
                AND sg.series_id = s.id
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
                    -- Tags have no order of their own, so they read back by
                    -- name: the same series shows the same list every time.
                    ORDER BY t.name ASC,
                        t.id ASC
                )
            FROM series_tags st
                JOIN tags t ON t.id = st.tag_id
            WHERE st.tenant_id = sqlc.arg('tenant_id')
                AND st.series_id = s.id
        ),
        '[]'
    )::jsonb AS tags,
    CASE
        WHEN l.public_id IS NOT NULL THEN json_build_object(
            'public_id',
            l.public_id,
            'name',
            l.name
        )
        ELSE '{}'::json
    END::jsonb AS label_info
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
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.id = ANY(sqlc.arg('ids')::uuid [])
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
GROUP BY s.id,
    tr.title,
    tr.synopsis,
    tr.locale,
    sl.series_id,
    sl.status,
    sl.schedule_weekdays,
    sl.age_rating,
    l.public_id,
    l.name,
    si.updated_at;
