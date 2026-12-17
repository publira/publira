ALTER TABLE ONLY platform_policy_config
    DROP CONSTRAINT platform_policy_config_comment_withdrawal_limit_check,
    DROP CONSTRAINT platform_policy_config_reading_progress_limit_check,
    DROP CONSTRAINT platform_policy_config_mark_as_read_limit_check,
    DROP CONSTRAINT platform_policy_config_profile_update_limit_check,
    DROP CONSTRAINT platform_policy_config_follow_limit_check;

ALTER TABLE platform_policy_config
    DROP COLUMN comment_withdrawal_limit_per_day,
    DROP COLUMN comment_withdrawal_limit_per_minute,
    DROP COLUMN reading_progress_limit_per_day,
    DROP COLUMN reading_progress_limit_per_minute,
    DROP COLUMN mark_as_read_limit_per_day,
    DROP COLUMN mark_as_read_limit_per_minute,
    DROP COLUMN profile_update_limit_per_day,
    DROP COLUMN profile_update_limit_per_minute,
    DROP COLUMN follow_limit_per_day,
    DROP COLUMN follow_limit_per_minute;
