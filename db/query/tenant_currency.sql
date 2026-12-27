-- name: GetTenantCurrency :one
-- The currency the tenant sells in. Returns no rows while it has saved none,
-- which leaves it on the platform's default.
SELECT currency
FROM tenant_payment_config
WHERE tenant_id = $1;

-- name: SaveTenantCurrency :exec
-- Stores the currency the tenant sells in, and creates the tenant's settings
-- row with it when there is none yet.
INSERT INTO tenant_payment_config (
        tenant_id,
        currency,
        updated_at
    )
VALUES (
        sqlc.arg('tenant_id'),
        sqlc.arg('currency'),
        NOW()
    ) ON CONFLICT (tenant_id) DO
UPDATE
SET currency = EXCLUDED.currency,
    updated_at = NOW();

-- name: LockTenantCurrency :exec
-- Serializes, for the rest of the caller's transaction, a change of the
-- currency a tenant sells in against every write of a price checked against
-- it, which takes LockTenantCurrencyShared. The check and the write then see
-- the same currency, so a change cannot commit between them and leave a price
-- typed in one currency stored as an amount of another.
SELECT pg_advisory_xact_lock(hashtextextended('tenant-currency:' || sqlc.arg('tenant_id')::uuid::text, 0));

-- name: LockTenantCurrencyShared :exec
-- Holds off, for the rest of the caller's transaction, a change of the
-- tenant's currency (LockTenantCurrency), while letting other price writes of
-- the same tenant go on.
SELECT pg_advisory_xact_lock_shared(hashtextextended('tenant-currency:' || sqlc.arg('tenant_id')::uuid::text, 0));

-- name: TenantHasPurchases :one
-- Whether the tenant has any purchase, from a provider's checkout or a store,
-- test ones included, which keeps the tenant currency from changing.
SELECT EXISTS (
        SELECT 1
        FROM purchases
        WHERE tenant_id = $1
    );
