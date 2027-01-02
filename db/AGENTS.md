# Database Agent Guide

Conventions for `db/` (migrations, sqlc queries, seeds). Prefer this file for schema work; root [AGENTS.md](../AGENTS.md) remains the top-level source of truth for repo-wide agent policy.

## Migrations are append-only

`migrations/` is the golang-migrate history. A schema change is always a **new** migration; the files already on `main` are never edited, renamed, or deleted.

A migration that exists only on an open branch is not one of those files. Nothing outside its author's own database has applied it, so it is corrected in place for as long as the branch is open: review feedback edits the file rather than stacking a second migration, which would leave the merged history carrying a redundant pair forever.

Rewriting an applied migration changes nothing in a database that already recorded that version in `schema_migrations` — golang-migrate will not run the version a second time. The edit reaches only databases built from scratch afterwards, so environments silently drift apart. Correct a mistake by stacking another migration on top of it.

The `Test / DB Migrations` CI job enforces this: it diffs `migrations/` against `origin/main` and fails when any change there is not a plain addition, so a modified, renamed, or deleted migration cannot merge.

### Adding a migration

- Create the pair with `PUBLIRA_DB_MIGRATION_NAME=<name> pnpm create:migration`. It runs `migrate create -ext sql -dir ./migrations -tz UTC`, which names both files with a 14-digit UTC timestamp.
- Keep the numbering 14 digits wide and zero-padded. golang-migrate orders versions numerically while sqlc reads the directory in lexicographic order, and equal width is what keeps those two orders the same.
- Keep the version above every version already on `main`. `schema_migrations` holds a single version and `migrate up` applies only what sorts above it, so a migration that ends up below one which merged first is skipped forever on a database that already applied the newer version — and `migrate up` still reports success. When another migration lands on `main` while the branch is open, renumber after the rebase: create a fresh pair with `pnpm create:migration` and move the contents across. That is a plain addition, so it satisfies the append-only guard. Check it before pushing with `scripts/check-migration-order.sh`, which is what the `Test / DB Migrations` CI job runs.
- Write a `down` that actually undoes the `up`. The `Test / DB Migrations` CI job runs `up` → `down -all` → `up` against an empty database, so a broken `down` fails the build. A data change whose `up` deletes or overwrites values nothing else keeps, such as rows trimmed past a cap, a secret stripped, or an address replaced, is the exception. Its `down` could bring them back only from a copy kept for as long as the schema could be taken back, and that copy would be data nobody uses. Such a `down` is `SELECT 1;` under a comment saying why, and what the `up` leaves must still be data the release before works with.
- Stop a `down` that meets rows the older schema cannot hold: ones a constraint it restores refuses, or ones that would read as something else once the column telling them apart is gone, as another provider's payment does under a column named for Stripe. The `down` never deletes or rewrites them, because `pnpm rollback:db` would then lose data without a word, and does not leave them to the bare constraint, whose error does not say what is in the way. Its first statement counts them, as in `20261112153026_webhook_tip_received`, and stops with a `RAISE EXCEPTION` that says how many there are and what to remove first. Dropping a table or a column the `up` added is undoing it and needs no count of what it holds. The refusal rolls the file back but leaves `schema_migrations` dirty at the version below, so once the rows are gone, `pnpm migrate -path db/migrations -database <url> force <version>` with the refusing migration's own version comes before the next rollback. No check covers this, since CI runs every `down` on an empty database; some downs already on `main` delete rows or fail on the constraint, and are not a precedent.
- Build an index on a table the migration does not create with `CREATE INDEX CONCURRENTLY`, in a migration of its own. Without `CONCURRENTLY` the build blocks every write to the table while the previous release is still serving. The golang-migrate postgres driver hands a file to PostgreSQL as one query string, and a string holding more than one statement runs as an implicit transaction — the one place that statement cannot execute. Alone in its file it runs outside one, and so does the matching `DROP INDEX CONCURRENTLY` in the down migration.
- Add a `CHECK` or a foreign key to a table the migration does not create `NOT VALID`, and validate it with `ALTER TABLE ... VALIDATE CONSTRAINT` in a later migration. Added valid, the constraint is checked against every row under the `ACCESS EXCLUSIVE` lock the `ALTER TABLE` takes, and a column added with a `CHECK` or a `REFERENCES` of its own is checked the same way, so add the column first and its constraint `NOT VALID` after it. The validation goes in a file of its own because the file runs as one transaction: beside the `ADD CONSTRAINT` the scan would still hold that statement's lock, where on its own `VALIDATE CONSTRAINT` takes `SHARE UPDATE EXCLUSIVE`, which lets reads and writes go on.
- A statement on an existing table whose lock is short enough to accept, such as one on a table that holds a single row, says why in a `-- migration-lock: <reason>` comment directly above it. `scripts/checks/check-migration-locks.ts`, which the `Test / DB Migrations` CI job runs, fails a migration the branch adds that takes either lock without one; run it before pushing with `node scripts/checks/check-migration-locks.ts`.
- After changing schema SQL that sqlc reads, regenerate from the repo root with `pnpm generate` and confirm `sqlc diff` is clean. See [`server/AGENTS.md`](../server/AGENTS.md) for the full Go verification checklist.

