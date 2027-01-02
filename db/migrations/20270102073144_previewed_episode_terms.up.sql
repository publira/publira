-- What a preview grant shows of an episode before it is public. The catalog
-- answers a preview with queries of its own (db/query/series_preview.sql),
-- which read these views where the published ones read published_free_episodes
-- and open_episode_campaign_prices.

-- FUNCTION: previewed_episode_opens_at
-- When an episode will open to readers: now, or the later of its own and its
-- series' publication times while either is still to come. A draft has no time
-- of its own. The free window and the campaign a preview shows are the ones
-- covering this instant, because those are the terms readers will meet.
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

-- VIEW: previewed_free_episodes
-- published_free_episodes at the instant each episode opens, whether or not it
-- is published: priced at 0, or inside a free window then.
CREATE VIEW previewed_free_episodes WITH (security_invoker = true) AS
SELECT e.id AS episode_id,
    e.series_id,
    e.tenant_id,
    fw.ends_at AS free_until
FROM episodes e
    JOIN episode_listings el ON el.episode_id = e.id
    LEFT JOIN episode_free_windows fw ON fw.episode_id = e.id
    AND el.price > 0
    AND fw.starts_at <= previewed_episode_opens_at(e.id)
    AND fw.ends_at > previewed_episode_opens_at(e.id)
WHERE el.price = 0
    OR fw.ends_at IS NOT NULL;

-- VIEW: previewed_episode_campaign_prices
-- open_episode_campaign_prices at the instant each episode opens.
CREATE VIEW previewed_episode_campaign_prices WITH (security_invoker = true) AS
SELECT cp.episode_id,
    cp.tenant_id,
    cp.price AS campaign_price,
    cp.ends_at AS campaign_ends_at
FROM episode_campaign_prices cp
    JOIN episode_listings el ON el.episode_id = cp.episode_id
WHERE cp.starts_at <= previewed_episode_opens_at(cp.episode_id)
    AND cp.ends_at > previewed_episode_opens_at(cp.episode_id)
    AND cp.price < el.price;
