-- Validates the CHECK constraint 20261227105107_episode_text_body added NOT
-- VALID. It is a file of its own because golang-migrate runs one file as one
-- transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE,
-- which lets reads and writes go on while it scans the table.
ALTER TABLE ONLY episodes
    VALIDATE CONSTRAINT episodes_text_block_count_check;
