# Seeds

Initial data for local development and UI checks, in two halves: the rows, as SQL, and the images those rows name, as files in object storage.

## Purpose

- Separate the responsibilities of migrations and seeds
- Reproduce the initial database state without a Go runtime
- Remain safe to run repeatedly (idempotent)

## The two halves

| Half | What it puts where | How it is run |
| --- | --- | --- |
| Database | Every row, the images included: the `*_images` and `*_image_variants` rows that describe each image and name the object key it is stored at | `PUBLIRA_DB_SEED=dev pnpm seed:db`, which is plain SQL through `psql` |
| Storage | The bytes, from `objects/` into the bucket, at the keys those rows name | `pnpm seed:storage`, which reads the keys back out of the database |

The split is what keeps the database half runnable with nothing but `psql`: a seed that had to upload its own images would need a runtime to talk to S3. It is also why neither half is useful alone — a row naming an object that is not there leaves a broken image, and an object no row names is never served — so `pnpm run setup`, `pnpm init:dev-env`, and `pnpm setup:e2e:db` all run both.

`objects/` mirrors the key space one directory deep: an object key is `tenants/<tenant>/seed/<path>`, and `<path>` is where the file sits under `objects/`. `pnpm seed:storage` refuses to upload anything when the two sides disagree in either direction.

The files themselves are rendered from the vector sources under [`assets/`](../../assets/README.md) by `pnpm generate:images`, so a redrawn card is an SVG edit and a re-render rather than a new JPEG.

## Directory layout

- `prod.sql`: **Production** entry point — database users, roles, and object ownership only
- `dev.sql`: **Development** entry point — `prod.sql` plus the development passwords and sample data. It stops before writing anything when the database holds tenants or platform operators and the seed tenant (`SeedTNNTAAA1`) is not among them, so it runs only on an empty database or one it seeded before
- `baseline/`: Minimal files shared between environments (referenced by both prod and dev). `publiractl db roles` applies the same files without `psql`, so they hold no `psql` meta-command, and `prod.sql` includes every one of them in name order
- `creator_roles.sql`: The creator-role vocabulary a tenant starts with, for the tenant a seed created (included with `\ir` from every seed that inserts a tenant, after `\set seed_tenant <public_id>`)
- `episode_creators.sql`: The credits of the episodes a seed wrote, copied from their series (included the same way from every seed that inserts an episode)
- `tenant_theme_dark.sql`: A dark palette for the tenant a seed created, the dark counterpart of the default light one, so the storefront header offers the Theme control (included the same way from `dev.sql` and from the scenario of the brand settings suite). The tenant keeps no light theme row, so its light palette is the defaults. Colors are in `e2e/src/scenarios/seed-dark-theme.ts`
- `dev/`: Data used only in development (referenced only by dev.sql)
  - `000_role_passwords.sql`: The development passwords of the login users `baseline/` creates without one
  - `001_tenant_users.sql`: Tenants, users, and roles
  - `010_catalog.sql`: Labels, creators, series, episodes, genres, and tags
  - `020_audit_logs.sql`: Audit logs
  - `030_smtp_config.sql`: SMTP configuration
  - `040_pages.sql`: Published pages
  - `050_access_tickets.sql`: The member's access ticket for the priced episode
  - `060_images.sql`: The image rows: an eye-catch for every series and label, an icon for every creator, and eight body pages for every episode
  - `070_follows.sql`: The member's series and author follows, which fill My Page's follow updates
  - `080_purchases.sql`: The member's purchases of the priced episode, one readable and one expired, which fill the purchase library
  - `090_reading_signals.sql`: The member's views of two series over the last fortnight, and the `user_recommend_features` row the recommendation batch builds from them, so the member's Recommended shelf — on My Page, and on the storefront of a tenant with no ranking yet — opens on `Seed Series 090` instead of the order a guest gets. The views are dated relative to the tenant's own day when the file is applied, inside the batch's 28-day window, and the shelf's first row is all-ages. Constants are in `e2e/src/scenarios/reading-signals.ts`
  - `100_campaign_banners.sql`: Three published campaign banners, opened a day before the file is applied and closed ten years after, so the top page opens on the banner strip; each has an alternative text of its own, naming where it links, and is stored in the landscape ratio only, the one the site's band and the console's list draw
