-- Whether every tenant is still to be written again into the indices the
-- search answers from. A build sets it in the write that moves the search onto
-- the indices it built, because an event drained while they were being built
-- reached the previous engine alone, and clears it once every tenant has been
-- written again. A pass of the build job that finds it set does that writing
-- again, so a failure after the move is retried rather than left to the log.
ALTER TABLE platform_search_config
    ADD COLUMN serving_resync_due boolean NOT NULL DEFAULT FALSE;
