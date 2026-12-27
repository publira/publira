-- The text body of an episode, which an episode has instead of page images.
-- episodes.text_block_count says whether it has one and how long it is, and the
-- two writes here keep it in step with the row they write.

-- name: GetEpisodeTextByEpisodeID :one
-- The whole body. Whether the caller may show all of it, only its opening, or
-- none is the caller's to have decided.
SELECT blocks
FROM episode_texts
WHERE tenant_id = sqlc.arg('tenant_id')
    AND episode_id = sqlc.arg('episode_id');

-- name: SaveEpisodeText :execrows
-- Writes the body in place of the one the episode has, if any, and answers the
-- episodes it wrote to: none when the tenant has no such episode.
WITH saved AS (
    INSERT INTO episode_texts (tenant_id, episode_id, blocks)
    SELECT e.tenant_id, e.id, sqlc.arg('blocks')::jsonb
    FROM episodes e
    WHERE e.tenant_id = sqlc.arg('tenant_id')
        AND e.id = sqlc.arg('episode_id')
    ON CONFLICT (episode_id) DO UPDATE
    SET blocks = EXCLUDED.blocks,
        updated_at = NOW()
    RETURNING episode_id, jsonb_array_length(blocks) AS block_count
)
UPDATE episodes e
SET text_block_count = saved.block_count
FROM saved
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.id = saved.episode_id;

-- name: DeleteEpisodeText :exec
WITH deleted AS (
    DELETE FROM episode_texts et
    WHERE et.tenant_id = sqlc.arg('tenant_id')
        AND et.episode_id = sqlc.arg('episode_id')
)
UPDATE episodes e
SET text_block_count = NULL
WHERE e.tenant_id = sqlc.arg('tenant_id')
    AND e.id = sqlc.arg('episode_id');
