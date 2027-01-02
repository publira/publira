-- The published series list, as the storefront reads the whole catalogue and
-- as the SQL search backend answers a keyword search. The published series of
-- one creator are in creator.sql, and those of one label in label.sql.
--
-- The cursor pagination of the published series list runs in two stages.
--
-- Stage one is the six keyset scans below, which settle the ids of one page
-- and hand each back with the value it was sorted by, which a token is built
-- from. The sort key is (published_at, id), (title, id), or
-- (latest_episode_at, id); id is a UUIDv7, so the order stays unique even when
-- the sorted value ties. Every sort order gets its own query with a fixed
-- ORDER BY, because branching with CASE stops the rows from being read in
-- index order and puts a full sort ahead of the LIMIT. The published_at
-- queries walk idx_series_tenant_published_at directly, and compare
-- is_published themselves beside published_series_surfaces because the index
-- is in published_at order only under one value of it. The title queries sort
-- on the title of the translation series_translation_for picks for the
-- reader's locale, which no index holds, so they sort the tenant's published
-- series ahead of the LIMIT. Backward calls the query of the reversed order,
-- and the caller sorts the rows back.
--
-- Stage two is ListActiveSeriesByIDs in published_series_display.sql, which
-- builds the display data for the ids stage one settled on.
--
-- Every stage-one query carries the same five filters, because a filter
-- narrows the list rather than ordering it and the token is bound to the set
-- that was on. Each is written as EXISTS so the planner may drive the scan
-- from either side: the ordering index when the filter keeps most of the
-- catalogue, and idx_series_genres_tenant_genre, idx_series_tags_tenant_tag,
-- idx_series_listings_tenant_status, or idx_series_listings_schedule_weekdays
-- when it keeps a handful.
--
-- The keyword search is the same list narrowed once more, by query_pattern,
-- which is NULL for a list. A search therefore sorts and filters exactly as a
-- list does, and both read the same scans. The caller builds query_pattern as
-- '%q%' and makes the ILIKE %/_ literal with ESCAPE '!'. ILIKE '%q%' cannot
-- ride a btree, so the scan reads the tenant's published series while the
-- LIMIT still bites after narrowing by tenant and publication. Once the row
-- count makes the latency visible, add a pg_trgm GIN index on
-- series_translations.title and synopsis and on creators.name. It matches the
-- translation series_translation_for picks for the reader's locale, the one the
-- reader is shown, as the OpenSearch index of that locale holds, and the names
-- of the creators series_creators credits, which are the same in every locale.
--
-- Every query also keeps only what a reader can open on the calling surface,
-- through published_series_surfaces for the series, and what that surface may
-- show, through episode_surfaces for the episodes counted into them. The token
-- names the surface it was built on as well, for the reason it names the
-- filters.
--
-- What counts as a free episode is the published_free_episodes view, which
-- both stages read: stage one keeps only the series that have such an episode
-- when the caller asks for those, and stage two counts them into
-- free_episode_count, so a series the filter kept never reports none.
--
-- cursor rules: proto/README.md.

-- name: ListActiveSeriesIDsByPublishedAtDesc :many
SELECT s.id,
    s.published_at
