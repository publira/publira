-- FUNCTION: episode_pages
-- The pages of an episode: its image rows with at least one stored rendition.
-- An upload writes the row before its renditions and outside a transaction, so
-- a failed one can leave a row no reader is ever shown, and a read that counted
-- it would find one page more than the viewer lists. Every read that lists or
-- counts an episode's pages takes them from here, and one that lists them sorts
-- by display_order, created_at, id, so that pages holding the same place come
-- out in one order everywhere.
--
-- It takes no tenant, so a query hands it an episode it has already found under
-- the tenant it is given.
--
-- A function rather than a view because the two functions below read it as soon
-- as this migration has run, on the previous release's connections as well: a
-- new view reaches no app role until the baseline seed grants it, while a new
-- function may be executed at once and reads tables those roles already hold.
CREATE FUNCTION episode_pages(episode_id uuid) RETURNS SETOF episode_images
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT ei.*
    FROM episode_images ei
    WHERE ei.episode_id = episode_pages.episode_id
        AND EXISTS (
            SELECT 1
            FROM episode_image_variants eiv
            WHERE eiv.episode_image_id = ei.id
        )
$$;

-- FUNCTION: episode_page_in_preview
-- Whether one page of an episode is among the pages its preview opens: the
-- first preview_page_count pages of a priced episode, in reading order. The
-- image route asks it of a page on the path that names a reader and on the one
-- that names nobody, and the catalog asks it of every page when it lists the
-- preview, so the three agree on which pages are open.
--
-- A free episode has no preview, whatever its count says: its whole body is
-- already open, and the count is kept for the day it is priced again. Whether
-- the episode is published, and the age rule, are the caller's to apply, as
-- they are for a free body.
CREATE OR REPLACE FUNCTION episode_page_in_preview(episode_id uuid, episode_image_id uuid)
    RETURNS boolean
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT episode_page_in_preview.episode_image_id IN (
        SELECT opening.id
        FROM episode_pages(episode_page_in_preview.episode_id) opening
        ORDER BY opening.display_order ASC,
            opening.created_at ASC,
            opening.id ASC
        -- No listing, or a free one, is no preview rather than no limit,
        -- which is what a NULL here would read as.
        LIMIT COALESCE((
            SELECT el.preview_page_count
            FROM episode_listings el
            WHERE el.episode_id = episode_page_in_preview.episode_id
                AND el.price > 0
        ), 0)
    )
$$;

-- FUNCTION: episode_has_pages
-- Whether an episode of tenant_id has a page a reader could open. An episode
-- with none is never published: the console saves a time that has passed as a
-- schedule instead, and the scheduled publication job lists and promotes an
-- episode only when this answers true, so its followers are told about it once
-- its pages are there rather than before.
CREATE OR REPLACE FUNCTION episode_has_pages(tenant_id uuid, episode_id uuid) RETURNS boolean
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM episode_pages(episode_has_pages.episode_id) page
        WHERE page.tenant_id = episode_has_pages.tenant_id
    )
$$;
