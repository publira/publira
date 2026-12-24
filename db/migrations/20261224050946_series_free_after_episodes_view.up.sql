-- VIEW: series_free_after_episodes
-- The episodes each free-after-publication rule that is on covers now:
-- published and priced, past days_after_publication since they were published,
-- and not among the excluded_latest_count latest published episodes, counted
-- from the end of the series' order (from_end) as Free if you wait counts
-- them. rule_window_id and rule_window_starts_at are the window the rule
-- already wrote on the episode, if it has. The worker's pass decides from this
-- which series to lock, and it and the save of a rule decide which windows to
-- write and keep, so the three read the one rule here.
--
-- starts_at is where the rule's window on the episode starts: the day the
-- rule reaches, or, when a window scheduled by hand is open then or starts
-- later, the end of the last such window, since two windows of one episode
-- cannot overlap. An episode a window scheduled by hand keeps free to the far
-- end is left out: the rule has nothing left to open.
--
-- The count is partitioned by the tenant and the series, so a read that names
-- them counts that series' episodes alone.
CREATE VIEW series_free_after_episodes WITH (security_invoker = true) AS
SELECT p.tenant_id,
    p.series_id,
    p.episode_id,
    p.from_end,
    rw.id AS rule_window_id,
    rw.starts_at AS rule_window_starts_at,
    GREATEST(p.due_at, mw.ends_at)::timestamp with time zone AS starts_at
FROM (
        SELECT s.tenant_id,
            s.series_id,
            s.excluded_latest_count,
            e.id AS episode_id,
            el.price,
            el.published_at + s.days_after_publication * INTERVAL '1 day' AS due_at,
            ROW_NUMBER() OVER (
                PARTITION BY s.tenant_id,
                s.series_id
                ORDER BY e.order_index DESC,
                    e.id DESC
            ) AS from_end
        FROM series_free_after_settings s
            JOIN episodes e ON e.tenant_id = s.tenant_id
            AND e.series_id = s.series_id
            JOIN episode_listings el ON el.episode_id = e.id
        WHERE s.enabled
            AND el.status = 'published'
            AND el.published_at IS NOT NULL
            AND el.published_at <= NOW()
    ) p
    CROSS JOIN LATERAL (
        SELECT MAX(fw.ends_at) AS ends_at
        FROM episode_free_windows fw
        WHERE fw.episode_id = p.episode_id
            AND fw.rule_series_id IS NULL
            AND fw.ends_at > p.due_at
    ) mw
    LEFT JOIN episode_free_windows rw ON rw.episode_id = p.episode_id
    AND rw.rule_series_id IS NOT NULL
WHERE p.from_end > p.excluded_latest_count
    AND p.price > 0
    AND p.due_at <= NOW()
    AND (
        mw.ends_at IS NULL
        OR mw.ends_at < '9999-12-31 00:00:00+00'::timestamp with time zone
    );