FROM series s
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.is_published = true
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
    AND (
        NOT sqlc.arg('has_free_episodes')::boolean
        OR EXISTS (
            SELECT 1
            FROM published_free_episodes fe
            WHERE fe.series_id = s.id
                AND EXISTS (
                    SELECT 1
                    FROM episode_surfaces es
                    WHERE es.episode_id = fe.episode_id
                        AND es.surface = sqlc.arg('surface')::text
                )
        )
    )
    AND (
        sqlc.narg('genre_public_id')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
                JOIN genres g ON g.id = sg.genre_id
            WHERE sg.tenant_id = sqlc.arg('tenant_id')
                AND sg.series_id = s.id
                AND g.public_id = sqlc.narg('genre_public_id')::text
        )
    )
    AND (
        sqlc.narg('tag_slug')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_tags st
                JOIN tags t ON t.id = st.tag_id
            WHERE st.tenant_id = sqlc.arg('tenant_id')
                AND st.series_id = s.id
                AND t.slug = sqlc.narg('tag_slug')::text
        )
    )
    AND (
        sqlc.narg('status')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.status = sqlc.narg('status')::text
        )
    )
    AND (
        sqlc.narg('weekday')::int2 IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.schedule_weekdays @> ARRAY[sqlc.narg('weekday')::int2]
        )
    )
    AND (
        sqlc.narg('query_pattern')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_translation_for(s.id, sqlc.arg('locale')::text) qt
            WHERE qt.title ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
                OR qt.synopsis ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
        OR EXISTS (
            SELECT 1
            FROM series_creators qsc
                JOIN creators qc ON qc.id = qsc.creator_id
            WHERE qsc.tenant_id = sqlc.arg('tenant_id')
                AND qsc.series_id = s.id
                AND qc.name ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (s.published_at, s.id) <= (
                sqlc.narg('cursor_published_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (s.published_at, s.id) < (
                sqlc.narg('cursor_published_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY s.published_at DESC,
    s.id DESC
LIMIT sqlc.arg('limit');

-- name: ListActiveSeriesIDsByPublishedAtAsc :many
SELECT s.id,
    s.published_at
FROM series s
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND s.is_published = true
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
    AND (
        NOT sqlc.arg('has_free_episodes')::boolean
        OR EXISTS (
            SELECT 1
            FROM published_free_episodes fe
            WHERE fe.series_id = s.id
                AND EXISTS (
                    SELECT 1
                    FROM episode_surfaces es
                    WHERE es.episode_id = fe.episode_id
                        AND es.surface = sqlc.arg('surface')::text
                )
        )
    )
    AND (
        sqlc.narg('genre_public_id')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
                JOIN genres g ON g.id = sg.genre_id
            WHERE sg.tenant_id = sqlc.arg('tenant_id')
                AND sg.series_id = s.id
                AND g.public_id = sqlc.narg('genre_public_id')::text
        )
    )
    AND (
        sqlc.narg('tag_slug')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_tags st
                JOIN tags t ON t.id = st.tag_id
            WHERE st.tenant_id = sqlc.arg('tenant_id')
                AND st.series_id = s.id
                AND t.slug = sqlc.narg('tag_slug')::text
        )
    )
    AND (
        sqlc.narg('status')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.status = sqlc.narg('status')::text
        )
    )
    AND (
        sqlc.narg('weekday')::int2 IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.schedule_weekdays @> ARRAY[sqlc.narg('weekday')::int2]
        )
    )
    AND (
        sqlc.narg('query_pattern')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_translation_for(s.id, sqlc.arg('locale')::text) qt
            WHERE qt.title ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
                OR qt.synopsis ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
        OR EXISTS (
            SELECT 1
            FROM series_creators qsc
                JOIN creators qc ON qc.id = qsc.creator_id
            WHERE qsc.tenant_id = sqlc.arg('tenant_id')
                AND qsc.series_id = s.id
                AND qc.name ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (s.published_at, s.id) >= (
                sqlc.narg('cursor_published_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (s.published_at, s.id) > (
                sqlc.narg('cursor_published_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY s.published_at ASC,
    s.id ASC
LIMIT sqlc.arg('limit');

-- name: ListActiveSeriesIDsByTitleAsc :many
SELECT s.id,
    tr.title
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) tr
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
    AND (
        NOT sqlc.arg('has_free_episodes')::boolean
        OR EXISTS (
            SELECT 1
            FROM published_free_episodes fe
            WHERE fe.series_id = s.id
                AND EXISTS (
                    SELECT 1
                    FROM episode_surfaces es
                    WHERE es.episode_id = fe.episode_id
                        AND es.surface = sqlc.arg('surface')::text
                )
        )
    )
    AND (
        sqlc.narg('genre_public_id')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
                JOIN genres g ON g.id = sg.genre_id
            WHERE sg.tenant_id = sqlc.arg('tenant_id')
                AND sg.series_id = s.id
                AND g.public_id = sqlc.narg('genre_public_id')::text
        )
    )
    AND (
        sqlc.narg('tag_slug')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_tags st
                JOIN tags t ON t.id = st.tag_id
            WHERE st.tenant_id = sqlc.arg('tenant_id')
                AND st.series_id = s.id
                AND t.slug = sqlc.narg('tag_slug')::text
        )
    )
    AND (
        sqlc.narg('status')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.status = sqlc.narg('status')::text
        )
    )
    AND (
        sqlc.narg('weekday')::int2 IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.schedule_weekdays @> ARRAY[sqlc.narg('weekday')::int2]
        )
    )
    AND (
        sqlc.narg('query_pattern')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_translation_for(s.id, sqlc.arg('locale')::text) qt
            WHERE qt.title ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
                OR qt.synopsis ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
        OR EXISTS (
            SELECT 1
            FROM series_creators qsc
                JOIN creators qc ON qc.id = qsc.creator_id
            WHERE qsc.tenant_id = sqlc.arg('tenant_id')
                AND qsc.series_id = s.id
                AND qc.name ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (tr.title, s.id) >= (
                sqlc.narg('cursor_title')::text,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (tr.title, s.id) > (
                sqlc.narg('cursor_title')::text,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY tr.title ASC,
    s.id ASC
LIMIT sqlc.arg('limit');

-- name: ListActiveSeriesIDsByTitleDesc :many
SELECT s.id,
    tr.title
FROM series s
    CROSS JOIN LATERAL series_translation_for(s.id, sqlc.arg('locale')::text) tr
WHERE s.tenant_id = sqlc.arg('tenant_id')
    AND EXISTS (
        SELECT 1
        FROM published_series_surfaces pss
        WHERE pss.series_id = s.id
            AND pss.surface = sqlc.arg('surface')::text
    )
    AND (
        NOT sqlc.arg('has_free_episodes')::boolean
        OR EXISTS (
            SELECT 1
            FROM published_free_episodes fe
            WHERE fe.series_id = s.id
                AND EXISTS (
                    SELECT 1
                    FROM episode_surfaces es
                    WHERE es.episode_id = fe.episode_id
                        AND es.surface = sqlc.arg('surface')::text
                )
        )
    )
    AND (
        sqlc.narg('genre_public_id')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_genres sg
                JOIN genres g ON g.id = sg.genre_id
            WHERE sg.tenant_id = sqlc.arg('tenant_id')
                AND sg.series_id = s.id
                AND g.public_id = sqlc.narg('genre_public_id')::text
        )
    )
    AND (
        sqlc.narg('tag_slug')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_tags st
                JOIN tags t ON t.id = st.tag_id
            WHERE st.tenant_id = sqlc.arg('tenant_id')
                AND st.series_id = s.id
                AND t.slug = sqlc.narg('tag_slug')::text
        )
    )
    AND (
        sqlc.narg('status')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.status = sqlc.narg('status')::text
        )
    )
    AND (
        sqlc.narg('weekday')::int2 IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_listings sl
            WHERE sl.tenant_id = sqlc.arg('tenant_id')
                AND sl.series_id = s.id
                AND sl.schedule_weekdays @> ARRAY[sqlc.narg('weekday')::int2]
        )
    )
    AND (
        sqlc.narg('query_pattern')::text IS NULL
        OR EXISTS (
            SELECT 1
            FROM series_translation_for(s.id, sqlc.arg('locale')::text) qt
            WHERE qt.title ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
                OR qt.synopsis ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
        OR EXISTS (
            SELECT 1
            FROM series_creators qsc
                JOIN creators qc ON qc.id = qsc.creator_id
            WHERE qsc.tenant_id = sqlc.arg('tenant_id')
                AND qsc.series_id = s.id
                AND qc.name ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
        )
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (tr.title, s.id) <= (
                sqlc.narg('cursor_title')::text,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (tr.title, s.id) < (
                sqlc.narg('cursor_title')::text,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY tr.title DESC,
    s.id DESC
LIMIT sqlc.arg('limit');

-- The latest-update order, and the only stage-one pair no index can serve.
-- Its sort key is the newest published episode of each series, which lives in
-- episode_listings rather than in a column of series, so the scan reads the
-- tenant's published series and sorts them. That is bounded by one tenant's
-- catalogue, and the per-series lookup walks idx_episodes_series_order_index
-- into the listing's primary key.
--
-- A series whose episodes are all still unpublished falls back to its own
-- publication instant, which is the last thing that happened to it. The
-- fallback is also what keeps the sort key non-null, so the keyset comparison
-- needs no ordering rule for a missing value.
--
-- latest_episode_at comes back with each row because the cursor is built from
-- it, the way ListRecommendedSeriesIDsAsc hands back the rank it sorted by: a
-- caller that recomputed it would be reading a second NOW(), and a token built
-- on a value this query never sorted by points at the wrong page.
-- name: ListActiveSeriesIDsByLatestEpisodeAtDesc :many
WITH candidate AS (
    SELECT s.id,
        COALESCE(
            (
                SELECT max(el.published_at)
                FROM episodes e
                    JOIN episode_listings el ON el.episode_id = e.id
                    JOIN published_episode_surfaces pes ON pes.episode_id = e.id
                WHERE e.series_id = s.id
                    AND pes.surface = sqlc.arg('surface')::text
            ),
            s.published_at
        )::timestamptz AS latest_episode_at
    FROM series s
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = s.id
                AND pss.surface = sqlc.arg('surface')::text
        )
        AND (
            NOT sqlc.arg('has_free_episodes')::boolean
            OR EXISTS (
                SELECT 1
                FROM published_free_episodes fe
                WHERE fe.series_id = s.id
                    AND EXISTS (
                        SELECT 1
                        FROM episode_surfaces es
                        WHERE es.episode_id = fe.episode_id
                            AND es.surface = sqlc.arg('surface')::text
                    )
            )
        )
        AND (
            sqlc.narg('genre_public_id')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_genres sg
                    JOIN genres g ON g.id = sg.genre_id
                WHERE sg.tenant_id = sqlc.arg('tenant_id')
                    AND sg.series_id = s.id
                    AND g.public_id = sqlc.narg('genre_public_id')::text
            )
        )
        AND (
            sqlc.narg('tag_slug')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_tags st
                    JOIN tags t ON t.id = st.tag_id
                WHERE st.tenant_id = sqlc.arg('tenant_id')
                    AND st.series_id = s.id
                    AND t.slug = sqlc.narg('tag_slug')::text
            )
        )
        AND (
            sqlc.narg('status')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_listings sl
                WHERE sl.tenant_id = sqlc.arg('tenant_id')
                    AND sl.series_id = s.id
                    AND sl.status = sqlc.narg('status')::text
            )
        )
        AND (
            sqlc.narg('weekday')::int2 IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_listings sl
                WHERE sl.tenant_id = sqlc.arg('tenant_id')
                    AND sl.series_id = s.id
                    AND sl.schedule_weekdays @> ARRAY[sqlc.narg('weekday')::int2]
            )
        )
        AND (
            sqlc.narg('query_pattern')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_translation_for(s.id, sqlc.arg('locale')::text) qt
                WHERE qt.title ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
                    OR qt.synopsis ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
            )
            OR EXISTS (
                SELECT 1
                FROM series_creators qsc
                    JOIN creators qc ON qc.id = qsc.creator_id
                WHERE qsc.tenant_id = sqlc.arg('tenant_id')
                    AND qsc.series_id = s.id
                    AND qc.name ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
            )
        )
)
SELECT id,
    latest_episode_at
