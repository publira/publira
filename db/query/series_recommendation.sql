-- The series lists the storefront recommends to every reader alike: the
-- tenant-wide recommendation list and the "more like this" strip under one
-- series, both ordered with a ranking snapshot content_ranking.sql reads. The
-- list ordered for one signed-in reader is in reader_recommendation.sql.
--
-- Expected plans:
--   ListRecommendedSeriesIDsAsc / ListRecommendedSeriesIDsDesc
--     -> no index; sorts one tenant's published series (see the note there)
--   ListRelatedSeriesIDsDesc / ListRelatedSeriesIDsAsc
--     -> no index; scores one tenant's published series (see the note there)

-- The keyset scan behind the storefront recommendation list. It takes one
-- ranking snapshot's items as they are stored and puts the ranked series first,
-- then every other published series newest first.
--
-- The sort key is (sort_rank, published_at, id). A series the snapshot does not
-- name borrows int4's maximum and sorts last; every rank a snapshot can hold is
-- below it. Ties are impossible: a rank is unique within a snapshot, and the
-- unranked share one sort_rank that id breaks.
--
-- sort_rank comes back with each row because the cursor is built from it. A
-- caller that recomputed the rank from the same JSON would have to fold
-- duplicates and missing ranks exactly the way min() and COALESCE do here, and
-- a token built on a value this query never sorted by points at the wrong page.
--
-- This is the one list query here that no index can serve. Its first sort key
-- comes from the snapshot's JSONB rather than from a column of series, so the
-- scan reads the tenant's published series and sorts them. That is bounded by
-- one tenant's catalogue, and ranking_items is one snapshot (50 items by
-- default), folded per entity_id so the LEFT JOIN cannot multiply rows.
-- name: ListRecommendedSeriesIDsAsc :many
WITH ranked AS (
    SELECT (item->>'entity_id')::uuid AS entity_id,
        min((item->>'rank')::int)::int AS rank
    FROM jsonb_array_elements(sqlc.arg('ranking_items')::jsonb) AS item
    GROUP BY (item->>'entity_id')::uuid
),
candidate AS (
    SELECT s.id,
        s.published_at,
        COALESCE(r.rank, 2147483647)::int AS sort_rank
    FROM series s
        LEFT JOIN ranked r ON r.entity_id = s.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = s.id
                AND pss.surface = sqlc.arg('surface')::text
        )
)
SELECT id, sort_rank
FROM candidate
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR sort_rank > sqlc.narg('cursor_rank')::int
        OR (
            sort_rank = sqlc.narg('cursor_rank')::int
            AND (
                (
                    sqlc.arg('cursor_inclusive')::boolean
                    AND (published_at, id) <= (
                        sqlc.narg('cursor_published_at')::timestamptz,
                        sqlc.narg('cursor_id')::uuid
                    )
                )
                OR (
                    NOT sqlc.arg('cursor_inclusive')::boolean
                    AND (published_at, id) < (
                        sqlc.narg('cursor_published_at')::timestamptz,
                        sqlc.narg('cursor_id')::uuid
                    )
                )
            )
        )
    )
ORDER BY sort_rank ASC,
    published_at DESC,
    id DESC
LIMIT sqlc.arg('limit');

-- ListRecommendedSeriesIDsAsc walked the other way. It exists only to build a
-- previous page; the order it describes is the same one.
-- name: ListRecommendedSeriesIDsDesc :many
WITH ranked AS (
    SELECT (item->>'entity_id')::uuid AS entity_id,
        min((item->>'rank')::int)::int AS rank
    FROM jsonb_array_elements(sqlc.arg('ranking_items')::jsonb) AS item
    GROUP BY (item->>'entity_id')::uuid
),
candidate AS (
    SELECT s.id,
        s.published_at,
        COALESCE(r.rank, 2147483647)::int AS sort_rank
    FROM series s
        LEFT JOIN ranked r ON r.entity_id = s.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = s.id
                AND pss.surface = sqlc.arg('surface')::text
        )
)
SELECT id, sort_rank
FROM candidate
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR sort_rank < sqlc.narg('cursor_rank')::int
        OR (
            sort_rank = sqlc.narg('cursor_rank')::int
            AND (
                (
                    sqlc.arg('cursor_inclusive')::boolean
                    AND (published_at, id) >= (
                        sqlc.narg('cursor_published_at')::timestamptz,
                        sqlc.narg('cursor_id')::uuid
                    )
                )
                OR (
                    NOT sqlc.arg('cursor_inclusive')::boolean
                    AND (published_at, id) > (
                        sqlc.narg('cursor_published_at')::timestamptz,
                        sqlc.narg('cursor_id')::uuid
                    )
                )
            )
        )
    )