### The initial schema

Versions `00000000000001`–`00000000000008` hold the initial schema, one migration per domain: `platform`, `identity`, `catalog`, `pages`, `notifications`, `commerce`, `engagement`, `outbox`. Each is self-contained — its own tables, constraints, indexes, foreign keys, and RLS policies — with the foreign keys that close a cycle inside the domain applied at the end of the file. Cross-domain foreign keys always point backwards, so the numbering doubles as the dependency order.

These sequence numbers never collide with later timestamps: `00000000000008` is far smaller than any 14-digit UTC timestamp, so the history stays monotonic.

### Rebuilding a local database

`migrate up` cannot move a database whose `schema_migrations` records a version that no longer exists in `migrations/`, and it cannot apply a migration whose objects are already there. Recreate the database with `pnpm reset:db` instead of patching it by hand.

## A migration leaves the previous release working

An upgrade runs `db migrate` and `db roles` while the processes of the release before keep serving, and replaces them one copy at a time afterwards, so the previous release's queries run on the new schema for a while. A migration therefore keeps every query of the newest release working, the rule the root [AGENTS.md](../AGENTS.md#compatibility-between-adjacent-releases) states for every process; a migration no release tag carries yet is not held to it. The processes of a release need its own schema, never an earlier one, which is why the migrations run first.

- **Add freely.** A new table, index, or view is invisible to the older queries, and so is a new column: sqlc writes every column out in place of `*`, so an older `SELECT` or `RETURNING` names only the columns it knew. A new column takes a default or allows `NULL`, because the older `INSERT`s do not name it.
- **Drop in the release after the last one that uses it.** The release that stops reading and writing a column, a table, or a function leaves it in place, and a later release's migration drops it.
- **Rename or retype across two releases.** The first adds the new column, fills it from the old one, and keeps the two in step with a trigger in both directions, because the older processes still write and read the old one; its own queries use the new one. The release after it drops the old column and the trigger.
- **Say what is only for the release before.** A migration that adds something no later release needs, such as a trigger that fills a column or a default for an insert that does not name it, says in its comment that "the release after this one" drops it, in those words: the `release` skill searches the migrations for them, and nothing else reminds anyone to drop it.
- **Tighten only what the older release already keeps.** A `NOT NULL`, a `CHECK`, or a unique constraint that the previous release's writes could break waits for the release after the one that stopped writing such rows.
- **Write a value the older release does not know only once it reads it.** A new state in a column that names one is first read by one release and written from the release after it, unless the previous release's code passes over a value it does not recognize. `purchases.kind` is one: a new kind is first read by one release and recorded from the next. The lists of purchases pass over a kind they do not know, but a read of one purchase refuses it.
- **Hide rows from the older release's reads as well as the new one's.** A migration that narrows what a role may read through a new column — rows in a state readers may not see yet, rows addressed to only some of them — has to keep them from the previous release's queries too, which do not name the column and show every row of the tenant. Either it adds a `RESTRICTIVE` policy for that role, which filters every query the role runs, the previous release's included, as `announcements_audience_visibility` does for a targeted announcement; or it waits until the release before already reads the column, writing a value that hides a row only from the release after that one. A default that keeps the previous release's writes visible covers only the rows that release writes: the rows the new release writes hidden are read by the old queries all the same.
- **A grant outlives its last reader.** `db roles` runs before the restart too, so a privilege that `server/internal/dbroles` takes away from a role is one the release before no longer uses.

No lint covers this. A drop is right when the release before no longer reads what it removes, which no diff shows, so it is the author's judgement and the reviewer's; the `release` skill checks the up migrations for drops, renames, and columns that hide rows from readers once more before a release is cut.

## Columns that recur across tables

A new table, and a column added to an existing one, spells these the same way every time:

