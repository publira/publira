---
title: Backup and restore
description: What an install keeps and has to be backed up, how to take a backup that restores, and how to bring an install back on empty services.
published: 2026-10-06
updated: 2027-01-02
---

An install keeps its state in three places: the PostgreSQL database, the object store bucket, and the secret encryption keys, which only you hold. Restored without the others, each one is incomplete: rows name images the bucket does not have, the bucket holds images no row names, and the credentials in the database are sealed with keys nobody has. This page names what to back up and why, how to take a backup that restores into a working install, and how to bring an install back from it on empty services.

The steps are written for an install you run yourself, as [Installing](./2-installing.md) brings up. The install from the repository's Compose file runs the same steps with commands of its own, in [On the Docker Compose install](#on-the-docker-compose-install).

`publiractl` in the commands stands for the `publiractl` image of the release the install runs, as in [Installing](./2-installing.md#before-you-start), with the variables each command reads passed into it: `db` reads `PUBLIRA_DB_URL`, the connection of the administrative login; `storage` reads `PUBLIRA_PLATFORM_DB_URL`, and `search reindex` reads `PUBLIRA_CONTENT_STATS_DB_URL`, both with `PUBLIRA_SECRET_ENCRYPTION_KEYS` and `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`. CI takes a backup and restores it with these commands on every change to the schema, in [`scripts/backup-and-restore.sh`](https://github.com/publira/publira/blob/main/scripts/backup-and-restore.sh).

## What to back up

| What | What it holds | Back it up |
| --- | --- | --- |
| The PostgreSQL database | Everything the install stores, and the work it still has to do | Yes |
| The object store bucket | Every uploaded image, and the readers' data downloads | Yes, after the database |
| The secret encryption keys | The keys every stored credential and secret is sealed with | Yes, apart from the database |
| The other secrets | The role passwords, the signing keys, and the tokens the processes share | Keep them; each one can be replaced |
| Valkey | Caches and counters | No |
| The search engine's index | A copy of the catalog, when the search runs on OpenSearch or Elasticsearch | No; it is rebuilt from the database |

### The database

The database holds every tenant, every account, the catalog, every comment and purchase, and every setting, the platform's and each tenant's. It also holds the work the install has not done yet: the mail and push notifications still to be sent, and the job queue of `publira worker`, whose tables live beside Publira's own. It is the authority over the bucket: an image exists for Publira when a row names it.

### The bucket

The bucket holds three kinds of objects, each under a prefix of its own, and a row in the database names each object by its key:

- Under `tenants/`, every image staff upload — covers, episode pages, logos, creator portraits — each one as a set of objects, one per size and format.
- Under `image-masters/`, the masters the [image processing service](./2-installing.md#the-image-processing-service-with-image-processor) makes of the images in HDR or in a wide gamut.
- Under `data-exports/`, the copies of their data that readers asked to download, each kept until its download expires.

Publira keeps nothing else in the bucket.

### The secret encryption keys

`PUBLIRA_SECRET_ENCRYPTION_KEYS` and `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` are not stored anywhere in the install. The database holds every value sealed with them, the same values [`db reseal`](../3-operations/12-security/1-rotating-secrets.md#3-seal-the-stored-values-again) seals again when a key is rotated:

- The platform's SMTP password, the object store's secret key, the search engine's passwords, and the Web Push private key.
- Each tenant's own SMTP password, and its payment provider, App Store, Google Play, Firebase, Sign in with Apple, Microsoft sign-in, and inbound mail credentials.
- The signing secret of every webhook endpoint a tenant set up.
- The authenticator secret of everyone who turned on multi-factor authentication with an authenticator app: tenant staff, readers, and Platform Console operators.
- The token each Sign in with Apple link holds, which the install revokes with Apple when a reader deletes their account or removes the link.
- The Sign in with Apple codes and tokens carried by work still waiting for the worker.

A database restored without the keys has every row, but none of these can be read. The worker cannot send mail, the server cannot reach the bucket, and every tenant has to enter its credentials again. Every member of staff, reader, and operator who turned on multi-factor authentication with an authenticator app is refused at that step of the sign-in, until it is removed from their account. No webhook endpoint is sent anything until a Tenant admin rotates its signing secret, and no Sign in with Apple link is revoked with Apple when its reader leaves or removes it.

Keep every key the list holds, including one you rotated away from while a value is still sealed with it, and keep them apart from the database backups. A copy of the database together with the keys is every credential the install stores.

### What needs no backup

- **Valkey** holds the image conversion cache, the rate limit counters, and the web apps' cache. Every entry in it is either rebuilt from the database and the bucket or expires on its own, so an install starts on an empty Valkey without losing anything.
- **The search engine's index**, when the search runs on OpenSearch or Elasticsearch, is built from the database, and [rebuilt](#5-rebuild-the-search-index) after a restore.
- **The other secrets** can each be replaced. A role password is set again with `publiractl db roles`, and a new access token signing key or web app session key signs everyone out once. The cache revalidation token and the two service tokens only have to agree between the processes that share them. Keeping all of them in your secret store beside the encryption keys still saves you that work.
- **The images of the processes** are pulled again for the release you run, or rebuilt if you build your own. Write down which release that is with every backup: a database backup restores onto the schema of the release it was taken on.

## Take a backup

Stop `publira worker`, back up the database and then the bucket, and start the worker again. The keys do not change from one backup to the next: copy them to a safe place of their own when you generate or rotate one.

### 1. Stop the worker

Stop every `publira worker` replica before the database backup starts, and keep them stopped until the bucket copy has finished. The worker's purges of unused images and of readers' expired data downloads, and its erasure of each tenant an operator deleted, which deletes every object under that tenant's two prefixes, are the only things that delete objects from the bucket. With them stopped, nothing removes an object the database backup names before the copy reaches it. Do not run `publiractl job purge-orphan-images`, `publiractl job purge-data-exports`, or `publiractl job erase-tenants` during the backup either.

The rest of the install keeps serving. What the worker would have done meanwhile — mail, push notifications, cache revalidation, and publishing an episode whose scheduled time arrives — waits in the database and is done as soon as the worker starts again.

### 2. Back up the database

```bash
pg_dump --format=custom --file=publira.dump --dbname="$PUBLIRA_DB_URL"
publiractl db version > publira.version
```

`PUBLIRA_DB_URL` is the connection of the [administrative login](./2-installing.md#provision-the-services), and `pg_dump` has to be the major version of your PostgreSQL server or newer. It reads every table in one snapshot, so the backup is consistent while the processes keep serving, and holds what was committed when it started.

`db version` prints the schema version of the database, which is the release the backup restores onto. Keep `publira.version`, and the release's tag, with the backup.

A snapshot from a managed PostgreSQL does the same job. It is restored the way its provider describes, and carries the roles with it.

### 3. Back up the bucket

Copy every object in the bucket to storage somewhere else, with any S3 client that copies a whole bucket, such as `aws s3 sync` or `rclone copy`. Use a copy that never deletes from its destination, which neither of those does, and copy into the same destination every time, so that every database backup you keep, not only the newest, finds its objects there. With the AWS CLI, from the bucket `publira-images` into the directory `publira-bucket`:

```bash
aws s3 sync s3://publira-images publira-bucket
```

The order is what makes the two backups fit together. An upload writes the objects first and then the row that names them, and an object is never rewritten, so every object a row in the database backup names was already in the bucket when that backup started. With the worker stopped, none of them is deleted before the copy reaches it, so the bucket backup has every one of them.

That is also why the worker has to stay stopped until the copy ends. An image replaced after the database backup started still has its old objects named in that backup, but by no row in the running database. The orphan purge deletes objects no row names, so a purge running during the copy could delete them before the copy reaches them, and the restored row would name objects neither the bucket nor its backup has.

The bucket backup ends up holding more than the database backup names: every image uploaded while it ran, and every one replaced since the destination was first used. That costs space and nothing else. After a restore, the orphan purge deletes the objects no restored row names.

Copied the other way round, the bucket backup misses every image uploaded between the two backups, and the rows the database backup restores for them name objects that are not there. Those images show as broken on the site and in the console.

### 4. Start the worker

Start every replica you stopped. It sends what waited while it was stopped, and publishes every episode whose scheduled time passed in the meantime.

## Restore into an empty install

Restore onto the release the backup was taken on, with that release's `publiractl` image. To run a newer release, restore first and then [upgrade](./8-upgrading.md).

Provision the services as [Installing](./2-installing.md#provision-the-services) describes: a PostgreSQL server of the same major version or newer, with an empty database, an empty bucket, and an empty Valkey. Do not run `db migrate`: the backup brings the schema with it.

### 1. Restore the database

```bash
pg_restore --list publira.dump | grep -v ' POLICY public [^ ]* publira_rls_bypass ' > publira.list
pg_restore --no-owner --no-acl --single-transaction --use-list=publira.list --dbname="$PUBLIRA_DB_URL" publira.dump
```

`--single-transaction` restores everything or nothing. A restore that stops halfway leaves the database empty rather than missing the tables that came after the failure, which matters once the worker starts: it deletes from the bucket every object no row names.

`--no-owner` and `--no-acl` leave out the grants to the six roles, and the ownership of the job queue's tables by `publira_outbox`, and the list leaves out the policies named `publira_rls_bypass`, which let the roles that work across tenants read every tenant's rows. Roles belong to the PostgreSQL server rather than to the database, so a new server does not have them yet, and every statement that names one would fail. Without them, every object is the administrative login's, and the next step puts the grants and the policies back.

### 2. Create the roles

```bash
publiractl db roles \
  --public-password-file /run/secrets/publira-public-db-password \
  --admin-password-file /run/secrets/publira-admin-db-password \
  --platform-password-file /run/secrets/publira-platform-db-password \
  --outbox-password-file /run/secrets/publira-outbox-db-password \
  --ticker-password-file /run/secrets/publira-ticker-db-password \
  --content-stats-password-file /run/secrets/publira-content-stats-db-password
```

It is the command [Create the roles](./2-installing.md#2-create-the-roles) runs at install, reading each password from a file the container has mounted at `/run/secrets`, and it does the same here: it creates the six roles and grants them what the release defines, gives `publira_outbox` the job queue's tables and keeps every other role away from them, and sets every password. With the passwords the install ran with, the processes' connection URLs keep working; with new ones, update the URLs.

### 3. Restore the bucket

Copy every object from the bucket backup into the new bucket, under the same keys. With the AWS CLI, from the directory the backup copied into:

```bash
aws s3 sync publira-bucket s3://publira-images
```

If the bucket has the name, the address, and the credential the install had, nothing else changes. Otherwise save the new bucket, as `setup` saved the old one, and test it:

```bash
publiractl storage set --bucket <bucket> --region <region> --access-key-id <access key>
```

A flag left out keeps the restored value, so name what differs: add `--endpoint` and `--force-path-style` for a store other than Amazon S3, or give `--endpoint ""` to go back to Amazon S3. Every flag of `storage set` is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#storage).

### 4. Start the processes

Start `publira server`, `publira worker`, `web-storefront`, and `web-admin`, and `web-platform`, `email-renderer`, and `image-processor` if you run them, with the encryption keys the install ran with. The other secrets may be the ones you kept or new ones, set as [Generate the secrets](./2-installing.md#generate-the-secrets) describes.

Start them on an empty Valkey. A Valkey that served the install before the restore holds pages and images cached from data the restore took back, and the web apps would keep serving them until each entry expires. If it serves nothing else, empty it with `FLUSHALL`.

### 5. Rebuild the search index

When the search runs on OpenSearch or Elasticsearch, rebuild the index from the restored database:

```bash
publiractl search reindex
```

An index that survived the restore still finds what was published after the backup, and links to series the restored database no longer has; an index that was lost leaves the search empty. On the default search, which is the database itself, there is nothing to rebuild.

### What the worker catches up on

`publira worker` treats the restored database like one it was away from since the backup was taken, and catches up as soon as it starts:

- **Mail and notifications.** Everything that was waiting to be sent when the backup was taken is sent, push notifications and cache revalidations included. Some of it went out after the backup, before the install was lost, so some readers and staff receive a mail a second time.
- **Scheduled work.** Every episode whose scheduled time passed since the backup is published, the cached pages catch up with every free window that opened or closed, and pinned announcements whose time ran out are unpinned.
- **The daily rebuilds.** The reading statistics, rankings, and recommendations are rebuilt for every day since the backup, from the reading activity the backup holds.
- **The orphan purge.** The first purge deletes the objects no restored row names once they are a day old: the images uploaded after the backup was taken.

### What a restore does not bring back

Everything written after the backup was taken: accounts readers created, comments, uploads, settings, and purchases. A payment provider, the App Store, or Google Play has already charged for a purchase made in that time, and the install no longer records it, so the buyer can no longer open the episode. Look for them in each provider's records, from the time of the backup to the time the install was lost.

## Verify a restore

- `db version` reports the version you kept with the backup in `publira.version`, and no dirty state:

  ```bash
  publiractl db version
  ```

- Every process answers `GET /readyz` as ready. `publira server` and `publira worker` report one check per database login, so a role whose password does not match its connection URL is named there.
- `storage test` passes. It reaches the bucket with the secret key the database holds sealed, so it also proves that the encryption keys are the right ones:

  ```bash
  publiractl storage test
  ```

- The tenant console signs you in, and the tenant's site opens with its images: a series' cover, and the pages of an episode uploaded shortly before the backup.

A backup that has never been restored is a hope rather than a backup. Restore one onto spare services from time to time, and go through this list on it.

## On the Docker Compose install

The [Docker Compose](./3-docker-compose.md) install keeps the database in the `publira-deploy_postgres-data` volume, the bucket in `publira-deploy_rustfs-data`, and the encryption keys and every other secret in `.env`. Run each command from the directory the install runs from: the one its release's archive extracted to, or `infra/deploy/` in a checkout.

### Take a backup

```bash
docker compose stop server
docker compose exec -T postgres pg_dump -U postgres --format=custom publira > publira.dump
docker compose run --rm -T publiractl db version > publira.version
docker compose stop rustfs
docker compose run --rm --no-deps -T --entrypoint tar rustfs -czf - -C /data . > publira-bucket.tar.gz
docker compose start rustfs server
```

The worker is stopped for the reason in [Stop the worker](#1-stop-the-worker). It runs inside `server`, so the API stops with it, and the tenant sites and consoles do not answer until `server` starts again. `-T` keeps the output from passing through a terminal, which would corrupt it.

The bucket is backed up as the files RustFS keeps in its volume, rather than object by object, since the RustFS image carries no S3 client. RustFS has to be stopped while they are copied, or the archive could hold an object it was halfway through writing. The Compose file pins the RustFS image, so the Compose file of the same release restores the archive with the same RustFS.

Copy `publira.dump`, `publira.version`, and `publira-bucket.tar.gz` off the host, and keep the copy of `.env` you made at install somewhere other than both the host and those files.

### Restore

On a host with the Compose file of the release of the backup, extracted from that release's archive as [Download the Compose file](./3-docker-compose.md#download-the-compose-file) describes, put `.env` back beside `compose.yaml`, then:

```bash
docker compose up -d --wait postgres
docker compose exec -T postgres sh -c 'cat > /tmp/publira.dump' < publira.dump
docker compose exec -T postgres sh -c "pg_restore --list /tmp/publira.dump | grep -v ' POLICY public [^ ]* publira_rls_bypass ' > /tmp/publira.list"
docker compose exec -T postgres pg_restore -U postgres -d publira --no-owner --no-acl --single-transaction --use-list=/tmp/publira.list /tmp/publira.dump
docker compose exec -T postgres rm /tmp/publira.dump /tmp/publira.list
docker compose run --rm publiractl db roles \
  --public-password-file /run/secrets/public-db-password \
  --admin-password-file /run/secrets/admin-db-password \
  --platform-password-file /run/secrets/platform-db-password \
  --outbox-password-file /run/secrets/outbox-db-password \
  --ticker-password-file /run/secrets/ticker-db-password \
  --content-stats-password-file /run/secrets/content-stats-db-password
docker compose run --rm --no-deps -T --entrypoint tar rustfs -xzf - -C /data < publira-bucket.tar.gz
docker compose up -d
```

PostgreSQL creates the `publira` database empty on its first start, and the restore fills it. The archive is copied into the container so that `pg_restore` can leave out the `publira_rls_bypass` policies, as in [Restore the database](#1-restore-the-database), and `db roles` puts them back. The archive goes into the RustFS volume before RustFS first starts, with the bucket and every object in it. Valkey keeps nothing, so it starts empty.

The commands expect a host where the install's two volumes do not exist yet. To restore over an install that is still on the host, remove it and its volumes first, with `docker compose down -v`. That deletes every row and every image it holds, so run it only with the backup at hand.

Then verify the restore as in [Verify a restore](#verify-a-restore), running `publiractl` as `docker compose run --rm publiractl db version` and `docker compose run --rm publiractl storage test`, and compare the version with `publira.version`.

## Next steps

What `db roles`, `storage`, and `search reindex` do, and every flag they take, is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md). Taking the upgrade further after a restore onto an older release is in [Upgrading](./8-upgrading.md).
