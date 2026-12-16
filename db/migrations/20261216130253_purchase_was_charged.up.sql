-- FUNCTION: purchase_was_charged
-- Whether a purchase was charged through a provider or a store. A purchase
-- paid with coins took no money of its own, since what the coins were worth
-- was charged when their pack was bought, and a grant, by a staff member or by
-- a promotion code, took none at all. A test purchase was charged through a
-- store's sandbox, so it is charged by this rule and the callers that count
-- money leave it out on their own.
CREATE FUNCTION purchase_was_charged(store text, provider text) RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    SECURITY INVOKER
AS $$
    SELECT store IS NOT NULL
        OR (provider IS NOT NULL AND provider <> 'coins')
$$;
