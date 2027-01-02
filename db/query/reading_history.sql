-- What a reader takes out of their own reading history. An entry is two rows,
-- the finished read and the saved position, and one statement deletes both so
-- that neither is left naming the episode.
--
-- Neither query checks publication or body access: an entry for an episode
-- the site has taken down, or whose rental has expired, is still the reader's
-- to remove.
--
-- A reader with a subscription leaves the time they finished an episode in
-- removed_episode_reads, which the share of their payments is counted from. A
-- row already there is an earlier finish, and stays.

-- name: DeleteMyReadingHistoryEntry :exec
WITH removed_position AS (
    DELETE FROM episode_reading_positions rp
    WHERE rp.tenant_id = sqlc.arg('tenant_id')
        AND rp.user_id = sqlc.arg('user_id')
        AND rp.episode_id = sqlc.arg('episode_id')
),
removed_read AS (
    DELETE FROM episode_reads r
    WHERE r.tenant_id = sqlc.arg('tenant_id')
        AND r.user_id = sqlc.arg('user_id')
        AND r.episode_id = sqlc.arg('episode_id')
    RETURNING r.tenant_id, r.user_id, r.episode_id, r.read_at
)
INSERT INTO removed_episode_reads (tenant_id, user_id, episode_id, read_at)
SELECT rr.tenant_id, rr.user_id, rr.episode_id, rr.read_at
FROM removed_read rr
WHERE EXISTS (
    SELECT 1
    FROM subscriptions s
    WHERE s.tenant_id = rr.tenant_id
        AND s.user_id = rr.user_id
)
ON CONFLICT (tenant_id, user_id, episode_id) DO NOTHING;

-- name: ClearMyReadingHistory :exec
WITH removed_positions AS (
    DELETE FROM episode_reading_positions rp
    WHERE rp.tenant_id = sqlc.arg('tenant_id')
        AND rp.user_id = sqlc.arg('user_id')
),
removed_reads AS (
    DELETE FROM episode_reads r
    WHERE r.tenant_id = sqlc.arg('tenant_id')
        AND r.user_id = sqlc.arg('user_id')
    RETURNING r.tenant_id, r.user_id, r.episode_id, r.read_at
)
INSERT INTO removed_episode_reads (tenant_id, user_id, episode_id, read_at)
SELECT rr.tenant_id, rr.user_id, rr.episode_id, rr.read_at
FROM removed_reads rr
WHERE EXISTS (
    SELECT 1
    FROM subscriptions s
    WHERE s.tenant_id = rr.tenant_id
        AND s.user_id = rr.user_id
)
ON CONFLICT (tenant_id, user_id, episode_id) DO NOTHING;
