-- The catalog as a preview grant answers it: what readers can open now, and
-- every episode of the one series the grant names, published or not. Each
-- function takes that series and is the published view it reads when the
-- argument is NULL, which is what a request without a grant passes, so the rule
-- of who may see what stays in the views.
--
-- They are functions because the series comes from the request. Each is a single
-- SELECT that Postgres inlines into the query around it. None of them adds to
-- its view with a UNION ALL, which would be read whole before it answered for
-- one episode, and the two over surfaces test the view row by row rather than
-- join it, because a caller joins them to many tables already.
--
-- Each returns rows of the view it reads, so a migration that adds a column to
-- one of these views replaces its function in the same file.

-- FUNCTION: previewed_episode_opens_at
-- When a previewed episode will open to readers: now, or the later of its own
-- and its series' publication times while either is still to come. A draft has
-- no time of its own. The free window and the campaign a preview shows are the
-- ones covering this instant, because those are the terms readers will meet.
CREATE FUNCTION previewed_episode_opens_at(episode_id uuid) RETURNS timestamp with time zone
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT GREATEST(
            NOW(),
            s.published_at,
            CASE
                WHEN el.status = 'published' THEN el.published_at
                ELSE el.scheduled_at
            END
        )
    FROM episodes e
        JOIN series s ON s.id = e.series_id
        JOIN episode_listings el ON el.episode_id = e.id
    WHERE e.id = previewed_episode_opens_at.episode_id
$$;

-- FUNCTION: readable_series_surfaces
-- published_series_surfaces, and the surfaces the previewed series will be
-- shown on.
CREATE FUNCTION readable_series_surfaces(previewed_series_id uuid)
    RETURNS SETOF published_series_surfaces
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT ss.series_id,
        ss.tenant_id,
        ss.surface
    FROM series_surfaces ss
    WHERE ss.series_id = readable_series_surfaces.previewed_series_id
        OR EXISTS (
            SELECT 1
            FROM published_series_surfaces pss
            WHERE pss.series_id = ss.series_id
                AND pss.surface = ss.surface
        )
$$;

-- FUNCTION: readable_episode_surfaces
-- published_episode_surfaces, and the surfaces each episode of the previewed
-- series will be shown on.
CREATE FUNCTION readable_episode_surfaces(previewed_series_id uuid)
    RETURNS SETOF published_episode_surfaces
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT es.episode_id,
        es.series_id,
        es.tenant_id,
        es.surface
    FROM episode_surfaces es
    WHERE es.series_id = readable_episode_surfaces.previewed_series_id
        OR EXISTS (
            SELECT 1
            FROM published_episode_surfaces pes
            WHERE pes.episode_id = es.episode_id
                AND pes.surface = es.surface
        )
$$;

-- FUNCTION: readable_free_episodes
-- published_free_episodes, with the episodes of the previewed series free to
-- everyone at the instant they open.
CREATE FUNCTION readable_free_episodes(previewed_series_id uuid)
    RETURNS SETOF published_free_episodes
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT e.id,
        e.series_id,
        e.tenant_id,
        CASE
            WHEN e.series_id = readable_free_episodes.previewed_series_id THEN fw.ends_at
            ELSE fe.free_until
        END
    FROM episodes e
        JOIN episode_listings el ON el.episode_id = e.id
        LEFT JOIN published_free_episodes fe ON fe.episode_id = e.id
        LEFT JOIN episode_free_windows fw ON fw.episode_id = e.id
        AND e.series_id = readable_free_episodes.previewed_series_id
        AND el.price > 0
        AND fw.starts_at <= previewed_episode_opens_at(e.id)
        AND fw.ends_at > previewed_episode_opens_at(e.id)
    WHERE CASE
            WHEN e.series_id = readable_free_episodes.previewed_series_id THEN el.price = 0
            OR fw.ends_at IS NOT NULL
            ELSE fe.episode_id IS NOT NULL
        END
$$;

-- FUNCTION: readable_episode_campaign_prices
-- open_episode_campaign_prices, with the campaign on each episode of the
-- previewed series at the instant it opens. It starts from the campaigns, which
-- are far fewer than the episodes a LEFT JOIN on this function would otherwise
-- read through. The campaigns of one episode never overlap, so the end names
-- the one that is open.
CREATE FUNCTION readable_episode_campaign_prices(previewed_series_id uuid)
    RETURNS SETOF open_episode_campaign_prices
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT cp.episode_id,
        cp.tenant_id,
        cp.price,
        cp.ends_at
    FROM episode_campaign_prices cp
        JOIN episodes e ON e.id = cp.episode_id
        JOIN episode_listings el ON el.episode_id = cp.episode_id
        LEFT JOIN open_episode_campaign_prices ocp ON ocp.episode_id = cp.episode_id
        AND ocp.campaign_ends_at = cp.ends_at
    WHERE CASE
            WHEN e.series_id = readable_episode_campaign_prices.previewed_series_id THEN cp.price < el.price
            AND cp.starts_at <= previewed_episode_opens_at(cp.episode_id)
            AND cp.ends_at > previewed_episode_opens_at(cp.episode_id)
            ELSE ocp.episode_id IS NOT NULL
        END
$$;
