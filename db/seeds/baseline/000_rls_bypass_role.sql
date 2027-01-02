-- Create application DB users and roles.
-- This is intentionally seed (not migration) because role/user management is environment responsibility.
-- psql applies this directory through prod.sql and `publiractl db roles` applies it directly, so no file
-- here may use a psql meta-command. Roles are created without a password: `publiractl db roles` sets
-- them, and dev/000_role_passwords.sql sets the development ones.

-- Nothing here needs a superuser: the connection has to own the database and
-- the schema and have CREATEROLE, which is what a managed PostgreSQL such as
-- Cloud SQL gives its customer. No role here carries BYPASSRLS, which only a
-- role holding it may give: the roles that work across tenants are members of
-- publira_rls_bypass, and this file puts a policy letting that role's members
-- through on every table under row-level security.

-- publira_ensure_role leaves a role with exactly the attributes given and the
-- rest denied. ALTER ROLE changes only the attributes it names, so a role that
-- already exists is compared attribute by attribute: one that kept SUPERUSER,
-- CREATEDB, CREATEROLE, REPLICATION, or BYPASSRLS from an earlier definition
-- loses it. Only the attributes that differ are named, because PostgreSQL
-- refuses NOSUPERUSER, NOREPLICATION, and NOBYPASSRLS from a role that lacks
-- the attribute itself, even when nothing would change.
CREATE FUNCTION pg_temp.publira_ensure_role(role_name name, can_login boolean)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    existing pg_roles;
    changes text[] := ARRAY[]::text[];
BEGIN
    SELECT * INTO existing FROM pg_roles WHERE rolname = role_name;
    IF NOT FOUND THEN
        EXECUTE format(
            'CREATE ROLE %I %s NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT',
            role_name,
            CASE WHEN can_login THEN 'LOGIN' ELSE 'NOLOGIN' END
        );
        RETURN;
    END IF;
    IF existing.rolcanlogin <> can_login THEN
        changes := changes || CASE WHEN can_login THEN 'LOGIN' ELSE 'NOLOGIN' END;
    END IF;
    IF existing.rolsuper THEN
        changes := changes || 'NOSUPERUSER'::text;
    END IF;
    IF existing.rolcreatedb THEN
        changes := changes || 'NOCREATEDB'::text;
    END IF;
    IF existing.rolcreaterole THEN
        changes := changes || 'NOCREATEROLE'::text;
    END IF;
    IF existing.rolreplication THEN
        changes := changes || 'NOREPLICATION'::text;
    END IF;
    IF existing.rolbypassrls THEN
        changes := changes || 'NOBYPASSRLS'::text;
    END IF;
    IF NOT existing.rolinherit THEN
        changes := changes || 'INHERIT'::text;
    END IF;
    IF cardinality(changes) > 0 THEN
        EXECUTE format('ALTER ROLE %I %s', role_name, array_to_string(changes, ' '));
    END IF;
END
$$;

DO $$
BEGIN
    -- The roles that work across tenants are its members. It cannot log in,
    -- and the policies further down name it rather than each member, so a
    -- role is given or denied every tenant's rows by its membership alone.
    PERFORM pg_temp.publira_ensure_role('publira_rls_bypass', false);

    -- Platform API user: works across tenants.
    PERFORM pg_temp.publira_ensure_role('publira_platform', true);

    -- Maintenance jobs (the worker's and publiractl's): a separate login that
    -- works across tenants, so they cannot accidentally run through a
    -- tenant-scoped API role.
    PERFORM pg_temp.publira_ensure_role('publira_content_stats', true);

    -- Outbox worker: a login that claims pending outbox rows across every
    -- tenant. It is separate from publira_content_stats because the worker
    -- also owns River's schema, which the daily batches must not be able to
    -- alter.
    PERFORM pg_temp.publira_ensure_role('publira_outbox', true);

    -- Ticker jobs: the login for the three jobs that act the moment a stored
    -- instant passes — publishing due episodes, applying free window
    -- boundaries, and rolling each tenant's calendar day. Each one spans every
    -- tenant, and none of them creates anything: the grants below name the
    -- tables they read and write rather than handing over the schema the way
    -- the blanket grants do.
    PERFORM pg_temp.publira_ensure_role('publira_ticker', true);

    -- Admin API user: subject to RLS (tenant-scoped).
    PERFORM pg_temp.publira_ensure_role('publira_admin', true);

    -- Public API user: subject to RLS (tenant-scoped).
    PERFORM pg_temp.publira_ensure_role('publira_public', true);
END
$$;

DROP FUNCTION pg_temp.publira_ensure_role(name, boolean);

