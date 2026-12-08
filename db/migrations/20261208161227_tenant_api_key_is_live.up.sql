-- FUNCTION: tenant_api_key_is_live
-- Whether a key that has not been revoked is stored under prefix with key_hash,
-- in any tenant. The tenant console asks it from a request's headers, before
-- the request names its tenant, so that it reads the request of a caller that
-- holds a key and nobody else's.
--
-- SECURITY DEFINER because the console's role reads tenant_api_keys only under
-- the tenant its connection set, and none is set yet. It answers a boolean and
-- never a row, and only to a caller that already holds the key whose digest it
-- is given, so it tells that caller nothing the key did not.
CREATE FUNCTION tenant_api_key_is_live(prefix text, key_hash bytea) RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.tenant_api_keys k
        WHERE k.prefix = tenant_api_key_is_live.prefix
            AND k.key_hash = tenant_api_key_is_live.key_hash
            AND k.revoked_at IS NULL
    )
$$;
