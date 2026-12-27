-- A validated constraint cannot be marked NOT VALID again, so it is recreated
-- as 20261227105107_episode_text_body left it.
ALTER TABLE ONLY episodes
    DROP CONSTRAINT episodes_text_block_count_check,
    ADD CONSTRAINT episodes_text_block_count_check CHECK ((text_block_count > 0)) NOT VALID;