-- Membership is what reaches every tenant, so the two tenant-scoped roles are
-- taken out of publira_rls_bypass if anything ever put them in. The four that
-- work across tenants are made members that inherit it: a policy applies to
-- the roles whose privileges include its role's, which a membership without
-- INHERIT is not. A GRANT that leaves INHERIT out takes it from the member's
-- own attribute, so it is named.
DO $$
DECLARE
    role_name name;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['publira_platform', 'publira_content_stats', 'publira_outbox', 'publira_ticker'] LOOP
        IF NOT pg_has_role(role_name, 'publira_rls_bypass', 'USAGE') THEN
            EXECUTE format('GRANT publira_rls_bypass TO %I WITH INHERIT TRUE', role_name);
        END IF;
    END LOOP;
    FOREACH role_name IN ARRAY ARRAY['publira_admin', 'publira_public'] LOOP
        IF pg_has_role(role_name, 'publira_rls_bypass', 'MEMBER') THEN
            EXECUTE format('REVOKE publira_rls_bypass FROM %I', role_name);
        END IF;
        -- REVOKE takes back only this login's own grant, so one another role
        -- granted, or a membership through a role in between, would survive it
        -- with no more than a warning.
        IF pg_has_role(role_name, 'publira_rls_bypass', 'MEMBER') THEN
            RAISE EXCEPTION '% is still a member of publira_rls_bypass', role_name
                USING HINT = 'Revoke the membership another role granted, or the role it goes through, by hand.';
        END IF;
    END LOOP;
END
$$;

-- publira_outbox owns River's tables once the worker has started, and the
-- blanket grants below and 010_river_object_owner.sql both act on them: the
-- grants as their owner, the transfer by handing them to it. A superuser may
-- do both outright. Any other connection needs the privileges of
-- publira_outbox for the first and the right to SET ROLE to it for the second,
-- and a membership gives it both when it names both: a login created NOINHERIT
-- would otherwise get one it cannot act as the owner through. The role that created publira_outbox may
-- grant that, and nothing else changes for it: it already owns everything
-- else in the schema.
DO $$
BEGIN
    IF NOT pg_has_role('publira_outbox', 'USAGE') THEN
        EXECUTE format('GRANT publira_outbox TO %I WITH INHERIT TRUE, SET TRUE', current_user);
    END IF;
END
$$;

-- Grant database access for all app users. `current_database()` keeps a
-- worktree profile's isolated `publira_<profile>` database self-contained.
DO $$
BEGIN
    EXECUTE format(
        'GRANT CONNECT ON DATABASE %I TO publira_platform, publira_content_stats, publira_outbox, publira_ticker, publira_admin, publira_public',
        current_database()
    );
END
$$;
GRANT USAGE ON SCHEMA public TO publira_platform, publira_content_stats, publira_outbox, publira_ticker, publira_admin, publira_public;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO publira_platform, publira_content_stats, publira_outbox, publira_admin;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO publira_platform, publira_content_stats, publira_outbox, publira_admin, publira_public;

-- The storefront reads the whole schema but writes only the tables named for it
-- further down, so a table the tenant console or the platform console keeps
-- (staff roles, API keys, webhooks, payment and mail credentials, settings) is
-- not one a storefront connection can write, and neither is a table a later
-- migration adds. Earlier releases handed this role every table, so the
-- revoke takes that back from a database they set up.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO publira_public;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM publira_public;

-- A table a later migration creates reaches no app role until this directory
-- runs again, which every upgrade does right after `db migrate`, and the grants
-- above and the corrections below then reach it together. Earlier releases
-- handed it to every role on creation, through default privileges and an event
-- trigger, so both are taken away here.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM publira_platform, publira_content_stats, publira_outbox, publira_admin, publira_public;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
REVOKE USAGE, SELECT ON SEQUENCES FROM publira_platform, publira_content_stats, publira_outbox, publira_admin, publira_public;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'publira_take_back_default_grants') THEN
        DROP EVENT TRIGGER publira_take_back_default_grants;
    END IF;
    IF to_regprocedure('public.publira_take_back_default_grants_on_create()') IS NOT NULL THEN
        DROP FUNCTION public.publira_take_back_default_grants_on_create();
    END IF;
END
$$;