- `objects/`: The image files `pnpm seed:storage` uploads, laid out as the keys `dev/060_images.sql` and `dev/100_campaign_banners.sql` name
- `scenarios/`: Scenario-specific data (run as needed) — [scenarios/README.md](./scenarios/README.md)

## Running seeds

```bash
PUBLIRA_DB_SEED=dev pnpm seed:db     # Development seeds
PUBLIRA_DB_SEED=prod pnpm seed:db    # Database users, roles, and object ownership only, with no password
pnpm seed:storage        # The images the development seed's rows name
```

`pnpm seed:db` requires `PUBLIRA_DB_SEED` to be `dev` or `prod`. `pnpm setup:db` migrates the database and applies the development seed.

A production database is set up with `publiractl db roles`, which applies `baseline/` and sets the passwords it is given; [its README](../../server/cmd/publiractl/README.md#db) has the order of first use. `pnpm seed:storage` creates the bucket first, so it needs no separate `pnpm init:storage`.

A seeded tenant's host carries the port of the edge browsers reach it on: `PUBLIRA_EDGE_PORT`, or `3080`, the Dev Container's, when it is unset. `PUBLIRA_DB_SEED=dev pnpm seed:db` passes it to `psql` as `tenant_port`, and a scenario applied by hand takes the same `-v tenant_port=<port>`. A seed that needs a tenant finds it by `public_id`, never by its host.

The edge routes only the hosts it is given, so a seeded tenant's two hosts are listed on the edge that serves it: the development seed's in the root `compose.yaml` and `scripts/dev-env/compose.yaml`, and every scenario tenant's in `e2e/src/tenant-hosts.ts`, which a unit test holds to the hosts the scenarios store.

## Principles

- Add schema changes only to migrations
- Limit seeds to fixed development data and reference data
- Keep seeds idempotent with `ON CONFLICT`
- Seal a secret a scenario stores with the E2E stack's key, `PUBLIRA_SECRET_ENCRYPTION_KEYS` in `e2e/scripts/lib.sh`, for the tenant and column it is stored in; `TestDBSeedsSealEverySecretWithTheE2EKey` in `server/internal/db/` applies every seed and fails on one that does not open

## Development sample accounts

- Platform:
  - email: `platform@example.com`
  - password: `platformpass`
- Tenant admin:
  - tenant domain: `localhost:3080`
  - tenant admin domain: `admin.localhost:3080`
  - email: `admin@example.com`
  - password: `adminpass`
- Member user:
  - email: `member@example.com`
  - password: `memberpass`

## Baseline roles and users

`baseline/000_rls_bypass_role.sql` creates the following idempotently, each login without a password:

| Name | Type | Purpose |
| --- | --- | --- |
| `publira_rls_bypass` | NOLOGIN | The role whose members reach every tenant's rows |
| `publira_platform` | LOGIN, member of `publira_rls_bypass` | Login user for the platform API; reaches every tenant |
| `publira_content_stats` | LOGIN, member of `publira_rls_bypass` | Login user for the daily stats batches; aggregates across every tenant |
| `publira_outbox` | LOGIN, member of `publira_rls_bypass` | Login user for the worker's Outbox drain; claims pending rows across every tenant, and owns River's schema |
| `publira_ticker` | LOGIN, member of `publira_rls_bypass` | Login user for the worker's [periodic jobs](../../server/cmd/publira/README.md#periodic-jobs); acts on due schedules across every tenant |
| `publira_admin` | LOGIN | Login user for the admin API; RLS enabled (tenant-scoped) |
| `publira_public` | LOGIN | Login user for the public API; RLS enabled (tenant-scoped) |

None of them is a superuser or carries `BYPASSRLS`, and nothing in `baseline/` needs a superuser to apply: the connection has to own the database and the schema and have `CREATEROLE`, which is what a managed PostgreSQL such as Cloud SQL gives its customer. Every table under row-level security gets a `publira_rls_bypass` policy, `FOR ALL TO publira_rls_bypass USING (true) WITH CHECK (true)`, which lets the four members through the tenant isolation policies the way `BYPASSRLS` would.

`publira_outbox` is the only one of them with `CREATE` on the `public` schema: the worker applies River's own schema (`river_job` and the rest) with `rivermigrate` at startup.

`publira_ticker` is the only one of them without the blanket table grants the others share. Its jobs touch a known set of catalog, follow, and recipient tables, so the seed names those tables one by one.

`publira_public` shares the blanket read grant but none of the writes: the seed names the tables a reader's requests write, and the few rows the storefront locks, one by one, so the tenant console's settings, staff, keys, and credentials, and any table a later migration adds, stay read-only to it.

The same file takes the blanket grants back from two families of table — every `platform_*` relation, from the tenant-scoped and worker roles, and the writes on `episode_rating_counts`, `series_rating_counts`, `series_follower_counts`, and `series_follow_changes`, from `publira_admin`.

A table a migration creates reaches no app role, and its rows no member of `publira_rls_bypass`, until `baseline/` runs again and the grants, their corrections, and the policy reach it together. `publiractl db roles` runs right after `publiractl db migrate` on every upgrade, and `pnpm migrate:db` and `pnpm rollback:db` apply `prod.sql` after the migrations for the same reason.

`baseline/010_river_object_owner.sql` follows it and hands any existing `river_*` table, sequence, enum, or function to `publira_outbox`. On a database the worker has always connected to as that role there is nothing to move; on one whose River schema another role created, the transfer is what keeps `rivermigrate` able to alter those objects on the next River release. It then revokes every other login role's privileges on the tables and sequences `publira_outbox` owns, so River's job queue stays the worker's alone however many times `baseline/` runs.

`dev/000_role_passwords.sql` sets the development passwords: `platformpass`, `contentstatspass`, `outboxpass`, `tickerpass`, `adminpass`, and `publicpass`. A production environment sets its own with `publiractl db roles`, which applies `baseline/` as well.

## Development data counts

- labels: 10
- series: 100
- episodes: 1,000 (10 per series)
- eye-catches: one per series and per label, in each of the four delivered aspect ratios at three widths
- creator icons: one per creator
- episode pages: 8 per episode
- campaign banners: 3, each in the landscape ratio at three widths

Five card designs and five icon designs are dealt round-robin over the catalogue, so a shelf tells one series from the next while the whole set stays at 73 uploaded objects; the three campaign banners add nine more.

## ID specification

- `public_id`: A standard 12-character Base58 value (the same format as `server/internal/publicid`)
- `id` (UUID): A value conforming to the UUIDv7 format

Seed `public_id` values are fixed rather than derived from primary-key UUIDs. Their format is `Seed`, a four-character type, and a four-digit sequence number. Because Base58 has no `0`, each zero in the sequence is replaced with `A`. Each file under `scenarios/` picks a four-letter prefix of its own in place of `Seed` (`Bndr` in `010_multi_tenant.sql`, `Scen` in `030_platform_operators.sql`, and so on), so its rows can collide neither with the development seed's nor with another scenario's. The prefix and the type part are Base58 as well, so they never contain `I`, `O`, or `l`. `TestDBSeedsWriteValidPublicIDs` in `server/internal/db/` applies every seed and fails on a stored `public_id` that `publicid.Valid` refuses.

| Type                   | Example                                         |
| ---------------------- | ----------------------------------------------- |
| tenants                | `SeedTNNTAAA1`                                  |
| platform_users         | `SeedPFUSAAA1`                                  |
| users (admin / member) | `SeedADMNAAA1` / `SeedMMBRAAA1`                 |
| labels                 | `SeedLABLAAA1` … `SeedLABLAA1A` (10 entries)    |
| creators               | `SeedCRTRAAA1` … `SeedCRTRA1AA` (100 entries)   |
| series                 | `SeedSERSAAA1` … `SeedSERSA1AA` (100 entries)   |
| episodes               | `SeedEPSDAAA1` … `SeedEPSD1AAA` (1,000 entries) |
| access_tickets         | `SeedTCKTAAA1`                                  |
| campaign_banners       | `SeedBNNRAAA1` … `SeedBNNRAAA3` (3 entries)     |

`public_id` is case-sensitive. Keep values referenced from E2E tests aligned with `e2e/src/scenarios/multi-tenant.ts`.

Changing the `public_id` of a seeded row leaves its `id` as it was, so applying the seed to a local database that holds the row under its old `public_id` fails on the primary key: `ON CONFLICT (public_id)` does not match. Re-create such a database with `pnpm reset:db`.
