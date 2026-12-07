-- FUNCTION: sitemap_entry_has_url
-- Whether a row of sitemap_entries gives the storefront a URL to list. Every
-- query that reads the sitemap asks it, so that a page of rows and a file of
-- rows hold the same number of entries, and a file the storefront cuts at a
-- row boundary never holds rows it lists nothing for:
--
-- - a series, an episode, or a page (kinds 1, 2, and 6) needs a translation
--   in one of supported_locales, the locales the tenant offers
-- - a page needs a slug with a first segment, which the home page's has not
--   (the storefront lists "/" as its own index), and a first segment outside
--   refused_page_segments, where the site serves no page
--
-- refused_page_segments is an argument because the server keeps that list in
-- Go (pageslug), where the admin API refuses the same segments.
CREATE OR REPLACE FUNCTION sitemap_entry_has_url(
        kind integer,
        slug text,
        published_locales text [],
        supported_locales text [],
        refused_page_segments text []
    ) RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT (
            sitemap_entry_has_url.kind NOT IN (1, 2, 6)
            OR sitemap_entry_has_url.published_locales && sitemap_entry_has_url.supported_locales
        )
        AND (
            sitemap_entry_has_url.kind <> 6
            OR split_part(regexp_replace(sitemap_entry_has_url.slug, '^/', ''), '/', 1) <> ALL (
                array_append(sitemap_entry_has_url.refused_page_segments, '')
            )
        )
$$;