ORDER BY sort_rank DESC,
    published_at ASC,
    id ASC
LIMIT sqlc.arg('limit');

-- The keyset scan behind the "more like this" strip. It scores every other
-- published series of the tenant against one series and orders the whole
-- catalogue by that score, so the strip has something to show under a series
-- that shares nothing with anything.
--
-- A shared creator is the strongest signal a catalogue this size carries and
-- counts 3; the same label counts 2, because an imprint groups titles a reader
-- who liked one is likely to want; a shared genre or tag counts 1 each, and
-- several of them add up to a label or a creator. The subject's own creators,
-- genres, and tags are read here rather than passed in, so the score and the
-- sets it is computed from can never come from two different moments.
--
-- The sort key is (score, sort_rank, published_at, id). Ties on the score are
-- broken by the latest weekly ranking, which is what makes the unrelated tail
-- the storefront's own order rather than an arbitrary one; a series the
-- snapshot does not name borrows int4's maximum and sorts behind the ranked,
-- exactly as it does in ListRecommendedSeriesIDsAsc. published_at and then id
-- settle the rest, and id keeps the key unique.
--
-- No index serves this either: the first sort key is computed per row. The
-- scan is bounded by one tenant's published series, each scored by three
-- lookups on primary-key-ordered join tables.
-- name: ListRelatedSeriesIDsDesc :many
WITH subject AS (
    SELECT s.id,
        s.label_id
    FROM series s
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.id = sqlc.arg('series_id')
),
subject_creators AS (
    SELECT sc.creator_id
    FROM series_creators sc
    WHERE sc.series_id = sqlc.arg('series_id')
),
subject_genres AS (
    SELECT sg.genre_id
    FROM series_genres sg
    WHERE sg.series_id = sqlc.arg('series_id')
),
subject_tags AS (
    SELECT st.tag_id
    FROM series_tags st
    WHERE st.series_id = sqlc.arg('series_id')
),
ranked AS (
    SELECT (item->>'entity_id')::uuid AS entity_id,
        min((item->>'rank')::int)::int AS rank
    FROM jsonb_array_elements(sqlc.arg('ranking_items')::jsonb) AS item
    GROUP BY (item->>'entity_id')::uuid
),
candidate AS (
    SELECT s.id,
        s.published_at,
        (
            3 * (
                SELECT count(*)
                FROM series_creators sc
                WHERE sc.series_id = s.id
                    AND sc.creator_id IN (
                        SELECT creator_id
                        FROM subject_creators
                    )
            ) + CASE
                WHEN s.label_id IS NOT NULL
                AND s.label_id = (
                    SELECT label_id
                    FROM subject
                ) THEN 2
                ELSE 0
            END + (
                SELECT count(*)
                FROM series_genres sg
                WHERE sg.series_id = s.id
                    AND sg.genre_id IN (
                        SELECT genre_id
                        FROM subject_genres
                    )
            ) + (
                SELECT count(*)
                FROM series_tags st
                WHERE st.series_id = s.id
                    AND st.tag_id IN (
                        SELECT tag_id
                        FROM subject_tags
                    )
            )
        )::int AS score,
        COALESCE(r.rank, 2147483647)::int AS sort_rank
    FROM series s
        LEFT JOIN ranked r ON r.entity_id = s.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.id <> sqlc.arg('series_id')
        AND EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = s.id
                AND pss.surface = sqlc.arg('surface')::text
        )
)
SELECT id, score, sort_rank
FROM candidate
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR score < sqlc.narg('cursor_score')::int
        OR (
            score = sqlc.narg('cursor_score')::int
            AND (
                sort_rank > sqlc.narg('cursor_rank')::int
                OR (
                    sort_rank = sqlc.narg('cursor_rank')::int
                    AND (
                        (
                            sqlc.arg('cursor_inclusive')::boolean
                            AND (published_at, id) <= (
                                sqlc.narg('cursor_published_at')::timestamptz,
                                sqlc.narg('cursor_id')::uuid
                            )
                        )
                        OR (
                            NOT sqlc.arg('cursor_inclusive')::boolean
                            AND (published_at, id) < (
                                sqlc.narg('cursor_published_at')::timestamptz,
                                sqlc.narg('cursor_id')::uuid
                            )
                        )
                    )
                )
            )
        )
    )
