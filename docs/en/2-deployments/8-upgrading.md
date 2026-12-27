---
title: Upgrading
description: Bring a running install to a new release, from the backup before it to the processes of the new release serving.
published: 2026-10-06
updated: 2026-12-27
---

A release can change the database schema its processes expect, so upgrading an install is more than restarting it on new images. The database goes first: the `publiractl` image of the new release brings the schema and the database roles forward, and only then do the processes of the new release start on it. This page goes through that order, how to check each step, and what to do when a migration fails.

The steps are written for an install you run yourself, as [Installing](./2-installing.md) brings up. The install from the repository's Compose file runs the same steps with commands of its own, in [On the Docker Compose install](#on-the-docker-compose-install).

## Before you start

### Read the release notes

Each release is a tag of the repository, published with its release notes on the repository's [Releases](https://github.com/publira/publira/releases) page. Read the notes of every release after the one you run, up to and including the one you upgrade to. Skipping releases is fine as far as the schema goes, since `db migrate` applies the migrations of every release in between in one run, but nothing applies what the notes ask of you.

The notes of a release open with **Upgrade notes**, which names every change in it that asks something of you, under the pull request that made it, and says so when there is none. These are the changes it names:

- **An environment variable added, renamed, or no longer read.** Set it before the processes of the new release start.
- **A new database role.** `db roles` needs a password for a role that does not exist yet: generate one as you did at install, and pass it with that role's flag.
- **A change to what the edge has to do**, such as a path routed to another process. Make the same change at your edge, as [Edge](./4-edge/index.md#what-the-edge-has-to-do) states it for the new release. If your edge is adapted from one of the [sample configurations](./4-edge/1-sample-configurations.md), `git diff <current tag> <new tag> -- infra/proxy/` shows the change in the samples, for you to carry into your copy.
- **A process or a service the install has to run** that it did not run before.
- **A process whose copies cannot run beside those of the release you run**, such as a web app that seals its cookies with a new key. Replace every copy of it at once rather than one at a time; the notes say what goes wrong while the two run together.
- **A migration that runs long or locks a busy table**, so that you can choose when to run it.

A change that [breaks an install](./10-releases.md#changes-that-break-an-install) is named only by a major release, and before `1.0.0` by a minor release. What a new capability alone asks of you, such as a route only it uses, can be named by any release that adds one, and asks nothing until you use it. A patch release before `1.0.0` still runs every step on this page: it can carry a migration, and its processes fail on a schema `db migrate` has not brought forward, so `db migrate` and `db roles` run before its processes are replaced. [Releases](./10-releases.md) says what each kind of release may change and which releases receive fixes.

### Get the images of the new release

Pull every image of the new release, `ghcr.io/publira/<name>:<new version>`, onto the hosts that run it before you change anything. The time between applying the migrations and restarting the processes is then only the time the processes take to start. If your install runs images you build yourself, build the new release's from its tag, with your changes carried onto it, and push them where your hosts pull from.

`publiractl` comes from the new release too: it carries the migrations and the role definitions of that release, and the processes of a release need its schema, never an earlier one.

The examples on this page name the published images, such as `ghcr.io/publira/publiractl:<new version>`, where the version is the release's Git tag without its `v`: `0.2.0` for `v0.2.0`. An install that builds its own names those instead.

### Decide whether to stop the processes first

The processes of a release work side by side with those of the release right after it, so an upgrade to the next release can keep the install serving through both moments where the two releases run together:

- **Between `db migrate` and the restart**, the processes of the release you run serve on the schema and the roles of the new one. A release keeps every table, column, and grant the release before it reads, and leaves dropping them to a later release, so nothing those processes do fails.
- **While the processes are replaced**, the web apps and `publira server` of the two releases call each other, in whichever order they are replaced, one copy at a time, and whichever of them you roll back. The workers of the two releases share the outbox: a worker of the release you run leaves an entry of a kind only the new release writes for a worker of the new release to send. Everything the release you run already did keeps working; what the new release adds works once both sides run it.

The promise reaches only the release right after the one you run. When you skip a release, the processes you run can read a column or call an API that a release in between retired, so stop them first, or upgrade one release at a time.

Processes left running also keep writing after you take the backup. If a migration then fails and you go back to the backup, everything written since it is discarded: every sign-up, purchase, comment, and edit made in the meantime, including purchases a payment provider has already charged for.

Stopping the processes before the backup avoids that: the backup holds every write, because nothing writes after it. The install is then down from the backup until the processes of the new release start. Stop them first whenever losing those writes is not acceptable, which on an install that sells episodes is every time.

### Settle a host claimed twice

A tenant's domain, console host, and image host are stored in lower case and without the trailing dot of a fully qualified name, and the database refuses any other form. A release before `v0.9.1` stored them as they were typed. `db migrate` brings the ones it left into that form, except a host that would then be claimed twice, by two tenants or by one tenant as two of its own hosts. Only one of them can answer the host, and which one keeps it is yours to decide, so `db migrate` stops with an error naming the tenants until you have. An install that never ran a release before `v0.9.1` has no such host.

List them as the administrative login before you upgrade:

```sql
WITH claims AS (
  SELECT t.public_id, t.name, c.field, c.stored,
    lower(regexp_replace(c.stored, '\.+(:[0-9]+)?$', '\1') COLLATE "C") AS host
  FROM tenants t
  CROSS JOIN LATERAL (VALUES
    ('domain', t.domain),
    ('admin domain', COALESCE(t.admin_domain, 'admin.' || t.domain)),
    ('image domain', t.image_domain)
  ) AS c(field, stored)
  WHERE c.stored IS NOT NULL
)
SELECT c.public_id, c.name, c.field, c.stored, c.host,
  string_agg(o.public_id || ' (' || o.field || ')', ', ') AS also_claimed_by
FROM claims c
LEFT JOIN claims o ON o.host = c.host AND (o.public_id, o.field) <> (c.public_id, c.field)
WHERE c.stored <> c.host
GROUP BY c.public_id, c.name, c.field, c.stored, c.host
ORDER BY c.host, c.public_id;
```

Each row is a host that is not in its form yet: `stored` is the host as it is, `host` the form it takes, and `also_claimed_by` the public ID of every other tenant that claims it, or the tenant's own, with the host it claims it as. No row means there is nothing to settle. Otherwise, settle them with the `publiractl` of the release you run:

1. For each host with a value in `also_claimed_by`, choose the claim that keeps it, and give every other one another host, in the order [Moving a tenant to another host name](../3-operations/2-tenants.md#moving-a-tenant-to-another-host-name) describes:

   ```bash
   publiractl tenant update --tenant <public_id> --domain <another host>
   ```

   `--admin-domain` and `--image-domain` replace a console host and an image host the same way, and a console host on `admin.<domain>` moves with the domain. The command is refused, naming the flag, while another host of the same tenant is still claimed twice: give that one another host in the same command.

2. List them again. A host whose `also_claimed_by` is now empty is free for its tenant to take in its form. On a release before `v0.10.1`, `db migrate` does that for you. On `v0.10.1` or later, give it to the tenant with the flag its `field` names, `--domain`, `--admin-domain`, or `--image-domain`:

   ```bash
   publiractl tenant update --tenant <public_id> --domain <host>
   ```

   For a tenant listed more than once, name every one of those hosts in the same command. A console host on `admin.<domain>` follows from the domain, so `--domain` covers both.

3. Repeat until the list is empty or, on a release before `v0.10.1`, until no row has a value in `also_claimed_by`.

When `db migrate` has already stopped with `tenants with a host in upper case or with a trailing dot`, settle the hosts the same way until the list is empty, whichever release you run. Then set the record back and run `db migrate` again, as [Run it again after fixing the cause](#run-it-again-after-fixing-the-cause) describes.

## Upgrade

### 1. Back up the database

If you decided to stop the processes, stop them now, before the backup.

`publiractl` brings the schema forward only, and nothing undoes a migration once it has been applied. The backup you take now is the way back to the release you run.

```bash
pg_dump --format=custom --file=publira-before-upgrade.dump --dbname="$PUBLIRA_DB_URL"
```

`PUBLIRA_DB_URL` is the connection of the [administrative login](./2-installing.md#provision-the-services) `db migrate` uses, and `pg_dump` has to be the major version of your PostgreSQL server or newer. A snapshot from a managed PostgreSQL does the same job. The migrations change nothing in the object store, in Valkey, or in your secrets, so the database is the part to back up right before them. Keep the backup until the new release has served for a while.

### 2. Apply the migrations

```bash
docker run --rm -e PUBLIRA_DB_URL ghcr.io/publira/publiractl:<new version> db migrate
```

It logs the version it starts from and, when it is done, the version it ended at:

```text
time=2026-11-20T09:41:02.118Z level=INFO msg=migrating from_version=20261006125036
time=2026-11-20T09:41:03.402Z level=INFO msg=migrated from_version=20261006125036 to_version=20261120093000
```

When the release brings no migration, both versions are the same, and it exits zero all the same.

The migrations run before the new processes start because the processes do not check the schema when they start. Started on the old schema, they would come up healthy and then fail every request that reaches a table or a column the release added.

### 3. Bring the roles up to date

```bash
docker run --rm -e PUBLIRA_DB_URL ghcr.io/publira/publiractl:<new version> db roles
```

Without flags, every role keeps its password, and the command only brings the roles to what the new release defines: the grants on the tables the migrations just created, and whatever else the release changed in what a role may reach. It prints one line per role, `publira_public: kept its password` and so on. Skipped, it leaves the new processes failing with a permission error on every table the release added.

If the release adds a role, pass that role's password with its `--<name>-password-file` flag, as in [Create the roles](./2-installing.md#2-create-the-roles). Without one, the command exits naming the flag it needs and creates nothing.

### 4. Replace the processes

Replace every process with the image of the new release, with any variable the release notes asked you to set, in this order:

1. **`email-renderer`**, if you run it, so that the worker of either release finds the templates it renders.
2. **`publira worker`, `publira server`, `web-storefront`, and `web-admin`**, together with `web-platform` and `image-processor` if you run them, in any order and one copy at a time if you like: the install keeps serving while an orchestrator rolls them. A mail or a notification of a kind only the new release sends waits in the outbox until a copy of the new worker takes it. A copy of the release you run sets such an entry aside for a minute at a time, so once the last of those copies has stopped, the entry is free for a new worker to take within a minute, and is then sent like any other. The worker applies the migrations of its own job queue when it starts, so its tables need no step of their own.

An install that runs `publira server --with-worker` replaces its copies the same way, one at a time if you like. If you stopped the processes in step 1, start them all.

### 5. Check the install

- Every process answers `GET /readyz` as ready.
- `db version` reports the newest migration of the release, and no dirty state:

  ```bash
  docker run --rm -e PUBLIRA_DB_URL ghcr.io/publira/publiractl:<new version> db version
  ```

  ```text
  version 20261120093000
  dirty false
  ```

  The version is the timestamp at the start of the newest file in `db/migrations/` at the new tag.

- The tenant console signs you in, and the tenant's site opens.

## When a migration fails

`db migrate` exits non-zero, logging `failed to migrate` with the error PostgreSQL returned, and `db version` reports a dirty state:

```text
version 20261120093000
dirty true
```

This is what the database holds then:

- Every migration before the failed one is applied, and stays applied.
- When PostgreSQL refused the failed migration, it is rolled back. A migration file runs as one transaction, so none of its statements stay. The exception is a migration that builds an index with `CREATE INDEX CONCURRENTLY`, which runs outside a transaction: when it fails, it leaves an invalid index of that name behind.
- When the connection dropped instead, the failed migration may have been committed before the answer was lost, and `db migrate` cannot tell which.
- The version recorded is the failed migration's, marked dirty, and `db migrate` refuses to run again until the mark is cleared.

The processes you were running keep running on the migrations applied so far, as they do between any `db migrate` and the restart. Do not start the processes of the new release on it.

### Run it again after fixing the cause

The log tells the two cases apart. When PostgreSQL refused the migration, the `failed to migrate` line ends with the error it returned and its SQLSTATE, such as `(details: ERROR: canceling statement due to statement timeout (SQLSTATE 57014))`. A dropped connection names a network error instead, with no SQLSTATE.

When PostgreSQL refused the migration for a cause outside it — the disk filled up, a statement timed out waiting on a busy table — fix the cause, set the record back to the migration before the failed one, and run `db migrate` again:

1. Find the version of the migration before the failed one. From the root of a checkout of the new release, this prints it first:

   ```bash
   ls db/migrations | grep '\.up\.sql$' | grep -B1 '^20261120093000_'
   ```

   The same list is under `db/migrations/` of the new tag on GitHub.

2. If the failed migration creates an index `CONCURRENTLY`, drop the invalid index it left, as the administrative login:

   ```sql
   DROP INDEX CONCURRENTLY IF EXISTS <index name>;
   ```

3. Set the record back, as the administrative login:

   ```sql
   UPDATE schema_migrations SET version = <previous version>, dirty = false;
   ```

4. Run `db migrate` again. It starts from the migration that failed; once it succeeds, carry on from [step 3](#3-bring-the-roles-up-to-date).

When the connection dropped, look first for the failed migration's changes in the database, reading its `.up.sql` file at the new tag. Since a migration runs as one transaction, either all of them are there or none is:

- **None is there**: the migration was rolled back. Follow the steps above.
- **All of them are there**: the migration was committed. Set the record to the failed migration itself rather than the one before, with `UPDATE schema_migrations SET version = <failed version>, dirty = false;`, and run `db migrate` again to carry on with the migrations after it.
- **You cannot tell**, as with a migration that only changes rows and leaves nothing to look for: go back to the release you ran, below. Running such a migration a second time could change the same rows twice.

### Go back to the release you ran

When the migration itself is at fault, or you cannot find the cause or tell whether it was applied, restore the backup and keep running the release you had. Restoring discards everything written after the backup, so if the processes kept running through the upgrade, the writes they made since are lost. Report the failure in an [issue](https://github.com/publira/publira/issues), with the log of `db migrate` and the output of `db version`.

1. Stop the processes: a database cannot be dropped while they hold connections to it.
2. Drop the database, and create it again empty, with the same owner and settings you first created it with.
3. Restore the backup into it:

   ```bash
   pg_restore --dbname="$PUBLIRA_DB_URL" publira-before-upgrade.dump
   ```

   The roles belong to the PostgreSQL server rather than to the database, so they survive the drop, and the backup carries their grants.

4. Start the processes of the release you ran.

A snapshot from a managed PostgreSQL is restored the way its provider describes, in place of the steps above.

## On the Docker Compose install

The [Docker Compose](./3-docker-compose.md) install runs every step above with `docker compose`. The new release's Compose file goes in a directory of its own, beside the one you run the install from now; once step 1 has made it, run each command from there. The project name is fixed, so `docker compose` reaches the same containers and volumes from either directory.

### 1. Download the new release

From the directory that holds the one you run the install from, with `<current version>` and `<new version>` the two releases' versions, their tags without the `v`:

```bash
curl -fsSLO https://github.com/publira/publira/releases/download/v<new version>/publira-deploy-<new version>.tar.gz
tar -xzf publira-deploy-<new version>.tar.gz
diff publira-deploy-<current version>/.env.example publira-deploy-<new version>/.env.example
cp -p publira-deploy-<current version>/.env publira-deploy-<new version>/.env
cd publira-deploy-<new version>
```

The diff shows every variable the new release added to the Compose file or stopped reading: add the new ones to `.env`. A required one left empty stops every `docker compose` command and names the variable. Then set `PUBLIRA_IMAGE_TAG` in `.env` to the new version, which the diff shows as well. `cp -p` keeps `.env` readable by you alone, and the copy left in the old directory still names the release you run, which is the way back if a migration fails.

When the release notes say the release removes a service from the Compose file, stop that service with `docker compose stop <service>` from the old directory, which still names it. The new Compose file does not, so it would keep running the release you ran, against the schema of the new one, until [step 5](#5-start-the-new-release) removes it.

An install run from a checkout fetches the new tag and checks it out in `infra/deploy/` instead, with `git diff <current tag> <new tag> -- .env.example` before the checkout in place of the `diff`. Its `.env` is not tracked, so it stays where it is, and the service a release removes is stopped before the checkout. To move such an install to the archive instead, take the steps above with its `infra/deploy/` in place of `publira-deploy-<current version>`.

### 2. Get the images

```bash
docker compose pull
docker compose pull publiractl
```

The first command pulls the images of every process the install runs, at the version you just set; the second pulls `publiractl`, which the first leaves out because it is never kept running. Nothing is built.

If your install runs images you build yourself, build the new release's from a checkout of its tag instead, with your changes carried onto it, and push them where `PUBLIRA_IMAGE_REGISTRY` points; images built on the host itself with `pnpm verify:docker:full` need no push.

### 3. Back up the database

If you decided to [stop the processes](#decide-whether-to-stop-the-processes-first), stop them first, naming `web-platform`, `email-renderer`, and `image-processor` too if you run them:

```bash
docker compose stop server web-storefront web-admin
```

Then take the backup:

```bash
docker compose exec -T postgres pg_dump -U postgres --format=custom publira > publira-before-upgrade.dump
```

`-T` keeps the dump from passing through a terminal, which would corrupt it.

### 4. Apply the migrations and bring the roles up to date

```bash
docker compose run --rm publiractl db migrate
docker compose run --rm publiractl db roles
```

If the release adds a role, pass its password the way you did at install, as `--<name>-password-file /run/secrets/<name>-db-password`, with the variable the `.env.example` diff showed set in `.env`.

### 5. Start the new release

```bash
docker compose up -d --remove-orphans
docker compose ps
```

`up -d` recreates every container whose image or settings changed, the proxy among them, since it now mounts the `Caddyfile` of the new directory, and `--remove-orphans` removes the container of any service the new release's Compose file no longer has. The certificates the proxy obtained stay in the `caddy-data` volume.

An install run from a checkout also runs `docker compose restart proxy` after `up -d`: the proxy mounts the `Caddyfile` as a single file, and `git checkout` replaces that file with a new one at the same path, so a proxy left running keeps reading the routing of the release you ran.

Then check the install as in [step 5](#5-check-the-install), running `db version` as `docker compose run --rm publiractl db version`. Once it passes, the old directory is no longer needed. Its `.env` holds every secret of the install, so delete the directory, or the `.env` in it, rather than leave a second copy on the host.

### When a migration fails on Compose

Run the SQL in [Run it again after fixing the cause](#run-it-again-after-fixing-the-cause) as the superuser through `psql` in the `postgres` container, one statement at a time:

```bash
docker compose exec postgres psql -U postgres -d publira -c "UPDATE schema_migrations SET version = <previous version>, dirty = false"
```

To go back to the release you ran instead:

```bash
docker compose stop server web-storefront web-admin
docker compose exec postgres psql -U postgres -d postgres -c 'DROP DATABASE publira' -c 'CREATE DATABASE publira'
docker compose exec -T postgres pg_restore -U postgres -d publira < publira-before-upgrade.dump
cd ../publira-deploy-<current version>
docker compose up -d --remove-orphans
```

The old directory's `.env` still names the release you ran, so `up -d` starts it again, the proxy on the old `Caddyfile`. An install run from a checkout runs `git checkout <current tag>` in place of the `cd`, sets `PUBLIRA_IMAGE_TAG` back to the release it ran, and runs `docker compose restart proxy` after `up -d`.

## Next steps

What each `db` command does, and every flag of `db roles`, is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#db), and the variables each process reads, in case the release notes name one, are in the [deployment reference](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables).
