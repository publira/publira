-- FUNCTION: episode_has_pages
-- Whether an episode of tenant_id has a page a reader could open: a page with
-- a stored rendition, which is what the reader's queries list. A page row is
-- written before its renditions are uploaded and is left behind when the
-- upload fails, so the row alone is not a page. An episode with none is never
-- published: the console saves a time that has passed as a
-- schedule instead, and the scheduled publication job lists and promotes an
-- episode only when this answers true, so its followers are told about it once
-- its pages are there rather than before.
CREATE FUNCTION episode_has_pages(tenant_id uuid, episode_id uuid) RETURNS boolean
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM episode_images ei
            JOIN episode_image_variants eiv ON eiv.episode_image_id = ei.id
        WHERE ei.tenant_id = episode_has_pages.tenant_id
            AND ei.episode_id = episode_has_pages.episode_id
    )
$$;