ORDER BY score DESC,
    sort_rank ASC,
    published_at DESC,
    id DESC
LIMIT sqlc.arg('limit');

-- ListRelatedSeriesIDsDesc walked the other way. It exists only to build a
-- previous page; the order it describes is the same one.
-- name: ListRelatedSeriesIDsAsc :many
WITH subject AS (
    SELECT s.id,
        s.label_id
    FROM series s
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.id = sqlc.arg('series_id')
),
subject_creators AS (
    SELECT sc.creator_id
    FROM series_creators sc
    WHERE sc.series_id = sqlc.arg('series_id')
),
subject_genres AS (
    SELECT sg.genre_id
    FROM series_genres sg
    WHERE sg.series_id = sqlc.arg('series_id')
),
subject_tags AS (
    SELECT st.tag_id
    FROM series_tags st
    WHERE st.series_id = sqlc.arg('series_id')
),
ranked AS (
    SELECT (item->>'entity_id')::uuid AS entity_id,
        min((item->>'rank')::int)::int AS rank
    FROM jsonb_array_elements(sqlc.arg('ranking_items')::jsonb) AS item
    GROUP BY (item->>'entity_id')::uuid
),
candidate AS (
    SELECT s.id,
        s.published_at,
        (
            3 * (
                SELECT count(*)
                FROM series_creators sc
                WHERE sc.series_id = s.id
                    AND sc.creator_id IN (
                        SELECT creator_id
                        FROM subject_creators
                    )
            ) + CASE
                WHEN s.label_id IS NOT NULL
                AND s.label_id = (
                    SELECT label_id
                    FROM subject
                ) THEN 2
                ELSE 0
            END + (
                SELECT count(*)
                FROM series_genres sg
                WHERE sg.series_id = s.id
                    AND sg.genre_id IN (
                        SELECT genre_id
                        FROM subject_genres
                    )
            ) + (
                SELECT count(*)
                FROM series_tags st
                WHERE st.series_id = s.id
                    AND st.tag_id IN (
                        SELECT tag_id
                        FROM subject_tags
                    )
            )
        )::int AS score,
        COALESCE(r.rank, 2147483647)::int AS sort_rank
    FROM series s
        LEFT JOIN ranked r ON r.entity_id = s.id
    WHERE s.tenant_id = sqlc.arg('tenant_id')
        AND s.id <> sqlc.arg('series_id')
        AND EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = s.id
                AND pss.surface = sqlc.arg('surface')::text
        )
)
SELECT id, score, sort_rank
FROM candidate
WHERE (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR score > sqlc.narg('cursor_score')::int
        OR (
            score = sqlc.narg('cursor_score')::int
            AND (
                sort_rank < sqlc.narg('cursor_rank')::int
                OR (
                    sort_rank = sqlc.narg('cursor_rank')::int
                    AND (
                        (
                            sqlc.arg('cursor_inclusive')::boolean
                            AND (published_at, id) >= (
                                sqlc.narg('cursor_published_at')::timestamptz,
                                sqlc.narg('cursor_id')::uuid
                            )
                        )
                        OR (
                            NOT sqlc.arg('cursor_inclusive')::boolean
                            AND (published_at, id) > (
                                sqlc.narg('cursor_published_at')::timestamptz,
                                sqlc.narg('cursor_id')::uuid
                            )
                        )
                    )
                )
            )
        )
    )
ORDER BY score ASC,
    sort_rank DESC,
    published_at ASC,
    id ASC
LIMIT sqlc.arg('limit');
