\set ON_ERROR_STOP on

-- Development seed: includes production seed + local dev sample dataset.

-- The development seed gives the login roles and the sample accounts passwords
-- this repository publishes, and it overwrites them on every run. It is for a
-- database that is empty or that it seeded before, which it tells by the seed
-- tenant, and it stops before writing anything to a database that holds tenants
-- or platform operators of its own. A table that does not exist yet holds
-- nothing.
DO $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM tenants WHERE public_id = 'SeedTNNTAAA1') THEN
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM tenants) OR EXISTS (SELECT 1 FROM platform_users) THEN
        RAISE EXCEPTION 'refusing to apply the development seed to a database it did not seed'
            USING DETAIL = 'The database holds tenants or platform operators, and the seed tenant SeedTNNTAAA1 is not among them.',
                HINT = 'Create the roles of a production database with publiractl db roles. Rebuild a development database with task db:reset.';
    END IF;
EXCEPTION
    WHEN undefined_table THEN
        RETURN;
END
$guard$;

\ir prod.sql
\ir dev/000_role_passwords.sql

BEGIN;
\ir dev/001_tenant_users.sql
\set seed_tenant SeedTNNTAAA1
\ir creator_roles.sql
\ir dev/010_catalog.sql
\ir episode_creators.sql
\ir dev/020_audit_logs.sql
\ir dev/030_smtp_config.sql
\ir dev/040_pages.sql
\ir dev/050_access_tickets.sql
\ir dev/060_images.sql
\ir dev/070_follows.sql
\ir dev/080_purchases.sql
\ir dev/090_reading_signals.sql
\ir dev/100_campaign_banners.sql
\ir dev/110_tenant_theme_dark.sql
COMMIT;