-- The grants above hand every table to every app role, and two families of
-- table have to give them back. publira_take_back_default_grants decides both
-- for one relation.
--
-- The derived tables are read by the API roles but never written by them, or a
-- console connection could set the numbers its own tenant's readers see: their
-- policies are tenant isolation, which does not stop that. The storefront's
-- role is granted no write on any of them in the first place. The rating
-- tallies are moved only by the SECURITY DEFINER triggers on episode_ratings,
-- the series follower tally and its changes only by the one on series_follows,
-- and the creator follower tally only by the one on creator_follows;
-- the daily stats, the tenant rating totals, the page reach of episodes, the
-- readers' active days, the ranking snapshots, and the recommendation features
-- are rebuilt by the maintenance batches as publira_content_stats, which keeps
-- its grant.
--
-- The platform console's tables carry no policy, and correctly so: the console
-- spans tenants, publira_platform reaches every tenant, and a tenant isolation
-- policy would have nothing to isolate on. The blanket grants are therefore the
-- only thing standing in front of the operators' password hashes and the
-- platform SMTP credentials, so the tenant-scoped and worker roles give the
-- whole platform_ prefix back. The prefix, rather than a list of today's
-- tables, is what keeps the next platform_ table covered the day it lands.
CREATE OR REPLACE FUNCTION public.publira_take_back_default_grants(relation regclass)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    relation_name name;
BEGIN
    SELECT c.relname
    INTO relation_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.oid = relation
        AND n.nspname = 'public'
        AND c.relkind IN ('r', 'p', 'v', 'm', 'f');

    IF relation_name LIKE 'platform\_%' THEN
        EXECUTE format(
            'REVOKE ALL ON %s FROM publira_public, publira_admin, publira_content_stats, publira_outbox',
            relation
        );
    ELSIF relation_name IN (
        'episode_rating_counts',
        'series_rating_counts',
        'series_follower_counts',
        'series_follow_changes',
        'creator_follower_counts',
        'content_daily_stats',
        'tenant_rating_totals',
        'episode_page_reach_stats',
        'reader_daily_activity',
        'content_ranking_snapshots',
        'item_recommend_features',
        'user_recommend_features'
    ) THEN
        EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON %s FROM publira_admin', relation);
    END IF;
END
$$;
REVOKE ALL ON FUNCTION public.publira_take_back_default_grants(regclass) FROM PUBLIC;

DO $$
BEGIN
    PERFORM public.publira_take_back_default_grants(c.oid)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p', 'v', 'm', 'f');
END
$$;

-- publira_rls_bypass's members reach every tenant's rows through a policy of
-- that name on every table under row-level security. Permissive policies are
-- combined with OR, so for those members a table's tenant isolation policy
-- becomes `... OR true`, which the planner folds away; a role outside it is
-- not one the policy applies to, so its own queries are planned as before.
-- The grants still decide what each member may do to a table: this policy only
-- decides which rows, as BYPASSRLS would.
--
-- Like the grants, this reaches a table a later migration creates when this
-- directory runs again. Until then, the members see none of its rows. A policy
-- of that name that says anything else, such as one widened to PUBLIC, is
-- replaced; one that already says this is left alone, since replacing it would
-- lock the table against the processes serving from it.
--
-- It runs before the grants that name a table, which are the statements that
-- fail on a database a rollback took behind them.
DO $$
DECLARE
    relation regclass;
BEGIN
    FOR relation IN
        SELECT c.oid
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
            AND c.relkind IN ('r', 'p')
            AND c.relrowsecurity
            AND NOT EXISTS (
                SELECT 1
                FROM pg_policy p
                WHERE p.polrelid = c.oid
                    AND p.polname = 'publira_rls_bypass'
                    AND p.polpermissive
                    AND p.polcmd = '*'
                    AND p.polroles = ARRAY['publira_rls_bypass'::regrole::oid]
                    AND pg_get_expr(p.polqual, p.polrelid) = 'true'
                    AND pg_get_expr(p.polwithcheck, p.polrelid) = 'true'
            )
    LOOP
        IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = relation AND polname = 'publira_rls_bypass') THEN
            EXECUTE format('DROP POLICY publira_rls_bypass ON %s', relation);
        END IF;
        EXECUTE format(
            'CREATE POLICY publira_rls_bypass ON %s AS PERMISSIVE FOR ALL TO publira_rls_bypass USING (true) WITH CHECK (true)',
            relation
        );
    END LOOP;
END
$$;

-- The audit logs are append-only for every app role. Publira only ever inserts
-- an entry, so a role that could rewrite or delete one would hand a
-- compromised console session, a bug, or anyone holding an app role's password
-- the means to change the record a publisher's auditor reads. The one update an
-- entry still takes, when the account that acted is deleted, runs inside the
-- SECURITY DEFINER trigger function audit_logs_keep_deleted_actor.
REVOKE UPDATE, DELETE ON audit_logs, platform_audit_logs FROM publira_platform, publira_content_stats, publira_outbox, publira_admin, publira_public;

-- secret_seal_state records that every stored value is sealed for what it is
-- stored for. `publiractl db reseal` writes it as the schema's owner, and
-- leaves a value of any other kind as it is from then on. The processes of
-- v0.10 read it to refuse a value that is not sealed, so every app role that
-- opens a sealed value reads it, and none writes it: a connection that can
-- write sealed values could otherwise take the refusal back before writing
-- one.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON secret_seal_state FROM publira_platform, publira_content_stats, publira_outbox, publira_admin, publira_public;

-- A closed royalty statement is what a publisher pays from, and Publira only
-- ever adds one: no app role rewrites what a statement holds, and only the
-- worker's erasure of a tenant marked for deletion removes it, through the
-- SECURITY DEFINER function erase_tenant_royalty_statements. The trigger
-- royalty_statements_refuse_changes refuses the same changes, so the
-- privileges are the first refusal rather than the only one. A referential
-- action — a deleted creator nulling its reference, a deleted tenant taking its
-- statements along — runs with the rights of the table's owner and needs none
-- of them.
REVOKE UPDATE, DELETE ON
    royalty_statements,
    royalty_statement_lines,
    royalty_statement_purchases,
    royalty_statement_subscription_payments,
    royalty_statement_subscription_parts,
    royalty_statement_creator_subtotals
