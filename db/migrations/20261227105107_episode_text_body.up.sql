-- An episode's body may be text, as a novel's is, instead of page images. The
-- text is one row beside the episode rather than a row per block, because it is
-- saved and read whole.

-- TABLE: episode_texts
-- blocks is the array server/internal/episodetext writes and reads: paragraphs
-- and headings in reading order, each a list of runs of text.
CREATE TABLE episode_texts (
    episode_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    blocks jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT episode_texts_blocks_check CHECK ((jsonb_typeof(blocks) = 'array'::text))
);

-- CONSTRAINT: episode_texts episode_texts_pkey
ALTER TABLE ONLY episode_texts
    ADD CONSTRAINT episode_texts_pkey PRIMARY KEY (episode_id);

-- FK CONSTRAINT: episode_texts episode_texts_tenant_episode_id_fkey
ALTER TABLE ONLY episode_texts
    ADD CONSTRAINT episode_texts_tenant_episode_id_fkey FOREIGN KEY (tenant_id, episode_id) REFERENCES episodes(tenant_id, id) ON DELETE CASCADE;

-- FK CONSTRAINT: episode_texts episode_texts_tenant_id_fkey
ALTER TABLE ONLY episode_texts
    ADD CONSTRAINT episode_texts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- INDEX: idx_episode_texts_tenant_id
CREATE INDEX idx_episode_texts_tenant_id ON episode_texts USING btree (tenant_id);

-- ROW SECURITY: episode_texts
ALTER TABLE episode_texts ENABLE ROW LEVEL SECURITY;

-- POLICY: episode_texts episode_texts_tenant_isolation
CREATE POLICY episode_texts_tenant_isolation ON episode_texts USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));

-- COLUMN: episodes text_block_count
-- How many blocks the episode's text has, and NULL for an episode whose body is
-- page images. It is on the episode, written with the text, so that a read that
-- asks what the body is or how long it is reads no text, and so that
-- episode_has_pages below needs no table an app role does not hold yet: the
-- previous release calls it as soon as this migration has run, which is before
-- the baseline seed grants episode_texts to anyone.
ALTER TABLE ONLY episodes
    ADD COLUMN text_block_count integer;

-- CHECK CONSTRAINT: episodes episodes_text_block_count_check
-- NOT VALID so this file does not scan episodes; the next migration validates
-- it.
ALTER TABLE ONLY episodes
    ADD CONSTRAINT episodes_text_block_count_check CHECK ((text_block_count > 0)) NOT VALID;

-- COLUMN: episode_reading_positions text_body
-- Whether page_index is a block of a text body rather than a page. An episode
-- may be given the other kind of body after a reader stopped in it, and the
-- position still says how far they got in the one they read. The previous
-- release saves no position in a text, so the default is right for its rows.
ALTER TABLE ONLY episode_reading_positions
    ADD COLUMN text_body boolean DEFAULT false NOT NULL;

-- FUNCTION: episode_has_pages
-- Whether an episode of tenant_id has a body a reader could open: a page, or a
-- text. An episode with none is never published: the console saves a time that
-- has passed as a schedule instead, and the scheduled publication job lists and
-- promotes an episode only when this answers true, so its followers are told
-- about it once its body is there rather than before.
--
-- The name is from when pages were the only body, and stays because the previous
-- release calls it by that name.
CREATE OR REPLACE FUNCTION episode_has_pages(tenant_id uuid, episode_id uuid) RETURNS boolean
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM episodes e
        WHERE e.tenant_id = episode_has_pages.tenant_id
            AND e.id = episode_has_pages.episode_id
            AND e.text_block_count IS NOT NULL
    ) OR EXISTS (
        SELECT 1
        FROM episode_pages(episode_has_pages.episode_id) page
        WHERE page.tenant_id = episode_has_pages.tenant_id
    )
$$;