FROM candidate
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (latest_episode_at, id) <= (
                sqlc.narg('cursor_latest_episode_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (latest_episode_at, id) < (
                sqlc.narg('cursor_latest_episode_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY latest_episode_at DESC,
    id DESC
LIMIT sqlc.arg('limit');

-- name: ListActiveSeriesIDsByLatestEpisodeAtAsc :many
WITH candidate AS (
    SELECT s.id,
        COALESCE(
            (
                SELECT max(el.published_at)
                FROM episodes e
                    JOIN episode_listings el ON el.episode_id = e.id
                    JOIN published_episode_surfaces pes ON pes.episode_id = e.id
                WHERE e.series_id = s.id
                    AND pes.surface = sqlc.arg('surface')::text
            ),
            s.published_at
        )::timestamptz AS latest_episode_at
    FROM series s
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = s.id
                AND pss.surface = sqlc.arg('surface')::text
        )
        AND (
            NOT sqlc.arg('has_free_episodes')::boolean
            OR EXISTS (
                SELECT 1
                FROM published_free_episodes fe
                WHERE fe.series_id = s.id
                    AND EXISTS (
                        SELECT 1
                        FROM episode_surfaces es
                        WHERE es.episode_id = fe.episode_id
                            AND es.surface = sqlc.arg('surface')::text
                    )
            )
        )
        AND (
            sqlc.narg('genre_public_id')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_genres sg
                    JOIN genres g ON g.id = sg.genre_id
                WHERE sg.tenant_id = sqlc.arg('tenant_id')
                    AND sg.series_id = s.id
                    AND g.public_id = sqlc.narg('genre_public_id')::text
            )
        )
        AND (
            sqlc.narg('tag_slug')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_tags st
                    JOIN tags t ON t.id = st.tag_id
                WHERE st.tenant_id = sqlc.arg('tenant_id')
                    AND st.series_id = s.id
                    AND t.slug = sqlc.narg('tag_slug')::text
            )
        )
        AND (
            sqlc.narg('status')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_listings sl
                WHERE sl.tenant_id = sqlc.arg('tenant_id')
                    AND sl.series_id = s.id
                    AND sl.status = sqlc.narg('status')::text
            )
        )
        AND (
            sqlc.narg('weekday')::int2 IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_listings sl
                WHERE sl.tenant_id = sqlc.arg('tenant_id')
                    AND sl.series_id = s.id
                    AND sl.schedule_weekdays @> ARRAY[sqlc.narg('weekday')::int2]
            )
        )
        AND (
            sqlc.narg('query_pattern')::text IS NULL
            OR EXISTS (
                SELECT 1
                FROM series_translation_for(s.id, sqlc.arg('locale')::text) qt
                WHERE qt.title ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
                    OR qt.synopsis ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
            )
            OR EXISTS (
                SELECT 1
                FROM series_creators qsc
                    JOIN creators qc ON qc.id = qsc.creator_id
                WHERE qsc.tenant_id = sqlc.arg('tenant_id')
                    AND qsc.series_id = s.id
                    AND qc.name ILIKE sqlc.narg('query_pattern')::text ESCAPE '!'
            )
        )
)
SELECT id,
    latest_episode_at
FROM candidate
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (latest_episode_at, id) >= (
                sqlc.narg('cursor_latest_episode_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (latest_episode_at, id) > (
                sqlc.narg('cursor_latest_episode_at')::timestamptz,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY latest_episode_at ASC,
    id ASC
LIMIT sqlc.arg('limit');