FROM publira_platform, publira_content_stats, publira_outbox, publira_admin, publira_public, publira_ticker;

-- That function runs as the owner of audit_logs, and a role may attach any
-- trigger function it can execute to a table of its own, so EXECUTE is taken
-- from PUBLIC. It is taken here rather than in the migration because a
-- restore leaves every privilege out and this directory puts them back. A
-- trigger's function is checked for EXECUTE when the trigger is created, not
-- when it fires, so the trigger on users keeps firing for every role that
-- deletes an account.
REVOKE EXECUTE ON FUNCTION public.audit_logs_keep_deleted_actor() FROM PUBLIC;

-- Every other SECURITY DEFINER function runs as the owner too, and is taken
-- from PUBLIC for the same reasons. The trigger functions reach no role
-- again: their triggers are all that call them.
REVOKE EXECUTE ON FUNCTION
    public.episode_rating_counts_follow_ratings(),
    public.series_rating_counts_follow_ratings(),
    public.episode_ratings_follow_episode_deletes(),
    public.series_follows_record_change(),
    public.creator_follows_record_change(),
    public.tenant_image_shown_by_brand_mark(uuid, uuid),
    public.count_announcement_audience(jsonb),
    public.count_announcement_deliveries(uuid),
    public.count_announcement_opens(uuid),
    public.erase_tenant_audit_logs(uuid, integer),
    public.erase_tenant_royalty_statements(uuid, text, integer),
    public.tenant_api_key_is_live(text, bytea)
FROM PUBLIC;

-- tenant_image_shown_by_brand_mark is called from the restrictive policy on
-- tenant_images, and a policy calls a function as the role whose statement it
-- filters, so the roles that delete tenant images keep it: the console's, and
-- the maintenance role the orphan image sweep runs as. A tenant's deletion
-- reaches its images through foreign keys, which no policy filters.
GRANT EXECUTE ON FUNCTION public.tenant_image_shown_by_brand_mark(uuid, uuid) TO publira_admin, publira_content_stats;

-- erase_tenant_audit_logs and erase_tenant_royalty_statements are the worker's
-- erasure of a tenant an operator asked to delete, which runs on the
-- maintenance pool.
GRANT EXECUTE ON FUNCTION
    public.erase_tenant_audit_logs(uuid, integer),
    public.erase_tenant_royalty_statements(uuid, text, integer)
TO publira_content_stats;

-- count_announcement_audience is the console's: an editor sees how many readers
-- an audience reaches before delivering to it.
GRANT EXECUTE ON FUNCTION public.count_announcement_audience(jsonb) TO publira_admin;

-- count_announcement_deliveries and count_announcement_opens are the console's
-- too: the announcement list shows how many readers each one was delivered to
-- and how many opened it.
GRANT EXECUTE ON FUNCTION
    public.count_announcement_deliveries(uuid),
    public.count_announcement_opens(uuid)
TO publira_admin;

-- tenant_api_key_is_live is the console's: it checks a request's API key from
-- the headers, before the request is read and names its tenant.
GRANT EXECUTE ON FUNCTION public.tenant_api_key_is_live(text, bytea) TO publira_admin;

-- The storefront and the tenant console charge their rate limits, and decide
-- whether a tenant admin owes a second factor, from the platform policy. It
-- holds no secret, so both roles read it; neither may write it.
GRANT SELECT ON platform_policy_config TO publira_public, publira_admin;

-- The storefront publishes the VAPID public key browsers subscribe with, and
-- only once a subject is saved. The grant names the columns that answer that,
-- so the sealed private key in the same row stays out of this role's reach.
GRANT SELECT (singleton, vapid_public_key, subject) ON platform_webpush_config TO publira_public;

-- A tenant that has saved no payment settings sells in the platform's default
-- currency, which the storefront prices its catalog in, the tenant console
-- shows prices in, and a royalty statement is closed in. The grant names that
-- column alone, so the rest of the platform settings stay out of these roles'
-- reach.
GRANT SELECT (singleton, default_currency) ON platform_config TO publira_public, publira_admin, publira_content_stats;

-- The tenant console names the address a tenant's mail is sent from, which is
-- the platform relay's for a tenant that overrides nothing, so a sender a mail
-- provider requires to be registered can be registered. The grant names that
-- column alone: the relay's host, account, and sealed password stay out of
-- this role's reach.
GRANT SELECT (singleton, from_address) ON platform_smtp_config TO publira_admin;

-- The storefront resolves each tenant's stricter community limits alongside
-- the platform policy. RLS confines the tenant-console role to its own row.
REVOKE DELETE ON tenant_community_limit_overrides FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_community_limit_overrides TO publira_admin;

