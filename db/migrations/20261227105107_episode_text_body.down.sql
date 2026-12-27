-- episode_has_pages as 20261222063416_episode_pages left it.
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

ALTER TABLE ONLY episode_reading_positions
    DROP COLUMN text_body;

ALTER TABLE ONLY episodes
    DROP COLUMN text_block_count;

DROP TABLE episode_texts;
