-- FUNCTION: platform_user_role
-- The strongest role a platform operator holds, and '' for an account with
-- none. The ranking is the one ResolvePlatformRole in
-- server/internal/auth/roles.go resolves a signed-in operator's role by, and
-- the two change together.
CREATE FUNCTION platform_user_role(platform_user_id uuid) RETURNS text
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
    SECURITY INVOKER
    AS $$
    SELECT COALESCE(
        (
            SELECT pur.role
            FROM platform_user_roles pur
            WHERE pur.platform_user_id = platform_user_role.platform_user_id
            ORDER BY CASE
                    WHEN pur.role = 'platform_super_admin' THEN 3
                    WHEN pur.role = 'platform_operator' THEN 2
                    WHEN pur.role = 'platform_auditor' THEN 1
                    ELSE 0
                END DESC,
                pur.role ASC
            LIMIT 1
        ),
        ''::text
    )
$$;