-- What a tenant refuses at reader sign-up is the tenant console's to set. The
-- storefront reads it on every sign-up and email change and must not be able
-- to switch it off or empty the list: RLS confines it to its own tenant, which
-- is exactly the tenant whose rule it would be lifting.
REVOKE DELETE ON tenant_email_rejection_settings FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_email_rejection_settings TO publira_admin;
GRANT SELECT, INSERT, DELETE ON tenant_email_rejection_entries TO publira_admin;

-- The Google tag a tenant's storefront loads is the tenant console's to set.
-- The storefront renders it into every page and must not be able to point it
-- somewhere else: RLS confines it to its own tenant, which is exactly the
-- tenant whose readers the tag would be sent to.
REVOKE DELETE ON tenant_analytics_settings FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_analytics_settings TO publira_admin;

-- The crawlers and paths a tenant's robots.txt excludes are the tenant
-- console's to set. The storefront reads them to write the file and must not
-- be able to lift an exclusion its own tenant made.
REVOKE DELETE ON tenant_crawler_settings FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_crawler_settings TO publira_admin;

-- The search engine verification codes a tenant's storefront writes into every
-- page are the tenant console's to set. A code the storefront could write would
-- prove ownership of the tenant's site to whoever the code belongs to.
REVOKE DELETE ON tenant_site_verification FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_site_verification TO publira_admin;

-- Whether a tenant accepts new readers is the tenant console's to set. The
-- storefront reads it to render its sign-up form and to refuse a sign-up while
-- it is closed, and must not be able to reopen sign-up its own tenant closed.
REVOKE DELETE ON tenant_sign_up_settings FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_sign_up_settings TO publira_admin;

-- Whether a tenant's episode pages leave as shuffled tiles is the tenant
-- console's to set. The storefront's images and URLs follow it, and must not be
-- able to have the pages of its own tenant delivered whole again.
REVOKE DELETE ON tenant_episode_image_settings FROM publira_admin;
GRANT SELECT, INSERT, UPDATE ON tenant_episode_image_settings TO publira_admin;

-- A tenant is created, suspended, renamed, given its domains, marked for
-- deletion, and deleted from the platform console and by the maintenance
-- role, and deleting its row deletes everything the tenant holds. The
-- storefront and the tenant console only read it, except for the tenant
-- console's time zone and languages, so those are the columns it is granted.
REVOKE INSERT, UPDATE, DELETE ON tenants FROM publira_admin;
GRANT UPDATE (timezone, default_locale, supported_locales) ON tenants TO publira_admin;

-- The tenant console tells staff when a withdrawn comment is deleted, and the
-- purge batches delete by the same period, so both resolve a tenant's retention
-- from the platform defaults. They hold no secret, and neither role may write
-- them.
GRANT SELECT ON platform_retention_config TO publira_admin, publira_content_stats;

-- The object store is resolved from the platform's settings by publira server
-- as the login of the surface that reads from it — the storefront's images as
-- publira_public, the tenant console's images and uploads as publira_admin —
-- and by the orphan image sweep on the maintenance pool. The secret access key
-- is stored encrypted under keys the database never holds, and none of these
-- roles may write the row.
GRANT SELECT ON platform_storage_config TO publira_public, publira_admin, publira_content_stats;

-- The spent MFA challenge purge runs on the maintenance pool and drains the
-- platform console's spent challenges, unfinished passkey ceremonies,
-- signed-out sessions, and one-time links along with the tenant consoles'. A
-- spent challenge or a signed-out session names only a token identifier, an
-- operator's internal id, and two times, and a ceremony a challenge that is of
-- no use without the passkey it is answered with, so the role may read the
-- whole row. The FOR UPDATE SKIP LOCKED that keeps two
-- runs off each other's rows needs UPDATE on at least one column, so each
-- grant names one and no more.
GRANT SELECT, DELETE, UPDATE (used_at) ON platform_user_mfa_used_challenges TO publira_content_stats;
GRANT SELECT, DELETE, UPDATE (signed_out_at) ON platform_user_signed_out_sessions TO publira_content_stats;
GRANT SELECT, DELETE, UPDATE (created_at) ON platform_user_webauthn_ceremonies TO publira_content_stats;

-- A password reset or email change link also holds its token hashes, and a
-- change request both of an operator's addresses, so on those two tables the
-- role reads only the columns the delete does: the id it deletes by and the
-- expiry it picks rows by. The column it may update for the row lock is
-- created_at, which nothing decides by: a role that could move expires_at
-- could keep a link alive, and one that could set completed_at could spend it.
GRANT SELECT (id, expires_at), DELETE, UPDATE (created_at) ON
    platform_user_password_reset_tokens,
    platform_user_email_change_tokens
TO publira_content_stats;

