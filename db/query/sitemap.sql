-- The sitemap reads sitemap_entries, which states what a sitemap holds. The
-- list is sorted by (kind, id): kind is the SitemapEntryKind number, and id the
-- UUIDv7 of the row, which is unique within a kind. Backward calls the
-- descending query, and the caller sorts the rows back.
-- cursor rules: proto/README.md.
--
-- Every query here reads only the rows sitemap_entry_has_url admits, so a page
-- of rows and a file of rows hold the same number of entries.
-- name: ListSitemapEntriesAsc :many
SELECT kind::int4 AS kind,
    id,
    public_id,
    series_public_id,
    slug,
    last_modified_at,
    published_locales
FROM sitemap_entries
WHERE tenant_id = sqlc.arg('tenant_id')
    AND surface = sqlc.arg('surface')::text
    AND sitemap_entry_has_url(
        kind,
        slug,
        published_locales,
        sqlc.arg('supported_locales')::text [],
        sqlc.arg('refused_page_segments')::text []
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (kind, id) >= (
                sqlc.narg('cursor_kind')::int4,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (kind, id) > (
                sqlc.narg('cursor_kind')::int4,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY kind ASC,
    id ASC
LIMIT sqlc.arg('limit');

-- name: ListSitemapEntriesDesc :many
-- The backward direction of ListSitemapEntriesAsc.
SELECT kind::int4 AS kind,
    id,
    public_id,
    series_public_id,
    slug,
    last_modified_at,
    published_locales
FROM sitemap_entries
WHERE tenant_id = sqlc.arg('tenant_id')
    AND surface = sqlc.arg('surface')::text
    AND sitemap_entry_has_url(
        kind,
        slug,
        published_locales,
        sqlc.arg('supported_locales')::text [],
        sqlc.arg('refused_page_segments')::text []
    )
    AND (
        sqlc.narg('cursor_id')::uuid IS NULL
        OR (
            sqlc.arg('cursor_inclusive')::boolean
            AND (kind, id) <= (
                sqlc.narg('cursor_kind')::int4,
                sqlc.narg('cursor_id')::uuid
            )
        )
        OR (
            NOT sqlc.arg('cursor_inclusive')::boolean
            AND (kind, id) < (
                sqlc.narg('cursor_kind')::int4,
                sqlc.narg('cursor_id')::uuid
            )
        )
    )
ORDER BY kind DESC,
    id DESC
LIMIT sqlc.arg('limit');

-- name: ListSitemapFileBoundaries :many
-- The last row of each file when the list ListSitemapEntriesAsc walks is cut
-- into files of rows_per_file rows, except the list's own last row, after
-- which no file starts. A file starts after the row before it, so these are
-- the rows a ListSitemapEntries token names. Numbering the rows is a scan of
-- the tenant's list, but only of the sort keys, and nothing between two
-- boundaries leaves the database.
SELECT kind::int4 AS kind,
    id
FROM (
        SELECT kind,
            id,
            row_number() OVER (
                ORDER BY kind,
                    id
            ) AS position,
            count(*) OVER () AS total
        FROM sitemap_entries
        WHERE tenant_id = sqlc.arg('tenant_id')
            AND surface = sqlc.arg('surface')::text
            AND sitemap_entry_has_url(
                kind,
                slug,
                published_locales,
                sqlc.arg('supported_locales')::text [],
                sqlc.arg('refused_page_segments')::text []
            )
    ) numbered
WHERE position % sqlc.arg('rows_per_file')::int8 = 0
    AND position < total
ORDER BY kind ASC,
    id ASC
LIMIT sqlc.arg('limit');
