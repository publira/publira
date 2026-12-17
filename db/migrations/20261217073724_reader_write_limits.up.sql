-- COLUMN: platform_policy_config follow_limit_per_minute
-- COLUMN: platform_policy_config follow_limit_per_day
-- COLUMN: platform_policy_config profile_update_limit_per_minute
-- COLUMN: platform_policy_config profile_update_limit_per_day
-- COLUMN: platform_policy_config mark_as_read_limit_per_minute
-- COLUMN: platform_policy_config mark_as_read_limit_per_day
-- COLUMN: platform_policy_config reading_progress_limit_per_minute
-- COLUMN: platform_policy_config reading_progress_limit_per_day
-- COLUMN: platform_policy_config comment_withdrawal_limit_per_minute
-- COLUMN: platform_policy_config comment_withdrawal_limit_per_day
-- How often one reader may follow or unfollow, rename their account, mark
-- announcements and notifications as read, record their reading progress, and
-- withdraw a comment of theirs. These keep their defaults: the previous
-- release's insert does not name them.
ALTER TABLE platform_policy_config
    ADD COLUMN follow_limit_per_minute integer DEFAULT 30 NOT NULL,
    ADD COLUMN follow_limit_per_day integer DEFAULT 300 NOT NULL,
    ADD COLUMN profile_update_limit_per_minute integer DEFAULT 10 NOT NULL,
    ADD COLUMN profile_update_limit_per_day integer DEFAULT 50 NOT NULL,
    ADD COLUMN mark_as_read_limit_per_minute integer DEFAULT 60 NOT NULL,
    ADD COLUMN mark_as_read_limit_per_day integer DEFAULT 1000 NOT NULL,
    ADD COLUMN reading_progress_limit_per_minute integer DEFAULT 60 NOT NULL,
    ADD COLUMN reading_progress_limit_per_day integer DEFAULT 3000 NOT NULL,
    ADD COLUMN comment_withdrawal_limit_per_minute integer DEFAULT 10 NOT NULL,
    ADD COLUMN comment_withdrawal_limit_per_day integer DEFAULT 100 NOT NULL;

-- CONSTRAINT: platform_policy_config platform_policy_config_follow_limit_check
ALTER TABLE ONLY platform_policy_config
    ADD CONSTRAINT platform_policy_config_follow_limit_check CHECK (((follow_limit_per_minute >= 1) AND (follow_limit_per_day >= follow_limit_per_minute)));

-- CONSTRAINT: platform_policy_config platform_policy_config_profile_update_limit_check
ALTER TABLE ONLY platform_policy_config
    ADD CONSTRAINT platform_policy_config_profile_update_limit_check CHECK (((profile_update_limit_per_minute >= 1) AND (profile_update_limit_per_day >= profile_update_limit_per_minute)));

-- CONSTRAINT: platform_policy_config platform_policy_config_mark_as_read_limit_check
ALTER TABLE ONLY platform_policy_config
    ADD CONSTRAINT platform_policy_config_mark_as_read_limit_check CHECK (((mark_as_read_limit_per_minute >= 1) AND (mark_as_read_limit_per_day >= mark_as_read_limit_per_minute)));

-- CONSTRAINT: platform_policy_config platform_policy_config_reading_progress_limit_check
ALTER TABLE ONLY platform_policy_config
    ADD CONSTRAINT platform_policy_config_reading_progress_limit_check CHECK (((reading_progress_limit_per_minute >= 1) AND (reading_progress_limit_per_day >= reading_progress_limit_per_minute)));

-- CONSTRAINT: platform_policy_config platform_policy_config_comment_withdrawal_limit_check
ALTER TABLE ONLY platform_policy_config
    ADD CONSTRAINT platform_policy_config_comment_withdrawal_limit_check CHECK (((comment_withdrawal_limit_per_minute >= 1) AND (comment_withdrawal_limit_per_day >= comment_withdrawal_limit_per_minute)));