-- The erasure of a tenant an operator asked to delete runs on the maintenance
-- pool, and records its end where the request was recorded: an entry in the
-- platform audit log, filed under the operator who asked, whom the entry of
-- the request names, and a notification to every operator. So that role may
-- append an entry and read who filed one, which no secret is among; file a
-- notification, which carries the tenant's name; and read which operators
-- there are, by the columns that say so and no others, so the operators'
-- password hashes and addresses stay out of its reach.
GRANT INSERT ON platform_audit_logs TO publira_content_stats;
GRANT SELECT (id, actor_platform_user_id, actor_role, action, target_type, target_id, created_at) ON platform_audit_logs TO publira_content_stats;
GRANT SELECT, INSERT ON platform_notifications TO publira_content_stats;
GRANT SELECT (id) ON platform_users TO publira_content_stats;
GRANT SELECT (platform_user_id) ON platform_user_roles TO publira_content_stats;

-- The catalog search engine is read by the worker, which writes every
-- catalog_index_sync event into the index the search answers from and into the
-- one being built, by the maintenance role, which builds that index and then
-- moves the search onto it, and by publira server as the storefront's login,
-- which the public API's search is answered as. The password is stored
-- encrypted under keys the database never holds. Only the build may move the
-- serving configuration, record a failure, or record that every tenant has been
-- written again into the indices it moved onto, and no role here may write
-- what an operator saved.
GRANT SELECT ON platform_search_config TO publira_public, publira_outbox, publira_content_stats;
GRANT UPDATE (
    serving_revision,
    serving_engine,
    serving_url,
    serving_index_alias,
    serving_username,
    serving_password_encrypted,
    serving_analysis,
    serving_locale_analyses,
    serving_locales,
    serving_default_analysis_version,
    serving_since,
    serving_resync_due,
    build_failed_revision,
    build_error,
    build_failed_at
) ON platform_search_config TO publira_content_stats;

-- tenant_fcm_config holds a sealed service account key. The tenant console
-- writes it under RLS and the worker reads it to send mobile push; no reader's
-- request and no maintenance job has any use for it.
REVOKE ALL ON tenant_fcm_config FROM publira_platform, publira_content_stats, publira_public;
REVOKE INSERT, UPDATE, DELETE ON tenant_fcm_config FROM publira_outbox;

-- daily_rebuild_progress records how far the worker's daily rebuilds have got,
-- and only the maintenance role that runs them reads or moves it. A request
-- that moved it would make the worker skip a day or rebuild one again.
REVOKE ALL ON daily_rebuild_progress FROM publira_platform, publira_admin, publira_public, publira_outbox;

-- content_event_purges records how far the content event purge has reached, and
-- only the maintenance role reads or moves it: the purge writes it, the
-- statistics rebuild reads it to leave alone a day whose events are gone, and
-- the episode read projection reads it to leave alone a read whose event the
-- purge took.
REVOKE ALL ON content_event_purges FROM publira_platform, publira_admin, publira_public, publira_outbox;

-- The worker composes the platform console's own mail — a password reset, an
-- email change confirmation, the notice that follows one — and every mail it
-- sends goes through the platform relay unless the tenant overrides it. It also
-- signs every Web Push delivery with the platform's VAPID key pair. So the
-- tables those paths read are granted back one by one, the way the ticker
-- role's are, and a platform_ table added later reaches this role only when
-- someone puts it in this list.
GRANT SELECT ON
    platform_config,
    platform_smtp_config,
    platform_webpush_config,
    platform_users,
    platform_user_email_change_tokens,
    platform_user_password_reset_tokens
TO publira_outbox;

-- The worker words a mail's reference the way the provider behind the platform's
-- relay gives it back in a report, so it reads which provider that is, and none
-- of the credentials beside it.
GRANT SELECT (singleton, provider, enabled) ON platform_mail_event_config TO publira_outbox;

-- The platform console's password reset form records the request and answers,
-- so the worker is what finds the operator and issues the link: it replaces the
-- operator's unfinished reset tokens with the one its mail carries.
GRANT INSERT, DELETE ON platform_user_password_reset_tokens TO publira_outbox;

-- River versions its own schema (river_job and the rest) and the worker
-- applies it with rivermigrate at startup, so that role needs to create tables,
-- types, indexes, and functions in the schema. No other app role does.
GRANT CREATE ON SCHEMA public TO publira_outbox;

-- What the storefront writes, named table by table. RLS confines a storefront
-- connection to its own tenant, and that is no protection for the tenant's own
-- settings, staff, keys, and credentials: they are that tenant's rows. So a
-- table reaches this role for writing only from this list, which
-- TestDBPublicRoleWritesOnlyTheTablesNamedForIt holds to what is granted, and a
-- write the storefront starts making without it fails in that write's
-- integration test rather than handing the role a table nobody looked at.
--
-- A reader's own account: signing up, in, and out, the second factors and
-- passkeys, the address and password changes, the devices push reaches, the
-- preferences and consents, the icon, and the export of their data.
GRANT INSERT, UPDATE, DELETE ON
    users,
    user_email_change_tokens,
    user_mfa_lockouts,
    user_mfa_recovery_codes,
    user_mfa_totp,
    user_push_devices,
    user_webauthn_credentials
