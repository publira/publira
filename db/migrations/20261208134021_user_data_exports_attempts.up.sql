-- COLUMN: user_data_exports attempts
-- How many times a worker has taken the request up, counted when it claims
-- it. A build that fails for a reason a retry might fix leaves its claim to
-- grow stale and is tried again, and the request is given up on, failed_at and
-- all, once it has been tried as often as the worker allows: a request that
-- fails every time would otherwise stay pending for ever, and keep its reader
-- from asking again, since a reader has one open request at a time. A claim
-- that finds the count already past that limit is one whose earlier workers
-- all died mid-build, and gives up without building.
--
-- failed_at is therefore no longer set only when there is no object store to
-- write to. The release before this one neither reads nor writes the column,
-- and its inserts leave it at the default.
ALTER TABLE user_data_exports
    ADD COLUMN attempts integer DEFAULT 0 NOT NULL;

-- CONSTRAINT: user_data_exports user_data_exports_attempts_check
ALTER TABLE ONLY user_data_exports
    ADD CONSTRAINT user_data_exports_attempts_check CHECK ((attempts >= 0));