| Concept | Name | Type and constraint |
| --- | --- | --- |
| Where staff put a row in a list, for a row with an `id` of its own | `display_order` | `integer NOT NULL`, no default |
| Where a row comes in its parent's list, for a row with no `id`, such as a link table's | `position` | `integer NOT NULL`, no default, and a `CHECK` that refuses a negative |
| A currency | `currency`, or a name ending in `_currency` | `character(3)` with `CHECK (currency ~ '^[A-Z]{3}$')` |
| The outside service a row is held with, such as a payment provider | `provider` | `text` |
| An id that service issued | `provider_<what it names>_id`, such as `provider_payment_id` | `text`, in a table that also has `provider` |
| The public ID of a tenant's row | `public_id` | `character varying(12) NOT NULL`, `UNIQUE (tenant_id, public_id)` |
| The public ID of a row no tenant owns | `public_id` | `character varying(12) NOT NULL`, `UNIQUE (public_id)` |

- **An order has no default.** A default of `0` puts a row whose insert forgot the order at the top of the list, tied with every other such row. A list in `display_order` breaks ties by `id`. A column added to an existing table still takes a default, or allows `NULL`, for as long as the previous release inserts without it.
- **An id is named for its role, not for the service.** A column named for Stripe has to be renamed before another provider's id can go in it. The exception is a row that holds the ids of several services at once, as `subscription_plans` does in `app_store_product_id` and `google_play_product_id`, where the service is what tells the columns apart. A sale through an app store is recorded under `store` and `store_*_id` instead, as on `purchases`, where no row has both a `provider` and a `store`.
- **A tenant's `public_id` is unique within the tenant.** The queries that look one up name the tenant already, as [A query on a tenant's table names the tenant](#a-query-on-a-tenants-table-names-the-tenant) requires, and the unique index serves them. A table an `AcrossTenants` query looks up by `public_id` alone, as `GetUserByPublicIDAcrossTenants` does `users`, takes `UNIQUE (public_id)`, or that query can match rows of several tenants. Either constraint has a name ending in `_public_id_key`, which is how `server/internal/publicid` recognizes a collision to retry.

These columns predate the rule and are not a precedent. One of them is brought in line by a migration that has to change it anyway, over two releases as [A migration leaves the previous release working](#a-migration-leaves-the-previous-release-working) describes, and leaves this list with it:

- **Order:** `episodes.order_index`, `volumes.order_index`, `tenant_coin_packs.sort_order`, and `creator_roles.display_priority` for `display_order`; `series_creators.display_order` and `episode_creators.display_order` for `position`. These two, `episode_images`, `genres`, `creator_roles`, and `tenant_coin_packs` default the order to `0`.
- **Currency:** `text` in `subscription_plans`, `subscription_payments`, and `payment_reconciliation_findings`.
- **Provider:** `character varying(32)` in `payment_checkouts`, `tenant_payment_providers`, `tenant_inbound_email_config`, `tenant_mail_event_config`, and `platform_mail_event_config`.
- **Provider ids:** `payment_checkouts.checkout_id` and `payment_id`, `promotion_code_checkout_holds.checkout_id`, and every `stripe_*` column of `subscriptions`, `subscription_payments`, `subscription_checkouts`, and `subscription_plans`, which are renamed when a second web provider sells subscriptions.
- **Store:** `subscriptions` names the app store in `provider`, beside its `store_*_id` columns.
- **`public_id`:** unique across tenants in `labels`, `creators`, `series`, `episodes`, `genres`, and `creator_roles`. The wider constraint breaks no query, so it stays.

No check covers this; it is enforced by review.

## A foreign key a deletion acts on has an index

Deleting a parent row makes PostgreSQL find the rows that reference it, by the foreign key's columns, while the parent row stays locked. A foreign key declared `ON DELETE CASCADE`, `SET NULL`, or `SET DEFAULT` therefore has an index on the referencing table whose leading columns are its referencing columns, with or without `tenant_id` before them: an index that leads with `tenant_id` alone leaves every row of the tenant to scan, and so does one that is partial on anything but the referencing column being set. A nullable reference gets an index partial on `IS NOT NULL`, as `idx_users_tenant_id_icon_image_id` is.

The lookup runs on every deletion of the parent, not only on the deletions of parents some row references: deleting a reader's account looks up `created_by_user_id` in every table that names a staff member's account. What decides whether the index is needed is how large the referencing table grows per tenant, never how often the parent is referenced.

`TestDBEveryCascadingForeignKeyIsIndexedOrExempt` reads these foreign keys out of the catalog and fails on one no index serves. A foreign key on a table small enough per tenant that the scan does not matter, or whose parent is deleted only with its tenant, goes in that test's list of exemptions with the reason instead.

## Query files

`query/` holds one file per domain or aggregate, named after it: `series.sql`, `episode_image.sql`, `access_ticket.sql`. There is no catch-all file, and no file may become one — a query that fits none of the existing files gets a new file named after its own aggregate rather than a general one.

A query goes in the file of the aggregate it reads or writes. When it spans several, it goes with the aggregate the caller is acting on rather than the table it happens to select from: `UserHasEpisodeContentAccess` answers whether a grant exists, so it lives in `access_ticket.sql`, and `GetPurchasableEpisodeForTenant` reads an episode only to price a checkout, so it lives in `payment.sql`.

Split a file by sub-aggregate before it outgrows its siblings — images and join tables apart from the entity they decorate, as `series_image.sql` and `series_creator.sql` are apart from `series.sql`. Roughly 800 lines is the ceiling: past that the file no longer reads as a unit, and finding the right neighbour for a new query costs more context than the query itself.

sqlc emits one `<file>.sql.go` per source and one shared `Querier` interface for the package, so moving a query between files changes only which generated file its method lands in. It also does not delete the output of a source that went away: when a query file is removed or renamed, delete its stale `server/internal/db/gen/<file>.sql.go` by hand, or the package will not compile.

No lint can tell a domain name from a generic one, so this rule is enforced by review.

### A query of a series or an episode page has a previewed copy

`series_preview.sql` answers a preview grant. It holds a copy of each query the series page and the episode page are read with, which reads `series_surfaces`, `episode_surfaces`, `previewed_free_episodes`, and `previewed_episode_campaign_prices` where the original reads the published or open view. A change to one of those queries is made to its copy in the same change. The copies are separate so that the published queries, which every reader's page load runs, plan as if previews did not exist: a condition for the previewed series inside them, in a view, or in a function they join makes Postgres test every episode of the tenant on a database it has gathered no statistics for.

`TestPreviewedQueriesAreThePublishedOnes` fails when a copy differs from its original in anything but those names.

## SQL that stays in Go

A statement the server runs is a query in `query/`, where `pnpm generate` fails on one that names a column a migration dropped. Only a statement sqlc cannot compile stays in Go: one put together at run time, one on a relation the migrations do not create, or one that is a session's own and touches no table. A migration that renames, drops, or changes what one of these statements reads is not caught by `sqlc diff`, so whoever writes or reviews it reads these files under `server/internal/` as well:

| File | Statement |
| --- | --- |
| `mfachallenges/purge.go` | The count and the delete of expired rows, with the table and key names substituted |
| `tenanterasure/rows.go` | The tenant's tables and their foreign keys, read out of the catalog, and the delete run on each |
| `secretreseal/reseal.go`, `secretrehint/rehint.go` | The read and the rewrite of each column that holds a sealed value or its hint |
| `outbox/worker.go` | The stalled events, joined to `river_job`, which River's own migrations create |
| `dbroles/dbroles.go` | The login roles in `pg_roles` and their passwords |

These touch no table of the schema, and a migration cannot break them: the advisory locks in `catalogindex/lock.go`, `maintenancejobs/maintenancejobs.go`, `outbox/migrate.go`, `platformsearch/build.go`, `tenanterasure/erasure.go`, and `tenantlock/tenantlock.go`; the session settings in `tenantconn/tenantconn.go`; the savepoints in `publicid/publicid.go`; and the replication positions in `readreplica/readreplica.go`.

`contentstats/aggregate.go` and `recommendfeatures/build.go` run the exported text of a generated query on a replica, to stream the rows instead of collecting them. sqlc checks that text, but not the order the arguments are passed in, which is the order of the generated method's.

No check holds this list to the code; a pull request that adds a statement to Go adds its file here.

## A query on a tenant's table names the tenant

Every query that reads or writes a table with a `tenant_id` column compares that column to the tenant it is given — `tenant_id = sqlc.arg('tenant_id')` — even where row-level security would confine it anyway. The policies confine the storefront's and the consoles' connections, but the same generated code also runs on the connections of roles that bypass them: the platform API, the outbox worker, the ticker, and the maintenance jobs. There, without the tenant in the condition, the only thing keeping an `UPDATE` keyed on a primary key inside one tenant is where its caller found the ID. A lookup by an array of IDs takes the tenant beside the array. A table joined along a foreign key needs no condition of its own: every reference to a tenant's row names its `tenant_id` as well, which `TestDBEveryTenantScopedForeignKeyNamesTenantID` holds, so the row a join reaches belongs to the tenant of the row it starts from.

A query meant to reach every tenant's rows — a job's pass over the whole install, a Platform Console read — is the exception, and its name ends in `AcrossTenants`: `ListSeriesPublicationsDueAcrossTenants`, `DeleteUnreferencedSeriesImagesAcrossTenants`, `GetUserByIDAcrossTenants`. What such a query hands back carries each row's `tenant_id`, and whatever the caller writes next names that tenant. An `INSERT` names the tenant in the row it writes and needs no condition.

`TestDBEveryQueryOnATenantTableNamesTheTenant` reads the tables with a `tenant_id` column out of the catalog and fails on a query in `query/` that touches one without a `tenant_id` parameter and without the suffix. `outbox_events` and `platform_audit_logs` carry a `tenant_id` without every row being a tenant's, and are listed in that test with the reason.

## Views and functions

sqlc compiles every query on its own — a query cannot call another — so a rule several queries ask about has no home in `query/` and ends up written out once per query. A view is that home: `published_free_episodes` answers "which published episodes may a reader open without paying" for the catalog's filter and its count alike, where six queries would otherwise each carry the predicate and drift apart. A query that needs such an answer reads the view rather than spelling the rule again.

Declare every view `WITH (security_invoker = true)`. Without it a view runs with the rights of its owner, and its owner is the role that applies migrations, which bypasses row-level security: a tenant-scoped query reading through it would see every tenant's rows. `TestDBEveryTenantRelationIsIsolatedByRowLevelSecurity` reads from the catalog every table with a `tenant_id` column and every view over one, and fails on a table without row-level security and a policy, or a view without `security_invoker`. `TestDBPublicRoleSeesNothingWithoutTenantSetting` seeds every such relation the storefront's role can read, and fails when one of them answers a connection that set no tenant, or holds no row for the check to run against.

A rule that takes an argument from the query, such as which reader is asking, is a SQL function instead, as `reader_may_open_episode` is, and stays `SECURITY INVOKER` for the same reason.

A function is `SECURITY DEFINER` only when it has to write or read what the calling role may not, as the triggers that keep a tally do. It then runs as the schema's owner, outside every table's row-level security, and declares what keeps a role from steering it elsewhere:

- `SET search_path = pg_catalog, public, pg_temp`, with `pg_temp` last, and every table the body touches named `public.`. Every role may create temporary tables, and a search path that leaves `pg_temp` out searches it first, so a temporary table of the same name would take the body's write and run its own triggers as the owner.
- In the baseline seed, `REVOKE EXECUTE ... FROM PUBLIC`, granting it back only to the roles that call the function themselves. It is in the seed rather than the migration because a restore drops every privilege and `db roles` puts them back. A role that can execute a trigger function can attach it to a temporary table of its own and fire it on rows it made up; the triggers the migrations create keep firing, because `EXECUTE` is checked when a trigger is created rather than when it fires. A function a policy calls runs as the role whose statement the policy filters, so that role keeps `EXECUTE`.
- In a trigger function, a first statement that raises unless `TG_RELID` is the table its trigger is on.

`TestDBSecurityDefinerFunctionsPinTheirSearchPathAndRefusePublic` reads every `SECURITY DEFINER` function in `public` out of the catalog and fails on one whose `search_path` is anything but `pg_catalog, public, pg_temp`, or that `PUBLIC` may still execute, and `TestDBSecurityDefinerTriggerFunctionsRefuseAnotherTable` fails on a trigger function that runs for a table of the caller's choosing.

## Layout (quick map)

| Path | Role |
| --- | --- |
| `migrations/` | golang-migrate DDL, append-only |
| `query/` | sqlc query sources, one file per domain or aggregate |
| `seeds/` | Seed SQL; `baseline/` is environment-common, `dev/` is local data |

Migration vs seed responsibilities: see `seeds/README.md` and the root `README.md` database section.

## Targeting another database

The database scripts point at the Dev Container `db` service by default. Export `PUBLIRA_DB_URL` to run the same tasks against an ephemeral database — that is how the bootstrap check (`e2e/bootstrap/`) drives `pnpm setup:db` against its own Compose project. Keep the default in `db/commands.sh` as the `db` hostname; do not hardcode a second URL.