TO publira_public;
GRANT INSERT, UPDATE ON user_notification_settings, user_viewer_preferences TO publira_public;
GRANT INSERT, DELETE ON user_identities, user_webauthn_ceremonies, sign_in_nonces, user_page_consents TO publira_public;
GRANT UPDATE ON user_email_verification_tokens TO publira_public;
GRANT UPDATE, DELETE ON user_password_reset_tokens TO publira_public;
GRANT INSERT ON
    user_mfa_used_challenges,
    user_signed_out_sessions,
    user_images,
    user_image_variants,
    user_data_exports
TO publira_public;

-- What a reader does in the catalog: follows, ratings, reading positions and
-- reads, what they have read in their inbox, comments and the reports on them,
-- messages to the publisher, the wait-free tickets they claim, and the events
-- the statistics are built from. An episode removed from the reading history
-- loses its position and its read, and the read is kept apart for the
-- statistics and the Authors' shares.
GRANT INSERT, DELETE ON series_follows, episode_follows, creator_follows TO publira_public;
GRANT INSERT, UPDATE, DELETE ON episode_reading_positions, episode_reads TO publira_public;
GRANT INSERT ON removed_episode_reads TO publira_public;
GRANT INSERT, UPDATE ON
    episode_ratings,
    announcement_reads,
    notification_reads,
    episode_comments,
    wait_free_ticket_states
TO publira_public;
GRANT INSERT ON
    episode_comment_reports,
    contact_messages,
    contact_message_entries,
    access_tickets,
    content_events
TO publira_public;
-- A reader's reply by mail puts the message back among the waiting ones, which
-- is all the storefront writes of a message once it is filed.
GRANT UPDATE (handled_at, handled_by) ON contact_messages TO publira_public;

-- What a purchase or a subscription records, from the checkout to the payment
-- provider's and the app stores' notices of its refunds and disputes, and the
-- coins a reader buys and spends.
GRANT INSERT, UPDATE ON
    purchases,
    payment_checkouts,
    expired_checkouts,
    expired_coin_pack_checkouts,
    expired_volume_checkouts,
    subscription_checkouts,
    subscriptions,
    subscription_payments,
    store_purchase_intents,
    store_subscription_intents,
    series_bundles,
    coin_grants
TO publira_public;
GRANT INSERT, UPDATE, DELETE ON unapplied_refunds, unapplied_disputes, unapplied_store_refunds TO publira_public;
-- A promotion code held for a sale while it is being paid for is let go of
-- once the purchase is recorded or the hold has expired.
GRANT INSERT, UPDATE, DELETE ON promotion_code_holds TO publira_public;
GRANT INSERT, UPDATE ON promotion_code_checkout_holds TO publira_public;
GRANT INSERT ON
    series_bundle_episodes,
    volume_purchase_episodes,
    promotion_code_redemptions,
    coin_transactions,
    coin_spend_allocations,
    coin_pack_purchases
TO publira_public;
-- A coin pack's first sale fixes its terms, and the storefront records when
-- that was and writes nothing else of the pack the tenant console set up.
GRANT UPDATE (first_sold_at) ON tenant_coin_packs TO publira_public;

-- What those writes owe: the outbox events that carry them to the worker and
-- the cache, the deliveries to the tenant's webhooks, and the audit entry of a
-- comment hidden by its readers' reports.
GRANT INSERT, UPDATE ON outbox_events TO publira_public;
GRANT INSERT ON webhook_deliveries, audit_logs TO publira_public;

-- A mail provider's report of a bounce or a complaint about a notification mail
-- is recorded on the delivery the worker wrote, once for each kind.
GRANT UPDATE (bounced_at, complained_at) ON notification_email_deliveries TO publira_public;

-- Rows the storefront locks without writing them: its tenant, which a reader's
-- icon change holds, and the tenant's coin settings, which a spend holds
-- against a save. A lock needs UPDATE on a column of the table, so each grant
-- names the column the table's tenant isolation policy pins to the tenant the
-- connection is set to: it takes the lock and can write nothing.
GRANT UPDATE (id) ON tenants TO publira_public;
GRANT UPDATE (tenant_id) ON tenant_coin_config TO publira_public;

-- publira_ticker is deliberately absent from every grant above. The blanket
-- ALL TABLES grants hand a role whatever the schema holds each time this
-- directory runs, which after an upgrade includes what a migration added, and
-- the ticker jobs read and write a known, small set of tables. So they are
-- named one by one here: a table added to the schema reaches this role only
-- when someone puts it in this list, and a job that starts reading a table it
-- was never granted fails in its integration test rather than in production.
--
-- Reads: the due listings, whether their tenant requires review before one is
-- published, and whether each has a text or a page with a stored rendition to
-- publish, series, windows, pinned and campaign banners, campaign prices, the
-- free-after-publication rules, the catalog rows the log lines name, the
-- recipients each notification fans out to and the preferences that decide
-- whether it is listed in their inbox, and the views that decide which episodes
-- a free-after-publication rule covers and whether a published episode is
-- announced at all. A security_invoker view reads its
-- tables with this role's own rights, so the views it is built on are granted
-- alongside it.
GRANT SELECT ON
    episode_listings,
    episode_images,
    episode_image_variants,
    announcements,
    episodes,
    episode_translations,
    series,
    series_translations,
    series_surfaces,
    episode_surfaces,
    published_episode_surfaces,
    tenants,
    platform_config,
    episode_free_windows,
    series_free_after_settings,
    series_free_after_episodes,
    campaign_banners,
    episode_campaign_prices,
    episode_follows,
    series_follows,
    creator_follows,
    episode_creators,
    user_notification_settings,
    tenant_user_roles,
    tenant_config
TO publira_ticker;

-- The operators a publication that failed on its last attempt is reported to
-- are read by the columns that say who they are and no others, as the
-- maintenance role reads them, so the operators' password hashes and addresses
-- stay out of this role's reach. Earlier releases granted it both tables
-- whole, and a table-level REVOKE also takes back every column grant, so the
-- revoke comes first.
REVOKE SELECT ON platform_users, platform_user_roles FROM publira_ticker;
GRANT SELECT (id) ON platform_users TO publira_ticker;
GRANT SELECT (platform_user_id) ON platform_user_roles TO publira_ticker;
-- The same holds for the staff it reports a publication to: which accounts of a
-- tenant are active, and nothing of the readers and staff they belong to.
GRANT SELECT (id, tenant_id, status) ON users TO publira_ticker;

-- Writes: the listing a publish promotes, a series publication dates, or the
-- fan-out records an announcement on, the window boundary a drop answers for,
-- and the rows the fan-out files. SELECT rides along on the last three
-- because each insert is an ON CONFLICT DO NOTHING with a RETURNING clause.
GRANT UPDATE ON episode_listings, episode_free_windows TO publira_ticker;
-- The pinned flag is the one column expire-pinned-announcements writes, and
-- delivered_at the one deliver-announcements writes. An announcement carries
-- the tenant's own words, so the grant names the columns rather than the table.
-- This role reaches every tenant, so a table-wide UPDATE here would let a ticker
-- job rewrite any announcement of any tenant.
GRANT UPDATE (pinned, delivered_at) ON announcements TO publira_ticker;
-- The same holds for a series: apply-series-publications records the drop it
-- owed for a series whose publication instant has passed, and writes nothing
-- else of a row that carries the tenant's own catalog.
GRANT UPDATE (publication_revalidated_at) ON series TO publira_ticker;
-- And for a campaign banner: apply-campaign-banners records the drop it owed at
-- each end of the window, and writes nothing of the link or the window itself.
GRANT UPDATE (start_revalidated_at, end_revalidated_at) ON campaign_banners TO publira_ticker;
-- And for a campaign price: apply-campaign-prices records the drop it owed at
-- each end of the campaign, and writes nothing of the price or the period.
GRANT UPDATE (start_revalidated_at, end_revalidated_at) ON episode_campaign_prices TO publira_ticker;
GRANT SELECT, INSERT ON notifications, platform_notifications, outbox_events TO publira_ticker;
-- And for a notification: the copy the scheduled publication files for the
-- tenant's staff lists the row a member of staff already holds as a follower,
-- and writes nothing else of it.
GRANT UPDATE (in_inbox) ON notifications TO publira_ticker;
-- And for a coin grant: expire-coin-grants records the coins of every grant
-- that expired unspent as an expiry in the reader's coin history, and zeroes
-- what the grant has left so it stops being due. It writes nothing else of a
-- grant, and SELECT on the history rides along for the RETURNING clause of
-- the insert.
GRANT SELECT, UPDATE (remaining_coins, updated_at) ON coin_grants TO publira_ticker;
GRANT SELECT, INSERT ON coin_transactions TO publira_ticker;
-- And for a free window: apply-free-after-rules writes the window a series'
-- rule has reached on an episode, and deletes the ones its rule no longer
-- covers. Its queries name only the windows a rule wrote, and SELECT is
-- granted above for their RETURNING clauses.
GRANT INSERT, DELETE ON episode_free_windows TO publira_ticker;
-- And for the tenant's webhooks: a publication owes episode.published to the
-- endpoints that subscribed to it, so the job reads which those are and writes
-- the delivery it owes each one. It reads neither an endpoint's URL nor its
-- sealed secret, nor the body of any other delivery, which carries a reader's
-- address, so both grants name the columns its queries touch: the delivery's
-- conflict target and what the insert returns.
GRANT SELECT (id, tenant_id, enabled, event_types, created_at) ON tenant_webhook_endpoints TO publira_ticker;
GRANT SELECT (id, tenant_id, endpoint_id, event_id), INSERT ON webhook_deliveries TO publira_ticker;
