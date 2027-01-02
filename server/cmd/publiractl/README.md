# publiractl

The command that operates a Publira install. It connects to PostgreSQL directly rather than through ConnectRPC, so it works on a deployment that serves no platform API. The first argument names a group of commands, or a command of its own: `db` applies the database migrations, creates the login roles every process connects as, reports the schema version, seals every stored secret again with the primary encryption key, and derives again the hint stored beside each saved credential, `env` writes the `.env` of a deployment with every secret generated, `job` is the manual interface to the maintenance jobs, whose second argument names the job, `setup` brings an install from an empty database to a tenant an administrator signs in to, `operator` recovers a Platform Console operator's account where no operator can sign in, `outbox` lists the outbox events the worker gave up on and returns them to its queue, `platform` saves the platform's default locale, the time zone new tenants start on, and the currency a tenant with no payment settings sells in, `policy` changes the platform's security policy and the community limit defaults, `retention` changes how long expiring records are kept where a tenant has set nothing, `search` saves, tests, and rebuilds the engine the catalog search runs on, `smtp` saves and tests the SMTP settings the platform's mail is sent with, `storage` saves and tests the object store every process keeps images in, `tenant` creates and manages a tenant, its members, and its administrators in place of the Platform Console, and `webpush` turns on the browser notifications the platform signs with its VAPID key pair.

```bash
pnpm build:server
./server/bin/publiractl db migrate
./server/bin/publiractl job aggregate-content-stats
./server/bin/publiractl tenant create --name "Example Comics" --domain comics.example.com --default-locale en
```

Every group dispatches the same way. Without a command, with one that is not listed, with a flag the command does not declare, or with any argument after a command that declares no flags, as `db migrate`, `db version`, and every job, the binary prints the usage of the level it stopped at to stderr and exits `2`. `--help` after a command prints that command's usage and exits `0`, and a command that runs and fails exits `1`. A flag value the command cannot read, such as a `--port` that is not a whole number or a file or a variable that does not exist, exits `1` too, and the message names the flag. A usage error on the same command line is reported first and exits `2`. `SIGINT` or `SIGTERM` stops a running command through its usual cleanup, `db migrate` once the migration it is applying has finished, the terminal left as it was found when it came at a masked prompt, and the command exits `130` or `143`, as a shell reports a process the signal killed; a second signal kills it outright. `db migrate`, `db version`, and every job log to stdout; every other command prints its result to stdout and logs to stderr. Every command logs in the format `PUBLIRA_LOG_FORMAT` names and from the level `PUBLIRA_LOG_LEVEL` names, as [`publira server`](../publira/README.md#main-environment-variables) does and with the same refusal of a value neither knows, except that `setup` starts from `warn` and writes none of its audit lines, which would only interleave with its prompts.

A secret — a password or a secret access key — is never taken as an argument, where `ps` and the shell history would show it. A command that stores one reads it from a masked prompt, or from one of three flags named after it: `--<name>-file <file>` reads a file, `--<name>-stdin` reads the whole of stdin, which carries one secret per invocation, and `--<name>-env <VARIABLE>` reads the named environment variable, with only the variable's name on the command line. One line break ending the value is dropped. Giving one secret through more than one of its flags is a usage error that exits `2` with nothing written. A variable that is unset or empty is refused as any other value the command cannot read is, with `1`, and the message names the variable, never its value.

`--<name>-file` is the way to give a secret wherever the platform can mount one as a file, as Kubernetes and Docker do under `/run/secrets/`; `--<name>-env` is for a platform that sets secrets only as environment variables, such as Amazon ECS. [Handing a secret over as a file](../../../docs/en/3-operations/12-security/index.md#handing-a-secret-over-as-a-file) says why.

The secrets `publiractl` reads from its environment rather than stores — every `PUBLIRA_*_DB_URL` and `PUBLIRA_CONTENT_STATS_DB_REPLICA_URL`, `PUBLIRA_SECRET_ENCRYPTION_KEYS`, and `PUBLIRA_REDIS_URL` — are read from a file wherever the same name with `_FILE` added is set, as [`publira server` reads them](../publira/README.md#secrets-given-as-files): `PUBLIRA_DB_URL_FILE=/run/secrets/db-url` in place of `PUBLIRA_DB_URL`. Setting both forms of one, or naming a file that cannot be read, stops the command before it connects, and the message names the variable, never its value.

The container image carries the same binary, with the command passed as container arguments:

```bash
pnpm build:docker:publiractl
docker run --rm -e PUBLIRA_DB_URL publira/publiractl:local db migrate
docker run --rm publira/publiractl:local job purge-content-events
```

## db

Applies `db/migrations/` to a database, creates the PostgreSQL login roles every process connects as, reports what the database holds, and moves every stored secret onto the primary encryption key, so a deployment brings its schema and its roles forward with the image it runs rather than with a separately installed golang-migrate CLI, `psql`, or a checkout of this repository.

| Command | What it does |
| --- | --- |
| `db migrate` | Applies every pending migration and exits zero, also when there is nothing to apply. The structured log records the version it started from and the version it ended at. A dirty database is refused before anything runs |
| `db roles` | Applies `db/seeds/baseline/` — the same files `PUBLIRA_DB_SEED=prod pnpm seed:db` applies with `psql` — in one transaction: the six login roles and `publira_rls_bypass`, their grants, the `publira_rls_bypass` policy on every table under row-level security, which lets the roles that work across tenants read every tenant's rows, and the transfer of River's objects to `publira_outbox`. Then it sets the passwords it is given, and prints what it did to each login role |
| `db version` | Prints the version `schema_migrations` records (`0` for a database no migration has touched) and whether it is dirty |
| `db reseal` | Opens every sealed value the database holds with the configured encryption keys, seals each one a key other than the primary sealed again with the primary key, and prints, per key ID a value names, how many it sealed again, how many the primary key sealed already, and how many no configured key opens. A value stored without being sealed is sealed too, and counted on a line of its own, `(not sealed)`. `--dry-run` opens and counts the same values and writes nothing |
| `db rehint` | Opens every saved credential that the console shows a hint of — the payment, in-app purchase, inbound email, Sign in with Apple, and Sign in with Microsoft credentials, the client secrets of the tenant consoles' and the Platform Console's sign-in providers, and the webhook signing secrets — derives its hint the way a save derives it now, writes the hints that differ, and prints, per table, how many it wrote, how many were current, and how many it left as they are because no configured key opens the credential. `--dry-run` opens and counts the same values and writes nothing |

`db roles` takes one password per login role, named after the role without its `publira_` prefix: `--public-password-*`, `--admin-password-*`, `--platform-password-*`, `--outbox-password-*`, `--ticker-password-*`, and `--content-stats-password-*`. Each is read from a file with its `-file` flag, from stdin with its `-stdin` flag (one per invocation), from a masked prompt, or, where the platform sets secrets only as environment variables, from one with its `-env` flag, and is sent to the server as a SCRAM-SHA-256 verifier rather than as the password. A role that does not exist yet needs its password: on a terminal it is asked for, and anywhere else the command exits `2` naming the flag, with nothing created. A role that exists keeps its password unless one is given, so running the command again changes nothing but the passwords it was given, and rotating a password is the same command with that one flag:

```bash
publiractl db roles --admin-password-file /run/secrets/publira-admin-db-password
```

`db reseal` finds the sealed values by convention: every column named `*_encrypted`, text or jsonb, where each string is a sealed value, and `outbox_events.payload`, where only the members named `*_encrypted` hold one, since the rest of a payload is text a reader or a tenant wrote. A value in a `v1` envelope, stored by a release before `v0.9.1`, is sealed again as `v2` whichever key sealed it, and no other command and no process opens one. A value in no envelope, which nothing else opens either, is sealed and logged with its column and row. Once a run leaves no value as it is, it records in `secret_seal_state` that the install stores neither, and a later run counts one that turns up as unreadable. The plaintext does not change, so nobody is signed out, and it runs while the install serves. Each such column is also listed in `secretreseal` with what its values are sealed for, and the command refuses a column that is not before it writes anything. A value no configured key opens is left as it is and logged with its column, row, and key ID, and so is a sealed member of an outbox event the command knows no binding for, such as one a newer release queued; the command exits `1` once every other value has moved.

```bash
publiractl db reseal --dry-run
publiractl db reseal
```

`db rehint` changes no credential, and it runs while the install serves, a batch of rows locked at a time, as `db reseal` does. A hint it cannot derive is left as it is and logged with its table and row, and the command exits `1` once every other hint is written.

```bash
publiractl db rehint --dry-run
publiractl db rehint
```

### Order of first use

An install goes from an empty database to serving in this order, every step from the publiractl image:

1. `db migrate` on the connection that owns the database creates the schema.
2. `db roles` on the same connection creates the roles with their passwords. It grants on the tables the migrations created, so it runs after them — also on every release, right after `db migrate`, since a table a migration creates reaches no role until `db roles` runs again.
3. Every process starts with its `PUBLIRA_*_DB_URL` set to its role and the password given above: the Database users table in [`server/README.md`](../../README.md#database-users) names which.
4. [`setup`](#setup) saves what the install needs to serve its first tenant, on the `publira_platform` connection.

Given `PUBLIRA_DB_URL` as well, `setup` runs steps 1 and 2 itself before its own, so an install that brings its processes up after `setup` has run, as the Compose file does, needs no other command.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl db version
```

Environment variables:

- `PUBLIRA_DB_URL`: the connection that owns the database and the schema, and may create roles. A superuser does, and so does a role with `CREATEROLE` that owns the database, which is what a managed PostgreSQL such as Cloud SQL gives its customer in place of a superuser: no `db` command needs `SUPERUSER` or `BYPASSRLS`. `db reseal` and `db rehint` write tables no login role reaches all of, which their owner does. Required: unlike the `job` group, the `db` group connects with no other variable and never falls back to the development URL, so an unset variable fails before connecting.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` and `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: the keys `db reseal` and `db rehint` open values with and the one `db reseal` seals them with, the same ones `publira server` and `publira worker` run with. Required by `db reseal` and `db rehint` alone.
- `PUBLIRA_DB_MIGRATIONS_DIR`: the directory the migrations are read from. Defaults to `migrations` beside the binary, which is `/app/migrations` in the image, and when that does not exist, to the `db/migrations` of the checkout the command runs in, which is what `go run` uses.

`db roles` reads the role definitions the same way, from `roles` beside the binary (`/app/roles` in the image), else from the `db/seeds/baseline` of the checkout.

River's own tables (`river_job`, `river_leader`, `river_migration`) are not in `db/migrations/`: the [worker](../publira/README.md#publira-worker) applies them with `rivermigrate` when it starts, and `db migrate` leaves them alone.

## env

Writes the `.env` a deployment reads its secrets from, such as the one [`infra/deploy/compose.yaml`](../../../infra/deploy/compose.yaml) reads, so an install starts from values no other install shares rather than from ones typed by hand. It connects to nothing and reads no variable, so it runs on a host that has nothing else yet.

| Command | What it does |
| --- | --- |
| `env generate` | Copies `--template` (`.env.example` unless given) to `--output` (`.env` unless given), with every secret it lists set to a generated value and every other line as the template has it, and prints how many secrets it generated, never their values. The file is created readable by its owner alone (`0600`), and a file already at `--output` is refused rather than written over, since it may hold the keys an install's data is sealed with. A template that sets none of the secrets is refused |

The secrets are the ones `deployenv.Secrets` (`internal/deployenv`) lists, each in the shape the processes read it in:

| Shape | Variables |
| --- | --- |
| 32 random bytes as hex, which a connection URL carries unescaped | `PUBLIRA_POSTGRES_PASSWORD`, the six `PUBLIRA_*_DB_PASSWORD`s, `PUBLIRA_REVALIDATE_TOKEN`, `PUBLIRA_RUSTFS_ACCESS_KEY`, `PUBLIRA_RUSTFS_SECRET_KEY` |
| 32 random bytes as base64 | `PUBLIRA_AUTH_JWT_SECRET`, `PUBLIRA_WEB_STOREFRONT_AUTH_SECRET`, `PUBLIRA_WEB_ADMIN_AUTH_SECRET`, `PUBLIRA_WEB_PLATFORM_AUTH_SECRET`, `PUBLIRA_WEB_SERVICE_TOKEN`, `PUBLIRA_PLATFORM_SERVICE_TOKEN` |
| One encryption key, `k1:` and 32 random bytes as base64, and `k1` as the primary | `PUBLIRA_SECRET_ENCRYPTION_KEYS`, `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` |

`pnpm check:deploy` fails when `infra/deploy/.env.example` gains a secret the list does not hold. The image runs it as well, with the working directory mounted and the host user's IDs, so the file it writes is the operator's:

```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/work -w /work ghcr.io/publira/publiractl:<version> env generate
go -C server run ./cmd/publiractl env generate --template "$PWD/infra/deploy/.env.example" --output "$PWD/infra/deploy/.env"
```

## setup

Brings an install from an empty database to a tenant site and a tenant console an administrator can sign in to, in one run. It holds no logic of its own: each step saves through the package the step's own command uses, and files the same audit entries under the `system` actor.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl setup
```

| Step | Required | What it saves | The command that saves it alone |
| --- | --- | --- | --- |
| Database schema | with `PUBLIRA_DB_URL` | Every pending migration | `db migrate` |
| Database roles | with `PUBLIRA_DB_URL` | The login roles and their grants, with the passwords the `--db-*-password-*` flags give | `db roles` |
| Platform defaults | yes | The default locale, the time zone new tenants start on (`UTC` unless given), and the currency a tenant with no payment settings sells in (`USD` unless given) | `platform set` |
| Object store | yes | The bucket and how to reach it, after a connection test it has to pass; a store that fails the test is not saved. With `--create-bucket`, the bucket is [created](#creating-the-bucket) first when it does not exist | `storage set`, `storage test` |
| Search | no | The catalog search engine, `sql` unless one is given, after a connection test an engine with an index has to pass; the worker builds that index once it is saved | `search set`, `search test` |
| SMTP | yes | The SMTP settings, then a test message when an address is given for one; without a username no password is read, and the worker sends without authenticating | `smtp set`, `smtp test` |
| Web Push | no | The subject, generating the VAPID key pair | `webpush init` |
| Tenant | yes | A tenant on the platform's time zone and locale unless given | `tenant create` |
| First administrator | yes | A console account with the `tenant_admin` role and no mail sent, its password typed twice or generated | `tenant admin create` |

On a terminal it asks for every value no flag gives, offering what is saved as the default. `--non-interactive`, or a stdin that is not a terminal, asks nothing and exits `2` naming the first required value that no flag gives and nothing saved holds, so the same command runs from a CI job or an init container:

```bash
publiractl setup --non-interactive \
  --default-locale en \
  --bucket publira-images --region ap-northeast-1 \
  --access-key-id "$AWS_ACCESS_KEY_ID" --secret-access-key-file /run/secrets/aws-secret-access-key \
  --host smtp.example.com --port 587 --encryption starttls --username mailer \
  --from-address no-reply@example.com --smtp-password-file /run/secrets/smtp-password \
  --tenant-name "Example Comics" --domain comics.example.com \
  --admin-email owner@comics.example.com --admin-name Owner --generate-admin-password
```

Every flag is spelled as the command that saves the value spells it, except where two steps' commands spell one alike: every role password, as `--db-public-password-file` for the `--public-password-file` of `db roles`, `--tenant-name`, `--tenant-default-locale`, `--tenant-timezone`, `--search-username`, `--search-password-file`, `--search-password-stdin`, and `--search-password-env`, `--smtp-password-file`, `--smtp-password-stdin`, and `--smtp-password-env`, `--smtp-test-to`, and every flag of the first administrator (`--admin-email`, `--admin-name`, `--admin-password-file`, `--admin-password-stdin`, `--admin-password-env`, `--generate-admin-password`). `publiractl setup -h` lists them all.

Each step whose row is already saved, and whose flags are not given, is kept without a question: a tenant whose domain exists, and an administrator whose email exists or a tenant that already has an active one, are reported and not created again. An `--admin-email` that belongs to a user of the tenant without the `tenant_admin` role, or to a suspended one, is refused rather than kept. A run that stopped halfway is therefore finished by running it again, which asks only for the steps still missing, and a run on a finished install changes no row, sends no test message, and runs no connection test. The SMTP settings are saved before the test message, so a run stopped by a refused one keeps them on the next run without sending another: send it with `smtp test`, after an `smtp set` if a setting was wrong, before running `setup` again.

What each step did goes to stderr as it happens, and the summary to stdout: every step's outcome, the tenant site URL, the tenant console URL, and a generated password, which is shown there and nowhere else. An administrator is committed only once that summary has been written, and a commit that then fails says on stderr whether it was created, as `tenant admin create` does.

Environment variables:

- `PUBLIRA_DB_URL`: the connection that owns the database, which [The database steps](#the-database-steps) run on. Optional: unset, `setup` starts on a database something else migrated.
- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: encrypt the SMTP password, the secret access key or the service account key, and the search engine's password. Required: set the values the servers run with.
- `PUBLIRA_TENANT_URL_SCHEME`: the scheme of the tenant site and console URLs the summary prints. A value no URL can be built on stops the run before anything is saved. Set the value the servers run with.

### The database steps

With `PUBLIRA_DB_URL` set, `setup` runs `db migrate` and then `db roles` on that connection before anything connects as `publira_platform`, which `db roles` creates. Each role's password comes from its `--db-<role>-password-file`, `--db-<role>-password-stdin`, or `--db-<role>-password-env`, named after the role as `db roles` names it, with `db-` in front: `--db-public-password-file`, `--db-admin-password-file`, `--db-platform-password-file`, `--db-outbox-password-file`, `--db-ticker-password-file`, and `--db-content-stats-password-file`. A role that does not exist yet and has no flag is asked for at a masked prompt, or, with no terminal to ask on, stops the run with exit `2` before any migration is applied. A role that exists keeps its password unless its flag is given, and one that is given is set again, so a run on a finished install migrates nothing, creates nothing, and sets only the passwords it is handed.

Without `PUBLIRA_DB_URL` both steps are left to the install, which runs `db migrate` and `db roles` as jobs of their own, and a `--db-*-password-*` flag is refused.

### Creating the bucket

`--create-bucket` creates the S3 bucket the Object store step names when the store answers that it does not exist, with the same credential the connection test signs with and in the `--region` given, and only then runs the test. A bucket that exists, or one the store will not say exists, is left to the test to judge, so a run on a finished install creates nothing. A store that refuses to create it stops the run with the store's error code, such as `BucketAlreadyExists` for a name another account holds, and nothing saved. Without the flag a missing bucket fails the test, as `storage test` does. With `--backend gcs` the flag is refused: where Google keeps a bucket is chosen when it is created, and that choice is left to the operator.

## operator

Recovers the sign-in to the Platform Console where no operator can sign in to do it. The Platform Console has no equivalent of `operator reset-mfa`: `PlatformAuthService.DisableMfa` and `DeletePasskey` remove only the signed-in operator's own factors, and ask for proof of one of them.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl operator reset-mfa --email operator@example.com
```

| Command | RPC | What it does |
| --- | --- | --- |
| `operator enable-password-sign-in` | `UpdatePlatformSignInSettings` | Turns the password sign-in to the Platform Console back on after a Super admin turned it off, for an install whose Google or Microsoft can no longer sign anyone in. The registered clients stay. Where it is on already, it says so and changes nothing |
| `operator reset-mfa` | — | Removes the authenticator, confirmed or only started, every passkey, every recovery code, and the count of refused attempts of an operator named by `--user` (public ID) or `--email`, so they sign in with their password alone; refused for an operator with neither an authenticator nor a passkey. Any operator may be named, a suspended one too |
| `operator unlock-sign-in` | — | Lifts the [sign-in limit](#unlocking-a-sign-in) of the address `--email` on the Platform Console |

`operator enable-password-sign-in` files `platform_password_sign_in_enabled` and `operator reset-mfa` files `operator_mfa_reset` in `platform_audit_logs`, both under the `system` actor. A refused value names its flag on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_REDIS_URL`: the Redis the servers keep their sign-in counts in, for `operator unlock-sign-in`.

### Unlocking a sign-in

`operator unlock-sign-in` and `tenant member unlock-sign-in` start every sign-in allowance of one address afresh, at every origin and on every device, and leave every other address's alone. They are for an owner the address's shared allowance refuses while they sign in from a device that has not signed in to the address before: one that has keeps an allowance of its own that strangers cannot spend. The address is taken as it is typed to sign in, and nothing looks it up, because the limit counts an address whether or not an account holds it.

The lift reaches the servers through the counters they share, so it needs `PUBLIRA_REDIS_URL` set to the Redis they use. An install without one keeps each server's counts in that server's memory, where no other process reaches them; the command then exits `1` and changes nothing, and restarting `publira server` clears them. Neither command files an audit entry.

## outbox

Lists the outbox events [`publira worker`](../publira/README.md#publira-worker) gave up on, and returns them to its queue once whatever failed them is fixed. The worker never revives a `dead` event on its own, so after an outage that outlasted an event's retry budget — an SMTP server, a store's API — this is what sends the mail or settles the purchase it held.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl outbox list
go -C server run ./cmd/publiractl outbox list --type contact_message_reply_email --tenant comics.example.com
go -C server run ./cmd/publiractl outbox requeue --event 0199b5f0-1c2e-7c41-9a8e-3f5d2a6b7c80
go -C server run ./cmd/publiractl outbox requeue --type purchase_receipt
```

| Command | What it does |
| --- | --- |
| `outbox list` | Prints the dead events, newest first, with the tenant each belongs to (`-` for a platform event), the attempts it spent, when it was written and when it died, and the start of its last error. `--limit` caps how many, 100 when left out |
| `outbox requeue` | Returns the dead events its flags name to `pending`, each due at once and with its attempts set back to `0`, so it starts on the whole retry budget again, and prints each one it requeued. It refuses to run with no flag; `--all` requeues every dead event, and is refused beside another flag |

Both take the same flags, which combine: `--event` names one event by its ID, `--type` every event of an `event_type`, and `--tenant` every event of a tenant, by public ID or domain.

Two kinds of event stay dead, and `outbox requeue` skips them. The auth mail, the form requests, the sign-up attempt notice, and the account deleted notice — the `*_password_reset_*`, `*_email_change_confirmation_email`, `*_email_verification_*`, `reader_signup_request`, `reader_signup_attempt_notice_email`, `reader_account_deleted_notice_email`, and `tenant_admin_invitation_email` types — dropped the token, the form's contents, or the deleted account's address from their payload when they died, so there is nothing left to send: the reader asks for a new mail, an invitation is resent, and nobody is left to ask for the notice of a deleted account. A `webhook_delivery` is resent by a Tenant admin from the console instead, which keeps the delivery's record of its attempts. `--event` naming either kind, an event that is not dead, or no event exits `1` saying which.

[`job purge-outbox-events`](#purge-outbox-events) deletes a dead event 30 days after it died, but for the episode announcements it keeps, and neither command finds it after that.

A requeued event of a suspended tenant's mail or push is dropped by the worker rather than sent, as any other is. The commands file nothing in `platform_audit_logs`.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection, which reads and writes the outbox across every tenant. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.

## platform

Saves the platform's default locale, which the Platform Console displays in, the default time zone every new tenant starts on, and the default currency a tenant with no payment settings sells in. It does what `PlatformSettingsService` does from the Platform Console, through the same implementation, `internal/platformconfig`.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl platform set --default-locale en --default-timezone Asia/Tokyo
go -C server run ./cmd/publiractl platform show
```

| Command | RPC | What it does |
| --- | --- | --- |
| `platform set` | `UpdatePlatformSettings` | Saves `--default-locale`, `--default-timezone`, and `--default-currency`, an ISO 4217 code that names a currency (`XXX`, `XTS`, the precious metals, units of account such as `XDR`, and the funds are refused), keeping the stored value of a flag left out. With nothing saved, `--default-locale` is required, the time zone is `UTC`, and the currency `USD` unless given. A currency change is refused while a tenant that has saved no payment settings has a purchase. Saving what is already saved changes nothing and files nothing |
| `platform show` | `GetPlatformSettings` | Prints the saved defaults |

A tenant keeps the time zone it was created on; changing the default moves only the tenants created afterwards.

`platform set` files `platform_settings_updated` in `platform_audit_logs` under the `system` actor. A refused value names its flag on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.

## policy

Changes the platform policy: the tenant-admin and platform-operator MFA requirements, whether tenants may issue coins, the step-up password limit, the sign-in limits, the in-app purchase confirmation limit, the mail limits, the anonymous read limits, the community limits every tenant starts from and may loosen up to, and where the list of disposable email domains is read from. It does what `PlatformPolicyService` does from the Platform Console, through the same implementation, `internal/platformpolicy`. An install that saves no policy runs on the built-in defaults, so this is for an install that wants a value other than one of them.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl policy set --mfa-required-for-tenant-admin --comment-post-per-minute 5
go -C server run ./cmd/publiractl policy show
```

| Command | RPC | What it does |
| --- | --- | --- |
| `policy set` | `UpdatePlatformPolicy` | Saves the values its flags give over the saved policy, or over the built-in defaults when none is saved, and keeps every other value. It refuses to run with no flag. Saving what is already saved changes nothing and files nothing |
| `policy show` | `GetPlatformPolicy` | Prints the saved policy with its revision, or the built-in defaults, marked as such, when none is saved |

`policy set` takes one flag per field of `PlatformPolicy`. A limit's default is given as its shorter window's value, then its daily one:

| Flag | What it sets | Built-in default |
| --- | --- | --- |
| `--mfa-required-for-tenant-admin` | Refuses a tenant administrator with no authenticator a session on a password alone. `=false` stops refusing | Off |
| `--mfa-required-for-platform-operator` | Holds a Platform Console operator with neither an authenticator nor a passkey at enrollment instead of giving it a session on a password alone, whatever its role. `=false` stops holding | Off |
| `--tenant-coins-allowed` | Lets tenants issue coins that readers buy in advance and spend on episodes. `=false` stops every tenant's coins from being sold or spent and keeps every balance | Off |
| `--password-verification-per-minute`, `--password-verification-per-day` | How often one account's password may be verified by the RPCs that ask for it on top of the session, and the site's multi-factor authentication RPCs may write its authenticator or check a code | 5, 50 |
| `--store-purchase-confirmation-per-minute`, `--store-purchase-confirmation-per-day` | How many store transactions one reader may hand the server to verify | 10, 100 |
| `--wait-free-ticket-use-per-minute`, `--wait-free-ticket-use-per-day` | How many times one reader may ask to spend a wait-for-free ticket | 10, 100 |
| `--legal-page-agreement-per-minute`, `--legal-page-agreement-per-day` | How many times one reader may send an agreement to the tenant's terms and privacy policy | 10, 50 |
| `--identity-link-per-minute`, `--identity-link-per-day` | How many times one reader may ask to link an Apple, Google, or Microsoft account to their account or unlink one, both counted together | 5, 20 |
| `--icon-change-per-minute`, `--icon-change-per-day` | How many times one reader may upload, pick, or remove their icon | 5, 20 |
| `--passkey-per-minute`, `--passkey-per-day` | How many times one reader may begin registering a passkey or confirming a request with one, or rename or remove one | 10, 50 |
| `--series-remainder-checkout-per-minute`, `--series-remainder-checkout-per-day` | How many checkouts of the rest of a series one reader may start | 10, 50 |
| `--subscription-checkout-per-minute`, `--subscription-checkout-per-day` | How many subscription checkouts one reader may start, counted together with the billing portals they open | 10, 50 |
| `--coin-payment-per-minute`, `--coin-payment-per-day` | How many episodes one reader may pay for with coins | 20, 500 |
| `--purchase-checkout-per-minute`, `--purchase-checkout-per-day` | How many purchases of an episode, a volume, or a coin pack one reader may start, on the web or through the app's store, all counted together | 10, 100 |
| `--promotion-code-attempt-per-minute`, `--promotion-code-attempt-per-day` | How many promotion codes one reader may have looked up, by a quote or by a purchase started with one, all counted together | 5, 30 |
| `--api-key-request-per-minute`, `--api-key-request-per-day` | How many requests one of a tenant's API keys may make to the tenant console's API | 600, 100000 |
| `--content-view-per-client-per-minute`, `--content-view-per-client-per-day` | How many page views one client address may have recorded, signed in or not | 60, 3000 |
| `--push-device-per-minute`, `--push-device-per-day` | How many times one reader may register or remove a device notifications are pushed to, both counted together | 10, 50 |
| `--follow-per-minute`, `--follow-per-day` | How many times one reader may follow or unfollow an episode, an Author, or a series, both counted together | 30, 300 |
| `--profile-update-per-minute`, `--profile-update-per-day` | How many times one reader may change their name or birth date | 10, 50 |
| `--mark-as-read-per-minute`, `--mark-as-read-per-day` | How many times one reader may mark an announcement or a notification as read, one at a time or all at once, all counted together | 60, 1000 |
| `--reading-progress-per-minute`, `--reading-progress-per-day` | How many times one reader may record an episode as finished or save the page they rest on, both counted together. The app sends what it recorded offline in one go once it is back online, and stops to try again later once this is spent | 60, 3000 |
| `--comment-withdrawal-per-minute`, `--comment-withdrawal-per-day` | How many comments one reader may withdraw | 10, 100 |
| `--payment-webhook-per-client-per-minute`, `--payment-webhook-per-client-per-day` | How many notifications one client address may send one tenant's webhook for a payment provider that signs none, PayPay and Paidy among them, each of which the server reads back from the provider on the tenant's credentials | 120, 10000 |
| `--inbound-email-replies-per-message-per-hour`, `--inbound-email-replies-per-message-per-day` | How many replies mailed back to one contact message are stored under it once a tenant receives readers' replies by email. A reply past it is dropped, with a warning in the server log | 10, 30 |
| `--inbound-email-replies-per-tenant-per-hour`, `--inbound-email-replies-per-tenant-per-day` | How many mailed replies are stored under all of one tenant's contact messages together, dropped the same way | 300, 3000 |
| `--login-attempts-per-account-per-minute`, `--login-attempts-per-account-per-day` | How many passwords may be tried at sign-in for one address, per tenant or for the Platform Console, from one origin, or from one device the address signed in from before. Every device it never signed in from shares ten times as many between them. A sign-in whose password is right clears the count of its origin or device | 5, 50 |
| `--login-attempts-per-source-per-hour`, `--login-attempts-per-source-per-day` | How many sign-ins one origin may fail, across every address, tenant and console | 60, 300 |
| `--data-export-per-hour`, `--data-export-per-day` | How many archives of what the install keeps about them one reader may ask for | 1, 1 |
| `--mail-requests-per-address-per-hour`, `--mail-requests-per-address-per-day` | How much mail the forms that take an address may send one address | 5, 20 |
| `--mail-requests-per-source-per-hour`, `--mail-requests-per-source-per-day` | How much mail those forms may send for one origin, across every address and tenant | 30, 150 |
| `--anonymous-read-public-api-per-10-seconds` | How many calls of the public API, its catalog search aside, one client may make in 10 seconds. A call a web app makes as itself is not counted. At least 320, what the sample edge configurations admit | 640 |
| `--anonymous-read-search-per-10-seconds` | How many calls of the catalog search procedures one client may make in 10 seconds. At least 40 | 80 |
| `--anonymous-read-images-per-10-seconds` | How many images of a tenant's site and image hosts one client may fetch in 10 seconds. At least 1200 | 2400 |
| `--comment-post-per-minute`, `--comment-post-per-day` | Comments one reader may post. A community limit, like every flag below | 10, 100 |
| `--comment-report-per-minute`, `--comment-report-per-day` | Comments one reader may report | 10, 50 |
| `--episode-rating-per-minute`, `--episode-rating-per-day` | Presses of the episode rating one reader may make | 30, 300 |
| `--contact-message-per-account-per-hour`, `--contact-message-per-account-per-day` | Contact messages one signed-in reader may send | 3, 10 |
| `--contact-message-per-client-per-hour`, `--contact-message-per-client-per-day` | Contact messages one client may send across every account and tenant | 10, 30 |
| `--viewer-preferences-per-minute`, `--viewer-preferences-per-day` | Times one reader may save the viewer layout | 30, 300 |
| `--notification-settings-per-minute`, `--notification-settings-per-day` | Times one reader may save their notification settings | 30, 300 |
| `--duplicate-comment-window-minutes` | How long the same comment by one reader on one episode is refused, from 1 to 10080 minutes | 10 |
| `--disposable-email-domains-url` | The absolute http or https URL the list of disposable email domains is read from. An empty value leaves no list | Empty |

Every limit is a whole number of at least 1, and its daily value is at least its per-minute or per-hour one. An anonymous read limit is at least what the sample edge configurations in `infra/proxy/README.md` admit from one client in 10 seconds, so the edge refuses a reader before the server does. Running servers reread the policy within `platformpolicy.CacheTTL`, so a save reaches them without a restart. A save made from the Platform Console between the read and the write is not overwritten: the command exits `1`, and running it again applies the flags over that save.

`policy set` files `platform_policy_updated` in `platform_audit_logs` under the `system` actor. A refused value names its flag on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.

## retention

Changes the platform's retention defaults: how long each kind of expiring record is kept for every tenant that has set no period of its own. It does what `PlatformPolicyService.UpdatePlatformRetentionDefaults` does from the Platform Console, through the same implementation, `internal/retention`. A tenant's own periods are saved from its admin console and are not changed here. An install that saves no defaults keeps the built-in periods under [Retention periods](#retention-periods).

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl retention set --content-event-days 30
go -C server run ./cmd/publiractl retention show
```

| Command | RPC | What it does |
| --- | --- | --- |
| `retention set` | `UpdatePlatformRetentionDefaults` | Saves the periods its flags give over the saved defaults, or over the built-in ones when none are saved, and keeps every other period. It refuses to run with no flag. Saving what is already saved changes nothing and files nothing |
| `retention show` | `GetPlatformRetentionDefaults` | Prints the saved defaults with their revision, or the built-in ones, marked as such, when none are saved |

`retention set` takes one flag per field of `RetentionPeriods`, each a whole number of days in the range [Retention periods](#retention-periods) gives it: `--withdrawn-comment-days`, `--content-event-days`, `--daily-ranking-snapshot-days`, and `--weekly-ranking-snapshot-days`. Each purge reads the defaults when its run starts, so a save applies from the next run. A save made from the Platform Console between the read and the write is not overwritten: the command exits `1`, and running it again applies the flags over that save.

`retention set` files `platform_retention_defaults_updated` in `platform_audit_logs` under the `system` actor. A refused period names its flag on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.

## search

Saves, tests, and rebuilds the engine the public catalog searches find their hits through. `search set`, `search show`, and `search test` do what `PlatformSearchSettingsService` does from the Platform Console, through the same implementation, `internal/platformsearch`; see [Catalog search](../../README.md#catalog-search) for how a saved engine reaches the processes that search.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl search set --engine opensearch --url https://search.example.com --username publira --password-stdin < /run/secrets/search-password
go -C server run ./cmd/publiractl search set --engine opensearch --url https://search.example.com --username publira --analysis-file korean-analysis.json
go -C server run ./cmd/publiractl search set --engine opensearch --url https://search.example.com --username publira --locale-analysis-file en=english-analysis.json
go -C server run ./cmd/publiractl search test
go -C server run ./cmd/publiractl search show
go -C server run ./cmd/publiractl search reindex
go -C server run ./cmd/publiractl search reindex --tenant comics.example.com
```

| Command | RPC | What it does |
| --- | --- | --- |
| `search set` | `UpdatePlatformSearchSettings` | Saves the flags given over the saved settings and keeps every other one: `--index` left out keeps the saved alias, and `--username ""` removes the saved username and password. An `--engine` other than the saved one keeps none of the saved URL, index, and username. A save is refused when the settings changed after it read them. It keeps the saved analysis unless `--analysis-file` or `--default-analysis` is given, and keeps each locale's own analysis unless `--locale-analysis-file` or `--shared-analysis-for` names the locale. On `sql`, or on the engine, URL, index, and analysis of every locale the search already answers from with other credentials, the search moves onto it at once; on any other engine the worker builds new indices first, and with another analysis it builds those of the locales whose analysis changed, and the search keeps answering from where it is until the build has completed. Saving what is already saved changes nothing and files nothing |
| `search show` | `GetPlatformSearchSettings` | Prints the saved engine, whether a password is saved but never the password, whether the analysis is the default or a saved one, the locales that have an analysis of their own, the engine and the analysis the search answers from, and the build that is due or that failed, with its error |
| `search test` | `TestPlatformSearchConnection` | Asks the saved engine what it is and which plugins every node has, prints the product, the version, and the plugins, or that the engine would not list them to the user, and exits `1` when the engine does not answer or is another product than `--engine` named — an Elasticsearch node saved as `opensearch`, say. No plugin decides the test. On `sql`, saved or by default, it names the engine, what it checked, and the checks of an external engine that do not apply, and exits `0` |
| `search reindex` |  | Builds a new index on the saved engine for each locale a reader searches in, beside the one that locale's alias names, fills them with every tenant's published series, creators, and labels, moves every alias onto its new index in one step, deleting the indices they named before, and moves the search onto the saved engine. Searches answer from where they were until the move. Each tenant is then written again on the new indices, which picks up what changed while they were being filled. It is for what the worker's build does not do: apply a mapping a release changed, or recover after the index was lost. A saved analysis needs no reindex — the worker builds it — though running one builds it at once. On `sql` it exits `1`, as there is no index to build |
| `search reindex --tenant` |  | Rewrites one tenant's documents in the indices the search answers from, by public ID or domain, writing what is published and a tombstone no search finds for the rest. It creates no index, so it cannot apply a changed definition |

`search set` takes these flags:

| Flag | What it sets |
| --- | --- |
| `--engine` | `sql`, `opensearch`, or `elasticsearch`. Required on the first save; any other value is refused, naming the ones accepted |
| `--url` | The engine's `http://` or `https://` URL, without userinfo. Required on every engine but `sql`, and refused on `sql` |
| `--index` | The alias the catalog indices are named after, `publira-catalog` when none is saved or `--index ""` is given: each locale's index holding every tenant's catalog is behind the alias with the locale appended in lowercase, `publira-catalog-ja` or `publira-catalog-zh-hans`. Give each environment sharing a cluster an alias of its own |
| `--username` | The HTTP basic auth user. It needs an `https://` URL, over which the credential does not cross the network in cleartext. `--username ""` reaches the engine without credentials and removes a saved password |
| `--analysis-file` | A JSON file holding the catalog index's `settings.analysis`, which has to define the analyzers `written_form` and `alternate_form` and the normalizer `exact_match` (see [Text analysis](../../README.md#text-analysis)). It is refused on `sql`, and refused naming the flag when a role is missing or the engine will not create an index from it, with the engine's reason. Left out, the saved analysis is kept |
| `--default-analysis` | Goes back to the default analysis, which needs no plugin. Refused together with `--analysis-file` |
| `--locale-analysis-file` | A locale and a JSON file as `<locale>=<file>`, such as `en=english-analysis.json`: the index of that locale is built from the file, held to what `--analysis-file` is, instead of the shared analysis. Repeat it for each locale. It is refused on `sql`, for a locale the catalog keeps no index for, and when the engine will not create an index from the file, naming the flag and the locale |
| `--shared-analysis-for` | A locale whose own analysis is dropped, so its index is built from the shared one again. Repeat it for each locale; a locale this and `--locale-analysis-file` both name, or either names twice, is refused |

With a username, given or saved, the password comes from a file with `--password-file`, from stdin with `--password-stdin`, from a masked prompt, or, where the platform sets secrets only as environment variables, from one with `--password-env`, and is stored encrypted with the keys the servers decrypt it with. Left blank at the prompt, or not given where stdin is not a terminal, it keeps the saved one, which only goes with the URL and the username it was saved with: another of either is refused naming the password flag.

The default analysis is built only on what OpenSearch and Elasticsearch ship, so an engine from either official image needs no plugin for it. A saved analysis, shared or a locale's own, names its own plugins, and the save itself asks the engine whether it has them; `search test` lists the plugins every node has. A build on an engine that lacks a plugin a saved analysis names fails and is reported by `search show` rather than leaving the search on an empty index.

`search set` files `platform_search_settings_updated` and every `search test` of an engine other than `sql` files `platform_search_connection_tested` with its outcome, in `platform_audit_logs` under the `system` actor. A refused value names its flag on stderr and exits `1` with nothing written. Either form of `search reindex` can run while the worker drains events. A rebuild holds a lock the worker's build holds too: a `search reindex` started while a build runs exits `1`, and the worker's pass skips while a rebuild runs.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection `search set`, `search show`, and `search test` use. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_CONTENT_STATS_DB_URL`: the `publira_content_stats` connection `search reindex` reads the catalog on and moves the search with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: encrypt the password `search set` stores, and decrypt the one the other commands connect with. Required only when a password is saved: set the values the servers run with.

## smtp

Saves and tests the SMTP settings the worker sends the platform's mail with: the Platform Console's own mail, and the mail of every tenant that saves no SMTP settings of its own, tenant administrator invitations included. It does what `PlatformEmailSettingsService` does from the Platform Console, through the same implementation, `internal/platformsmtp`.

```bash
eval "$(pnpm --silent export:dev-env)"
printf '%s' "$SMTP_PASSWORD" | go -C server run ./cmd/publiractl smtp set \
  --host smtp.example.com \
  --port 587 \
  --encryption starttls \
  --username mailer \
  --from-address no-reply@example.com \
  --password-stdin
go -C server run ./cmd/publiractl smtp test --to operator@example.com
```

| Command | RPC | What it does |
| --- | --- | --- |
| `smtp set` | `UpdatePlatformEmailSettings` | Saves the flags given over the saved settings and keeps every other one, so a `--reply-to` left out keeps the saved one and `--reply-to ""` removes it. A save is refused when the settings changed after it read them. Saving what is already saved, the password included, changes nothing and files nothing, unless the password is sealed with a key other than the primary one: that save re-encrypts it, which is how a key rotation reaches it |
| `smtp show` | `GetPlatformEmailSettings` | Prints the saved settings and whether a password is saved, never the password, with `none` for the username of a relay that takes no credentials |
| `smtp test` | `SendPlatformSmtpTestEmail` | Sends the console's test message through the saved settings to `--to`, and exits `1` when the server does not take it |

`smtp set` takes these flags:

| Flag | What it sets |
| --- | --- |
| `--host`, `--port` | The SMTP server. Required on the first save |
| `--encryption` | `tls` for a connection encrypted from the start, `starttls` for one upgraded after connecting, or `none`, which is refused beside a username since the password would cross the network unencrypted. Required on the first save |
| `--username` | The user the server is signed in to as. `--username ""` is for a relay that takes no credentials, which the worker then sends through without authenticating, and removes a saved password |
| `--from-address` | The address the mail is sent from. Required on the first save |
| `--reply-to` | The address replies go to, when it is not the sender's. `--reply-to ""` sends them to the sender |

With a username, given or saved, the password comes from a file with `--password-file`, from stdin with `--password-stdin`, from a masked prompt, or, where the platform sets secrets only as environment variables, from one with `--password-env`, and is stored encrypted with the keys the servers decrypt it with. Left blank at the prompt, or not given where stdin is not a terminal, it keeps the saved one, which only goes with the host, port, username, and encryption it was saved with: another of any is refused naming the password flag. The first save with a username needs one. Without a username no password is asked for, a saved one is removed, and a password given through any of its flags is refused naming `--username`. The worker reads the settings for every mail it sends, so a save reaches it without a restart.

`smtp set` files `platform_email_settings_updated` and every `smtp test` files `platform_smtp_test_email_sent` with its outcome, in `platform_audit_logs` under the `system` actor. A refused value names its flag on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: encrypt the password `smtp set` stores, and decrypt the one `smtp test` sends with. Required only with a username, and by `smtp test` only when a password is saved: set the values the servers run with.

## storage

Saves and tests the object store, S3-compatible or Google Cloud Storage, `publira server` uploads to and reads images from, and the orphan sweep lists and deletes in. It does what `PlatformStorageSettingsService` does from the Platform Console, through the same implementation, `internal/platformstorage`. Creating the bucket stays with whoever provisions it, or, for an S3 bucket, with [`setup --create-bucket`](#setup).

```bash
eval "$(pnpm --silent export:dev-env)"
printf '%s' "$AWS_SECRET_ACCESS_KEY" | go -C server run ./cmd/publiractl storage set \
  --bucket publira-images \
  --region ap-northeast-1 \
  --access-key-id "$AWS_ACCESS_KEY_ID" \
  --secret-access-key-stdin
go -C server run ./cmd/publiractl storage test
go -C server run ./cmd/publiractl storage set --backend gcs --bucket publira-images \
  --service-account-key-file /run/secrets/gcs-service-account-key.json
```

| Command | RPC | What it does |
| --- | --- | --- |
| `storage set` | `UpdatePlatformStorageSettings` | Saves the flags given over the saved settings and keeps every other one, so a `--public-base-url` left out keeps the saved one and `--public-base-url ""` removes it. A `--backend` other than the saved one keeps none of the saved backend's settings. A save is refused when the settings changed after it read them. Saving what is already saved, the secret access key included, changes nothing and files nothing, unless the key is sealed with a key other than the primary one: that save re-encrypts it, which is how a key rotation reaches it |
| `storage show` | `GetPlatformStorageSettings` | Prints the saved settings and whether a secret access key or a service account key is saved, never the key |
| `storage test` | `TestPlatformStorageConnection` | Puts, gets, lists, and deletes a probe object in the saved store, printing one line per check, and exits `1` when any fails |

`storage set` takes these flags:

| Flag | What it sets |
| --- | --- |
| `--backend` | `s3` for an S3-compatible store, or `gcs` for Google Cloud Storage. Left out, the saved one, or `s3` when none is saved. A flag the backend has no use for is refused |
| `--bucket` | The bucket. Required on the first save, and with a `--backend` other than the saved one |
| `--region` | The bucket's region. Required on `s3` |
| `--endpoint` | The store's URL, for an `s3` store other than Amazon S3. `--endpoint ""` goes back to the region's Amazon S3 endpoint |
| `--force-path-style` | Addresses an `s3` bucket in the URL path, which most self-hosted stores need. `--force-path-style=false` goes back to the host name |
| `--public-base-url` | The URL stored objects are readable from, when something serves them directly. `--public-base-url ""` removes it |
| `--access-key-id` | The access key `s3` requests are signed with. `--access-key-id ""` removes it with the saved secret access key, and every process signs with the credential the AWS SDK finds for itself |
| `--no-service-account-key` | Removes the saved service account key on `gcs`, and every process signs with Application Default Credentials. Refused on `s3`, and together with a service account key |

With an access key id, given or saved, the secret access key comes from a file with `--secret-access-key-file`, from stdin with `--secret-access-key-stdin`, from a masked prompt, or, where the platform sets secrets only as environment variables, from one with `--secret-access-key-env`, and is stored encrypted with the keys the servers decrypt it with. Left blank at the prompt, or not given where stdin is not a terminal, it keeps the saved one, which only goes with the access key id it was saved with. Every process rereads the settings within `platformstorage.RefreshInterval`, so a save reaches them without a restart.

On `gcs`, a service account key comes from a file with `--service-account-key-file`, from stdin with `--service-account-key-stdin`, or from an environment variable with `--service-account-key-env`, never from a prompt, and is stored encrypted the same way. Only a key of the `service_account` type is accepted. Left out, the saved key is kept, and with none saved every process signs with Application Default Credentials. `setup` takes the same flags as `--service-account-key-file`, `--service-account-key-stdin`, and `--service-account-key-env`.

`storage set` files `platform_storage_settings_updated` and every `storage test` files `platform_storage_connection_tested` with its outcome, in `platform_audit_logs` under the `system` actor. A refused value names its flag on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: encrypt the secret access key or the service account key `storage set` stores, and decrypt the one `storage test` signs with. Required only when a key is saved: set the values the servers run with.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` and the rest of the AWS SDK's credential chain: what `storage test` signs with on `s3` when no access key is saved, as every process does.
- `GOOGLE_APPLICATION_CREDENTIALS` and the rest of Application Default Credentials: what `storage test` signs with on `gcs` when no service account key is saved, as every process does.

## tenant

Does to a tenant what `PlatformTenantService` does from the Platform Console, through the same implementation — `internal/platformtenants` and `internal/tenantmembers` — so every command writes the rows the corresponding RPC writes. Every command but `create` and `list` names its tenant with `--tenant`, by public ID or by domain.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl tenant create \
  --name "Example Comics" \
  --domain comics.example.com \
  --default-locale en
go -C server run ./cmd/publiractl tenant admin create \
  --tenant comics.example.com \
  --email owner@comics.example.com \
  --name Owner \
  --generate-password
```

| Command | RPC | What it does |
| --- | --- | --- |
| `tenant create` | `CreateTenant` | Creates a tenant on `--timezone`, or on the platform's default time zone without it, offering every `--supported-locale`, or its default language alone without one, with the default creator roles, and invites every `--initial-admin-email` |
| `tenant list` | `ListTenants` | Prints every tenant, newest first, or with `--name` and `--domain` those whose name and domain contain the text given, in any letter case. `--format json` prints them [as an array](#listing-tenants-in-a-script) instead of a table |
| `tenant show` | `GetTenant` | Prints the tenant |
| `tenant update` | `UpdateTenant` | Replaces the `--name`, `--domain`, `--admin-domain`, or `--image-domain` it is given and keeps the rest; `--admin-domain ""` goes back to the default console host, and `--image-domain ""` serves the storefront images on the domain again |
| `tenant suspend`, `tenant resume` | `SuspendTenant`, `ResumeTenant` | Stops serving the tenant, and serves it again. A tenant being deleted is not resumed |
| `tenant delete` | `DeleteTenant` | Marks a suspended tenant for deletion, once `--name` is the tenant's name exactly, and returns: the worker's [`erase-tenants`](#erase-tenants) erases it |
| `tenant enable-password-sign-in` | — | Turns the password sign-in to the tenant's console back on after a Tenant admin turned it off, for a tenant whose Google or Microsoft can no longer sign anyone in. The clients stay. Where it is on already, it says so and changes nothing |
| `tenant member list` | `ListTenantMembers` | Prints every user holding a console role |
| `tenant member add` | `AddTenantMember` | Gives a user of the tenant, named by `--user` (public ID) or `--email`, the `--role`. An account that is suspended, not active yet, whose address was never confirmed, or whose password its owner did not set through a link mailed to the address, such as one chosen at sign-up, is refused |
| `tenant member update-role` | `UpdateTenantMemberRole` | Replaces the `--user`'s console role with `--role` |
| `tenant member remove` | `RemoveTenantMember` | Takes every console role from the `--user`, who stays a user of the tenant |
| `tenant member reset-mfa` | — | Removes the authenticator, every console passkey, every recovery code, and the count of refused attempts of a user of the tenant, named by `--user` (public ID) or `--email`, so they sign in with their password alone; refused for a user with neither an authenticator nor a console passkey. The passkeys the user signs in to the storefront with stay. Queues the mail that tells the user of it, unless all it removed was an authenticator never confirmed |
| `tenant member unlock-sign-in` | — | Lifts the [sign-in limit](#unlocking-a-sign-in) of the address `--email` on the tenant's site and its console, which share one |
| `tenant invite create` | `CreateTenantAdminInvitation` | Invites `--email` to administer the tenant; an address whose account is active, confirmed, and holds a password its owner set through a link mailed to the address is given `tenant_admin` at once, and any other is mailed the invitation. So is an account the console has no way in for, while the tenant has the password sign-in turned off |
| `tenant invite list` | `ListTenantAdminInvitations` | Prints every invitation with its ID and status |
| `tenant invite resend`, `tenant invite cancel` | `ResendTenantAdminInvitation`, `CancelTenantAdminInvitation` | Mails the invitation `--id` again with a new link, or withdraws it |
| `tenant admin create` | — | Creates a console account for `--email` with `--name` and `--role` (`tenant_admin` unless given), its email already verified, and sends no mail |

`tenant create` takes these flags:

| Flag | What it sets |
| --- | --- |
| `--name` | The tenant's name. Required |
| `--domain` | The host the tenant's site is served on, with a port when the site is served on one, such as `localhost:3080`. It is stored in lower case, in its ASCII form, and without a trailing dot, and a value with a scheme, a path, or credentials is refused. Required, and no other tenant may hold it in any letter case |
| `--admin-domain` | The host the tenant's console is served on, when it is not the default one, written as `--domain` is. No other tenant may hold it |
| `--image-domain` | The host the tenant's storefront images are served on, when they are not served on its domain, written as `--domain` is. The public API then hands out image URLs on it, and image delivery answers it as the tenant's storefront. No other tenant may hold it, and it may not be the tenant's own domain or console host |
| `--default-locale` | The tenant's language, one of the supported locale codes. Required: nothing picks one for it |
| `--supported-locale` | A language the tenant's site offers, one of the supported locale codes. Repeat it for several, `--default-locale` among them. Left out, the site offers `--default-locale` alone; the tenant's administrators can change the set from the console afterwards |
| `--timezone` | The IANA time zone the tenant starts on. Left out, the platform's default time zone; the tenant's administrators can change it from the console afterwards |
| `--initial-admin-email` | An address to invite as the tenant's administrator. Repeat it for several; a repeated address is invited once |

`tenant delete` is the one command here that cannot be undone. It refuses a tenant that is active, so the tenant has been refusing every request for as long as its operator chose before anything is erased, and it asks for the name rather than taking `--tenant` alone as confirmation of which tenant it is. From then on the tenant answers as suspended, `tenant show` prints it as `deleting`, and `tenant resume` refuses it; asking again changes nothing. Nothing outside the install is told: a subscription a reader holds with the tenant's payment provider or app store goes on renewing there, and a refund the publisher owes is theirs to make with that provider before the tenant is deleted.

`tenant admin create` is how an install that sends no mail gets its first administrator, and any later one. Its password comes from a file with `--password-file`, from stdin with `--password-stdin`, from a masked prompt, from an environment variable with `--password-env` where the platform sets secrets only that way, or is generated with `--generate-password`, which prints it once to stdout and nowhere else. One typed at the prompt is asked for twice, and two that differ are refused with nothing created. A password given is held to the rule every password the API sets is: at least 8 characters and at most 72 bytes, and neither one of the most common passwords nor the account's own email address. The account signs in to the console at once, unless the tenant has the password sign-in to its console turned off. The account is printed before it is committed, so no account is left whose password nobody saw; a commit that then fails says on stderr that the account was not created when the database refused it, and that it may have been created when the answer never came.

Each command prints what it did to stdout once it is committed, so stdout never reports a change that was rolled back, and every one but `tenant member unlock-sign-in` files its audit entries in `platform_audit_logs` under the `system` actor with no operator. A refused value names its flag on stderr and exits `1` with nothing written.

An invitation's mail goes on the outbox, as it does from the console, and the [worker](../publira/README.md#publira-worker) is what sends it. An install running no worker gets the invitation and sends nothing; an invitation's link expires 24 hours after it is created or resent.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_REDIS_URL`: the Redis the servers keep their sign-in counts in, for `tenant member unlock-sign-in`.

### Listing tenants in a script

`tenant list --format json` prints one object per tenant, with `public_id`, `name`, `status` (`active`, `suspended`, or `deleting`), `domain`, `admin_domain` and `image_domain` (`null` on the default host), `timezone`, `default_locale`, `supported_locales`, and `created_at` in UTC. The array holds every match, and is empty, with exit status `0`, when there is none. A blank `--name` or `--domain` is refused rather than read as no filter.

## webpush

Turns on Web Push by saving the subject push services reach the platform at, generating the VAPID key pair every browser subscription is made against when none is stored. It does what `PlatformWebPushSettingsService` does from the Platform Console, through the same implementation, `internal/webpushsettings`. Web Push is optional: an install that never saves a subject sends no browser notifications and fails nothing.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl webpush init --subject mailto:push@example.com
go -C server run ./cmd/publiractl webpush show
```

| Command | RPC | What it does |
| --- | --- | --- |
| `webpush init --subject <URI>` | `UpdatePlatformWebPushSubject` | Saves the subject, a `mailto:` URI with an address or an absolute `https:` URL. The key pair is generated only when none is stored and is otherwise kept, so running it again changes the subject alone, and running it with the saved subject changes nothing and files nothing. Nothing regenerates the pair, which would invalidate every subscription |
| `webpush show` | `GetPlatformWebPushSettings` | Prints the subject and the VAPID public key, never the private key. Unlike the RPC, it generates nothing |

The private key is stored encrypted with the keys the servers decrypt it with. The storefront and the worker reread the settings within `webpushsettings.CacheTTL`, so a save reaches them without a restart.

`webpush init` files `platform_webpush_subject_updated` in `platform_audit_logs` under the `system` actor, after `platform_webpush_key_pair_generated` when it generates the pair. A refused subject names `--subject` on stderr and exits `1` with nothing written.

Environment variables:

- `PUBLIRA_PLATFORM_DB_URL`: the `publira_platform` connection the Platform Console's API writes with. Falls back to that role's development URL, never to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: encrypt the private key `webpush init` generates. Required only when no key pair is stored yet: set the values the servers run with.

## job

Nothing needs to schedule a job. The [worker](../publira/README.md#publira-worker) runs every job below on its own schedule, catching up the days it missed after downtime, so a deployment that runs the worker has no cron entry or Kubernetes CronJob to set up. `publiractl job` is for what the schedule does not do: backfilling a named date, recovering after an incident, inspecting a purge with a dry run, a one-off pass, and debugging outside the resident worker. Each run rebuilds, purges, or closes once and exits.

Every job here is a thin invocation of `internal/maintenance`, and the worker registers the same jobs as River kinds over that package. So a backfill of a named date, a recovery after an incident, and a dry-run inspection run the implementation a scheduled pass runs, rather than a second copy of it that is free to diverge. A run here neither reads nor moves the worker's `daily_rebuild_progress`, and it may overlap a scheduled pass of the same job. The three dated rebuilds take a per-tenant advisory lock, so one of two overlapping runs waits for the other, and fails after 30 seconds, rather than both restating the same rows; the projection and the purges are safe to run twice at once, because the second finds nothing left to file or delete, and so is the royalty close, because a month is closed once and the second close of it finds it closed.

The worker's ticker jobs — publishing due episodes, applying free window boundaries, rolling a tenant's day, expiring pinned announcements — have no `job` subcommand. They act on every instant that has passed each time they run, including the first run after the worker starts, so there is nothing a manual run could do that the worker does not.

| Job | What it does |
| --- | --- |
| `project-episode-reads` | Files the missing `episode_complete` events for stored `episode_reads` |
| `aggregate-content-stats` | Rebuilds one calendar day of `content_daily_stats`, `reader_daily_activity`, and `episode_page_reach_stats` per tenant |
| `aggregate-rankings` | Rebuilds the daily and weekly `content_ranking_snapshots`, tenant-wide and per genre, with the series ones per surface and the tenant-wide series ones per age rating |
| `purge-content-events` | Deletes `content_events` rows past their retention window |
| `purge-ranking-snapshots` | Deletes `content_ranking_snapshots` rows past their retention window |
| `purge-mfa-challenges` | Deletes the spent MFA challenges and the signed-out sessions of a tenant's accounts, on the site and in the console, and of platform operators whose tokens have expired, the passkey ceremonies left unfinished past their expiry, and the email verification, password reset, and email change links of a tenant's accounts and the password reset and email change links of platform operators that have expired, but an email change whose notice is still owed |
| `purge-withdrawn-comments` | Deletes the comments their authors withdrew past the retention window |
| `purge-orphan-images` | Deletes the image rows and storage objects nothing references |
| `purge-webhook-deliveries` | Deletes the webhook deliveries delivered or given up more than 30 days ago |
| `purge-notification-email-deliveries` | Deletes the records of notification mail sent more than 30 days ago |
| `purge-outbox-events` | Deletes the outbox events done or given up more than 30 days ago, but for an episode's announcement |
| `build-recommend-features` | Rebuilds the daily user and item recommend feature snapshots |
| `close-royalty-statements` | Closes the royalty statements the tenants on automatic closing are owed |
| `sync-google-play-voided-purchases` | Takes back the purchases Google Play refunded in the last 30 days |
| `build-search-index` | Builds the catalog index on the saved search engine, if one is due, and moves the search onto it |
| `reconcile-payments` | Deletes the payment reconciliations finished more than 90 days ago, and runs those Tenant admins started and the worker has not finished |
| `build-data-exports` | Builds the archives readers asked for of their data and the worker has not built |
| `purge-data-exports` | Deletes the readers' archives past their expiry, and those of deleted accounts |
| `erase-tenants` | Erases the tenants operators asked to delete, and deletes each once nothing of it is left |

Each job reads its own environment variables — the prefixes do not overlap. Its connection falls back through the variables its section lists to `PUBLIRA_DB_URL`, and with none of them set to `publira_content_stats` in the development database, so a job left unconfigured outside the Dev Container fails to authenticate rather than connecting as the database's owner. OpenTelemetry reports `service.name` as `publira-<job>`, the name the worker's runs of the same job report as well, still overridable with `OTEL_SERVICE_NAME`.

## project-episode-reads

Files the analytics counterpart of every stored episode read that does not have one yet, across every tenant, except a read older than the cutoff `purge-content-events` last applied to its tenant: that read's event is one the purge has taken, and filing it again would only hand the next purge the same row. It is safe to run at any cadence, including alongside the API, and running it again after it has caught up writes nothing.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job project-episode-reads
```

Environment variables:

- `PUBLIRA_EPISODE_READ_PROJECTION_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_EVENTS_DB_URL`, then `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_EPISODE_READ_PROJECTION_BATCH_SIZE`: rows per statement. Defaults to `1000`; anything that is not a positive 32-bit integer is rejected, because the value becomes a PostgreSQL `LIMIT`.

Run it before `aggregate-content-stats` for the same day. A late projection still files the event on the day the member finished, but only a rebuild of that day picks it up.

## aggregate-content-stats

Fully rebuilds `content_daily_stats` for one calendar day across every tenant. Views, completions and ratings come from `content_events`; `purchase_count` from the `purchases` table and `comment_count` from `episode_comments`, which are the tables that own those facts.

A day is the tenant's own: the window runs from that tenant's local midnight to the next, resolved from `tenants.timezone` (falling back to `platform_config.default_timezone`). So one run covers different instants for tenants in different zones, and a tenant whose stored zone cannot be loaded fails on its own without stopping the rest.

A tenant whose day began before its content event cutoff is skipped: the purge has taken that day's events, so a rebuild would replace its views, completions and ratings with nothing. The cutoff is the later of the one the tenant's retention period puts at the time of the run and the furthest one `purge-content-events` has applied, which it records in `content_event_purges`, so lengthening a period does not make a purged day look rebuildable again. Its rows for the day are left as they are, the way the worker's catch-up passes over such a day.

The same transaction restates `tenant_rating_totals`, the tenant's all-time reaction points and completed reads over its series rows. It is the mean a series with few finished reads is rated against, and storing it here is what keeps the series page from summing the tenant's whole history on every read.

It also rebuilds the day's `reader_daily_activity` from `content_events`: one row for each member and series of which the member viewed, finished, or bought an episode during the day, which is what `GetRetentionCohorts` and `GetSignUpFunnel` count a reader active by. Nothing purges these rows, so a cohort is still followed after its days' events are gone, and a deleted account takes its rows with it. A day skipped because its events may be gone keeps the rows it has.

It also rebuilds the day's `episode_page_reach_stats` from `episode_reading_positions`: for each episode, how many of the readers whose saved position was last moved during the day reached each page, which is what `GetEpisodeDropOff` reports. An episode whose body is text is filed as 100 equal parts of the text in place of pages. A position keeps no history, so a rebuild of a day that has already been rebuilt counts only the readers who have not moved since; the others are counted on the later day they moved on.

For local development use the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_CONTENT_STATS_DATE=2026-08-28 go -C server run ./cmd/publiractl job aggregate-content-stats
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_CONTENT_STATS_DB_REPLICA_URL`: optional, and unset by default. A hot standby of the database's cluster, signed in as the same login as the connection above, which each tenant's day is read on once it has replayed everything the primary had committed when that tenant's rebuild began; a standby still behind after 5 seconds leaves the tenant to the primary. A URL signing in as another login stops the run before it starts. Unset, the day is read on the connection above. See [The daily rebuilds](../../../docs/en/2-deployments/7-scaling-out.md#the-daily-rebuilds).
- `PUBLIRA_CONTENT_STATS_DATE`: the calendar date to rebuild as `YYYY-MM-DD`, read as each tenant's own local date. Unset rebuilds every tenant's own yesterday, which is not the same day for all of them.

The structured log records the target date, how many tenants the run finished, how many it skipped, the rows created in the three tables, and the elapsed time — on failure too, since each tenant commits on its own — and a warning naming each skipped tenant.

## aggregate-rankings

Rebuilds every tenant's ranking snapshots from the `content_daily_stats` rows `aggregate-content-stats` produces. One run writes eighteen tenant-wide snapshots per tenant — a daily and a weekly episode leaderboard, and for each surface, the web storefront and the app, a daily and a weekly series leaderboard of every age rating together and of each rating on its own — plus a daily and a weekly series leaderboard per surface for each of the tenant's genres, so run it after `aggregate-content-stats` for the same day. A surface's series leaderboard ranks only the series that surface may show at the time of the run, so series the other surface alone may show never take its places, and a rating's leaderboard only the series carrying that rating then, a series with no listing counting as all-ages. A genre's leaderboard is all-ages, and further ranks only its series that are published at the time of the run. Every leaderboard has the same score formula and item limit.

For local development use the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_CONTENT_RANKING_DATE=2026-08-28 go -C server run ./cmd/publiractl job aggregate-rankings
```

Environment variables:

- `PUBLIRA_CONTENT_RANKING_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_CONTENT_RANKING_DATE`: last day of every window, as `YYYY-MM-DD`, read as each tenant's own local date. Unset ends every tenant's windows on its own yesterday.
- `PUBLIRA_CONTENT_RANKING_ITEM_LIMIT`: how many entities one snapshot carries. Defaults to 50, and must be at least 1.

The structured log records the reference date, item limit, algorithm version, and how many tenants, snapshots, and items the run finished — on failure too, since each tenant commits on its own.

### Snapshot contract

Each row is one leaderboard, identified by `(tenant_id, ranking_key, period_start, period_end, entity_type, algorithm_version, genre_id, surface, age_rating)`. A re-run replaces the row with that key in place; a run with a different `algorithm_version` writes alongside it.

| Column | Meaning |
| --- | --- |
| `ranking_key` | `daily` for a single day, `weekly` for the seven days ending on it |
| `period_start`, `period_end` | Inclusive calendar dates in the tenant's time zone. Equal for a daily ranking |
| `entity_type` | `series` or `episode`. A run writes both, and never mixes them in one row |
| `genre_id` | The genre this leaderboard ranks, always with `entity_type` `series`. `NULL` for the tenant-wide leaderboard. Deleting the genre deletes its rows |
| `surface` | `web` or `app`: the surface a series leaderboard was cut for. `NULL` exactly when `entity_type` is `episode` |
| `age_rating` | `all`, `r15`, or `r18`: the rating a series leaderboard was cut for, always `all` for a genre's. `NULL` for the tenant-wide series leaderboard of every rating together, which the recommendation order reads, and for an episode leaderboard |
| `algorithm_version` | The score formula this row was built with. Read it rather than assuming it |
| `items` | The leaderboard, best first. Never null — an empty array when there is nothing to rank |
| `computed_at` | When this row was last written |

Each entry of `items`:

| Field | Meaning |
| --- | --- |
| `rank` | Position, starting at 1 |
| `entity_id` | The series or episode, per the row's `entity_type` |
| `score` | The faded weighted score, rounded to four decimals. Comparable within one row, and nowhere else |
| `view_count` | Views over the window |
| `viewer_days` | Sum of the daily unique viewer counts. A reader who returns on five days counts five times — this is not a window-wide distinct count |
| `purchase_count`, `rating_count`, `rating_sum`, `favorite_count`, `comment_count` | Remaining engagement totals over the window |
| `last_active_date` | Most recent day in the window that produced a daily stats row for this entity |

#### What a reader must tolerate

- **An empty leaderboard is the normal case, not an error.** A tenant with no traffic in the period, and every tenant before the first run, has nothing to show. Fall back to new releases.
- **A snapshot only holds the top `PUBLIRA_CONTENT_RANKING_ITEM_LIMIT` entities.** An entity's absence means it did not place, not that it saw no engagement.
- **The entity may be gone.** `items` stores ids, and nothing keeps a snapshot in step with a series unpublished, deleted, or moved off its surface since the run. Resolve the ids and drop what may no longer be shown.
- **A past period may be gone.** Retention keeps a bounded history — 90 days of daily snapshots and 400 of weekly ones unless the platform or the tenant sets otherwise — so a period further back than that has been purged. Only the newest period of a ranking key, per entity type, genre, surface, and age rating, is guaranteed to be there.
- **The snapshot is up to a day stale**, and only as good as its input: a period whose `aggregate-content-stats` run never happened ranks the days that did run.
- **`algorithm_version` may not be the one you compiled against.** Scores are only comparable inside one row, so never compare a score across two snapshots or two versions.

## Retention periods

`purge-content-events`, `purge-ranking-snapshots`, and `purge-withdrawn-comments` read how long to keep each tenant's rows from the database at the start of every run, not from the environment. A tenant's period is its own override in `tenant_retention_settings` (`TenantSettingsService.UpdateTenantRetentionSettings`), else the platform default in `platform_retention_config` (`PlatformPolicyService.UpdatePlatformRetentionDefaults`, or [`publiractl retention set`](#retention)), else the built-in default:

| Period                   | Built-in default |
| ------------------------ | ---------------- |
| Withdrawn comments       | 180 days         |
| Content events           | 90 days          |
| Daily ranking snapshots  | 90 days          |
| Weekly ranking snapshots | 400 days         |

Every period is from 1 to 36500 days, except content events, which are from 30 (`retention.MinContentEventDays`), so that the events `build-recommend-features` summarises over its 28-day window, and those `aggregate-content-stats` rebuilds a day from after it has ended, are still there when each job reads them. `UpdatePlatformRetentionDefaults`, `UpdateTenantRetentionSettings`, and `retention set` refuse a shorter content-event period, naming `content_event_days`. One saved before the bound existed applies as 30 days, in the effective periods the admin API reports and in the cutoff `purge-content-events` deletes below, while the saved value is reported as it is. The jobs' role, `publira_content_stats`, may read `platform_retention_config` and nothing else under the `platform_` prefix.

## purge-content-events

Deletes `content_events` rows past their tenant's retention period, one tenant at a time, in chunked `DELETE`s. Before it deletes a tenant's rows it records the cutoff in `content_event_purges`, never moving it back, so `aggregate-content-stats` can tell a day whose events are gone even after the period is lengthened, and `project-episode-reads` does not file again the completions it deleted. A dry run records nothing.

Raw events are dropped on a deadline (90 days unless the platform or the tenant sets otherwise) while the durable numbers live on in the `content_daily_stats` rows `aggregate-content-stats` builds.

For local development the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints works as-is.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_CONTENT_EVENTS_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-content-events
```

Environment variables:

- `PUBLIRA_CONTENT_EVENTS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`. The two jobs that touch `content_events` run as the same `publira_content_stats` role.
- `PUBLIRA_CONTENT_EVENTS_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `10000`.
- `PUBLIRA_CONTENT_EVENTS_PURGE_DRY_RUN`: `true` counts the rows that would be deleted, logs the total, and exits without deleting anything.

A tenant's cutoff is the run's UTC timestamp minus its content-event retention period, and never less than 30 days (see [Retention periods](#retention-periods)), compared exclusively (`occurred_at < cutoff`). One tenant's failure does not stop the others. The structured log records the run's timestamp, the default period, how many tenants override it, the chunk size, the tenants drained, rows deleted, chunk count, and elapsed time.

## purge-ranking-snapshots

Deletes `content_ranking_snapshots` rows whose period fell out of its tenant's retention period, one tenant at a time, in chunked `DELETE`s.

`aggregate-rankings` files a new period rather than replacing the last one, so the table grows by eighteen rows per tenant per day, plus four per genre. Only the newest period is ever rendered; the rest exist for trend analysis, which is what the retention periods are sized for.

Retention is per `ranking_key` (see [Retention periods](#retention-periods)). A weekly snapshot compresses seven days into one row, so it earns a much longer period than a daily one:

| Ranking key | Built-in retention | What the period buys |
| --- | --- | --- |
| `daily` | 90 days | A quarter of day-over-day movement |
| `weekly` | 400 days | A year, plus the margin to compare a week against the same week a year earlier |

A snapshot expires when its `period_end` is before the cutoff for its `ranking_key` — the run's UTC date minus the tenant's period for that key, compared exclusively. Genre and age-rating leaderboards expire on the same cutoffs as the tenant-wide ones. **The newest period a tenant holds for each ranking key, entity type, genre, surface, and age rating always survives, whatever the retention says**, and a `ranking_key` this build does not configure is never deleted at all.

For local development the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints works as-is.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_CONTENT_RANKING_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-ranking-snapshots
```

Environment variables:

- `PUBLIRA_CONTENT_RANKING_DB_URL`: dedicated connection URL, of a role that reaches every tenant, shared with `aggregate-rankings`. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_CONTENT_RANKING_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `1000`, an order of magnitude below the `content_events` chunk because a snapshot row carries a whole leaderboard.
- `PUBLIRA_CONTENT_RANKING_PURGE_DRY_RUN`: `true` counts the rows that would be deleted, logs the total, and exits without deleting anything.

One tenant's failure does not stop the others. The structured log records the run's timestamp, both default periods, how many tenants override them, the chunk size, the tenants drained, the rows deleted, the chunk count, and the elapsed time.

The first run against a table that has accumulated since before this job existed deletes a backlog rather than a day, so it takes many chunks. `PUBLIRA_CONTENT_RANKING_PURGE_DRY_RUN=true` reports how large that backlog is before anything is deleted.

## purge-mfa-challenges

Deletes `user_mfa_used_challenges` and `platform_user_mfa_used_challenges` rows whose challenge token has expired, `user_signed_out_sessions` and `platform_user_signed_out_sessions` rows whose access token has, `user_webauthn_ceremonies` and `platform_user_webauthn_ceremonies` rows whose ceremony has, and `user_email_verification_tokens`, `user_password_reset_tokens`, `user_email_change_tokens`, `platform_user_password_reset_tokens`, and `platform_user_email_change_tokens` rows whose link has expired, spent or not, across every tenant, in chunked `DELETE`s.

A row in the first two refuses the second exchange of an MFA challenge token, so it stops meaning anything once that token expires — five minutes after the sign-in that earned it. A signed-out session row refuses the access token of a session its holder signed out of, so it stops meaning anything once that token expires — a day after the sign-in. A ceremony row is the server's half of a passkey registration or assertion, deleted by the finish that spends it, so what is left past its five minutes is one nobody finished. A link row refuses itself once it expires, a day after it was sent, and a spent one is past its expiry within that day. The one exception is an email change: the mail telling the account its address was changed reads both addresses from the row, so the row is kept while that mail's outbox event is in any state but `done` — pending while the tenant's or the platform's SMTP settings are missing, or dead until [`publiractl outbox requeue`](#outbox) sends it or [`purge-outbox-events`](#purge-outbox-events) deletes it. There is no retention setting: the cutoff is the run's UTC timestamp, compared against the row's own `expires_at` exclusively (`expires_at < cutoff`).

For local development the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints works as-is.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_MFA_CHALLENGE_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-mfa-challenges
```

Environment variables:

- `PUBLIRA_MFA_CHALLENGE_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_MFA_CHALLENGE_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `10000`.
- `PUBLIRA_MFA_CHALLENGE_PURGE_DRY_RUN`: `true` counts the rows that would be deleted, logs the total, and exits without deleting anything.

The structured log records the cutoff, the chunk size, the rows deleted, the chunk count, and the elapsed time.

## purge-withdrawn-comments

Deletes the `episode_comments` rows whose authors withdrew them longer ago than their tenant's retention period allows, one tenant at a time, in chunked `DELETE`s. The reports filed on a deleted comment go with it, through the foreign key from `episode_comment_reports`.

A withdrawal is the author's own deletion, and the row outlives it only so staff can still read the comment while a report or a dispute about it is open. A tenant's cutoff is the run's UTC timestamp minus its withdrawn-comment retention period (see [Retention periods](#retention-periods)), compared exclusively (`withdrawn_at < cutoff`).

**A `hidden` comment is never deleted, whatever its age**: a removal by staff or by the report threshold is the record of a moderation decision, and nothing here takes it away.

The admin console resolves the same period to show staff the `purge_due_at` of a withdrawn comment.

One tenant's failure does not stop the others: the run finishes the remaining tenants and then exits non-zero with every failure in its log.

For local development the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints works as-is.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_COMMENT_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-withdrawn-comments
```

Environment variables:

- `PUBLIRA_COMMENT_PURGE_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_COMMENT_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `1000`, below the `content_events` chunk because deleting a comment cascades into the reports filed on it.
- `PUBLIRA_COMMENT_PURGE_DRY_RUN`: `true` counts the comments that would be deleted, logs the total, and exits without deleting anything.

The structured log records the run's timestamp, the default period, how many tenants override it, the chunk size, the tenants drained, the rows deleted, the chunk count, and the elapsed time.

## purge-orphan-images

Deletes the image rows nothing points at and the storage objects nothing names, across every tenant.

The database is the authority over the bucket: an object no variant row — `*_image_variants` or `reader_icon_preset_variants` — names is garbage. A run has two halves, in this order. It deletes every `campaign_banner_images`, `creator_images`, `episode_eye_catch_images`, `genre_images`, `label_images`, `series_images`, `tenant_images`, `user_images`, and `volume_cover_images` row that its entity no longer points at, and then walks the bucket under `tenants/` and `image-masters/` a page at a time, asking the database which of the keys on that page any variant still names, as its own object or as its master, and deleting the rest. Nothing younger than `PUBLIRA_ORPHAN_IMAGES_MIN_AGE_HOURS` is a candidate in either half, which is what keeps an upload still in flight out of range.

Both a database and a bucket are needed. The bucket is the one saved in the platform's settings, read on the same connection; with none saved the run fails before deleting anything. For local development the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints works as-is.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_ORPHAN_IMAGES_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-orphan-images
```

Environment variables:

- `PUBLIRA_ORPHAN_IMAGES_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt the access key of an object store saved with one.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`: the ambient credential for an object store saved without an access key.
- `PUBLIRA_ORPHAN_IMAGES_MIN_AGE_HOURS`: how old an object or image row must be to become a candidate. Defaults to `24`. Anything below `1` fails at startup, because the cutoff would land at or after now and put every upload in flight in range; so does an age beyond `2562047`, which wraps negative into that same cutoff.
- `PUBLIRA_ORPHAN_IMAGES_PAGE_SIZE`: objects per listing page, and with it the keys per reference lookup and per batch delete. Defaults to `1000`, which is S3's own page ceiling; a smaller value only adds round trips.
- `PUBLIRA_ORPHAN_IMAGES_PURGE_DRY_RUN`: `true` deletes nothing and reports the objects the sweep would remove. The row deletes are skipped too, so the count covers the objects already unreferenced rather than the ones this run would have stranded first.

The structured log records the cutoff, the minimum age, the page size, the bucket, the image rows deleted, the objects scanned and deleted, the page count, and the elapsed time.

## purge-webhook-deliveries

Deletes the `webhook_deliveries` rows that were delivered or given up more than 30 days before the run, across every tenant, in chunked `DELETE`s. A delivery still owed — pending, or failed with another attempt due — is kept whatever its age, and so is one a Tenant admin is resending at that moment. There is no retention setting: the cutoff is the run's UTC timestamp less 30 days, compared against the delivery's `updated_at`, which is when it was delivered or given up.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_WEBHOOK_DELIVERY_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-webhook-deliveries
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_WEBHOOK_DELIVERY_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `1000`, since a delivery given up still carries the body it was to send.
- `PUBLIRA_WEBHOOK_DELIVERY_PURGE_DRY_RUN`: `true` counts the rows that would be deleted, logs the total, and exits without deleting anything.

The structured log records the cutoff, the chunk size, the rows deleted, the chunk count, and the elapsed time.

## purge-notification-email-deliveries

Deletes the `notification_email_deliveries` rows of mail sent more than 30 days before the run, across every tenant, in chunked `DELETE`s. A row ties a mail provider's report of a bounce or a complaint to the reader the mail went to, so a report about a mail older than that does nothing. What a report already did to a reader is kept on the reader. There is no retention setting: the cutoff is the run's UTC timestamp less 30 days, compared against the row's `sent_at`.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_NOTIFICATION_EMAIL_DELIVERY_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-notification-email-deliveries
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_NOTIFICATION_EMAIL_DELIVERY_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `5000`.
- `PUBLIRA_NOTIFICATION_EMAIL_DELIVERY_PURGE_DRY_RUN`: `true` counts the rows that would be deleted, logs the total, and exits without deleting anything.

The structured log records the cutoff, the chunk size, the rows deleted, the chunk count, and the elapsed time.

## purge-outbox-events

Deletes the `outbox_events` rows that were done or given up more than 30 days before the run, across every tenant and the platform, in chunked `DELETE`s. An event still owed — pending, or processing — is kept whatever its age, and so is a dead one an operator is requeueing at that moment. There is no retention setting: the cutoff is the run's UTC timestamp less 30 days, compared against the event's `updated_at`, which is when it was done or given up.

The rows `outbox_kept_after_finish` names are kept for good: an episode's `episode_published_notification`, and the `member_push_notification` and `notification_email` whose `notification_type` is `episode_published`.

A dead event the purge has deleted can no longer be listed or requeued with [`publiractl outbox`](#outbox).

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_OUTBOX_EVENT_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-outbox-events
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_OUTBOX_EVENT_PURGE_CHUNK_SIZE`: row limit per `DELETE`. Defaults to `1000`.
- `PUBLIRA_OUTBOX_EVENT_PURGE_DRY_RUN`: `true` counts the rows that would be deleted, logs the total, and exits without deleting anything.

The structured log records the cutoff, the chunk size, the rows deleted, the chunk count, and the elapsed time.

## build-recommend-features

Rebuilds `user_recommend_features` and `item_recommend_features` for every tenant from a trailing window of daily engagement data. Online inference v1 reads these snapshots and falls back to rankings or new releases when a subject has no row.

Item features roll up `content_daily_stats`; user features summarise `content_events` for signed-in readers. Both tables are snapshots rather than ledgers: each run replaces one tenant's rows.

For local development use the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_RECOMMEND_FEATURES_DATE=2026-08-28 go -C server run ./cmd/publiractl job build-recommend-features
```

Environment variables:

- `PUBLIRA_RECOMMEND_FEATURES_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_CONTENT_STATS_DB_URL`, then `PUBLIRA_DB_URL`.
- `PUBLIRA_CONTENT_STATS_DB_REPLICA_URL`: optional, and unset by default. The hot standby `aggregate-content-stats` reads on, signed in as the same login as the connection above. Each tenant's window of `content_events` for the user snapshot is read on it, on the same terms; the item snapshot is read from `content_daily_stats` on the connection above.
- `PUBLIRA_RECOMMEND_FEATURES_DATE`: last day of the window, as `YYYY-MM-DD`, read as each tenant's own local date. Unset ends every tenant's window on its own yesterday.
- `PUBLIRA_RECOMMEND_FEATURES_WINDOW_DAYS`: window length in days, ending on that date and including it. Defaults to 28, and must be at least 1.

Run it after `aggregate-content-stats` for the same day: the item snapshot reads the daily stats that job produces.

The structured log records the reference date, window, feature version, and how many tenants and user and item rows the run finished — on failure too, since each tenant commits on its own.

### Feature contract

Both tables carry `feature_version`, the version of the code that wrote the row.

`window_start` and `window_end` are inclusive calendar dates in the tenant's time zone; `last_event_at` is an ISO 8601 UTC timestamp, because it names an instant rather than a day.

`item_recommend_features.features`:

| Field | Meaning |
| --- | --- |
| `window_days`, `window_start`, `window_end` | The window this row summarises |
| `view_count` | Views over the window |
| `viewer_days` | Sum of the daily unique viewer counts. A reader who returns on five days counts five times — this is not a window-wide distinct count |
| `purchase_count`, `rating_count`, `rating_sum`, `favorite_count`, `comment_count` | Remaining engagement totals over the window |
| `active_days` | Days in the window that produced any daily stats row |
| `last_active_date` | Most recent such day |

`user_recommend_features.features`:

| Field | Meaning |
| --- | --- |
| `window_days`, `window_start`, `window_end` | The window this row summarises |
| `event_count` | Every event the reader produced in the window |
| `view_count` | `episode_view` plus `series_view` events |
| `purchase_count` | `purchase` events projected from `purchases` |
| `rating_count`, `rating_sum`, `favorite_count`, `comment_count` | Remaining engagement totals |
| `series_count` | Distinct series the reader touched |
| `last_event_at` | Most recent event in the window |
| `top_series` | Up to ten series, most engaged first, each with the same per-series totals and its own `last_event_at`. Never null — an empty list when there is nothing to rank |

#### What a reader must tolerate

Neither table is complete, and an inference path that assumes otherwise breaks on ordinary traffic:

- **A missing row is the normal case, not an error.** A tenant the job has never run for, a reader in their first session, and a series published after the window closed all have no row. Treat absence as "no signal" and fall back to the ranking snapshot or new releases.
- **Anonymous readers never have a row.** Signed-out traffic is always a fallback case.
- **Rows can disappear between runs.** A reader whose activity aged out of the window loses their row on the next build. Nothing about a previously present row is durable.
- **The snapshot is up to a day stale.** Same-day behaviour is out of scope for v1; a reader's very first sessions are invisible to it.
- **`feature_version` may not be the one you compiled against.** Read the value rather than assuming it, and treat an unexpected version as no signal.

## close-royalty-statements

Closes, for every tenant that chose automatic closing, each month whose close day has come and that has no statement yet. A tenant closing by hand is never touched.

A month is owed when two things hold in the tenant's own zone: today is on or after the close day (`auto_close_day`) of the month after it, and the month ended after the tenant chose automatic closing (`automatic_since`). So a run closes every owed month still open, oldest first, which includes the months a missed run left behind, and a month that ended before the choice stays the tenant's to close by hand. The close is the one the console's close button runs, and it writes the same audit entry, under the `system` role and with no user.

A month someone closed by hand, before the run or during it, stays as it was closed: a month has one statement, so the run's close of it fails and is logged as already closed.

For local development use the `PUBLIRA_CONTENT_STATS_DB_URL` that `pnpm --silent export:dev-env` prints.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job close-royalty-statements
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.

The structured log records, per tenant, each month closed with its totals, a month already closed, the previous month when its close day has not come (`due_on`), and a tenant skipped because the previous month ended before automatic closing began; then how many tenants the run went through, how many months it closed, and the elapsed time. One tenant's failure does not stop the others: the run finishes the remaining tenants and then exits non-zero.

## sync-google-play-voided-purchases

Reads, for every tenant whose Google Play store keeps its key and names its app, switched off or not, the purchases Google Play voided in the last 30 days — the whole window its Voided Purchases API keeps — and takes each one back the way a payment provider's refund is taken back. A voided purchase the app never confirmed is held in `unapplied_store_refunds` until it is. Running it again changes nothing.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job sync-google-play-voided-purchases
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt the service account key each tenant saved.
- `PUBLIRA_GOOGLE_PLAY_API_URL` / `PUBLIRA_GOOGLE_PLAY_TOKEN_URL`: replace the origin of the Google Play Developer API and the token endpoint, as in `publira server`. Unset in every deployment.

The structured log records each tenant that failed, then how many tenants the run went through, how many voided purchases it read, how many of them had no purchase yet, and the elapsed time. One tenant's failure does not stop the others: the run finishes the remaining tenants and then exits non-zero.

## build-search-index

Builds the catalog index on the search engine the platform saved, when the search does not answer from it yet, and moves the search onto it once the index holds the catalog: the build `search set` leaves for the worker, which runs this job every 30 seconds on a queue of its own. A run with nothing due does nothing, and so does one that finds another build holding the lock. A build that fails is recorded on the search settings, where `search show` and the Platform Console report it, and the search keeps answering from where it was; the next run tries again, so an engine fixed in place is picked up without saving the settings again.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job build-search-index
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt the search engine's password, when one is saved.

## reconcile-payments

Deletes the payment reconciliations that finished more than 90 days ago, with their findings, then runs every one a Tenant admin started from the console and no worker has finished, taking the tenants in turn and each tenant's runs oldest first: the job the worker runs every 10 seconds on a queue of its own. Each run reads the payments of its period from the tenant's payment provider or store, matches them to the tenant's purchases, and records what matched nothing on either side, as [Selling episodes](../../../docs/en/4-console/4-selling-episodes.md#reconciling-with-the-provider) describes. A run the worker is running is not taken up a second time, and one a stopped worker left claimed is taken over two hours after its claim. A run with none waiting deletes what has expired and does nothing else.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job reconcile-payments
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt each tenant's payment provider and store credentials.
- `PUBLIRA_STRIPE_API_URL`: replaces the origin of Stripe's API, as in `publira server`. Unset in every deployment.
- `PUBLIRA_PAIDY_API_URL`: replaces the origin of Paidy's API, as in `publira server`. Unset in every deployment.
- `PUBLIRA_PAYJP_API_URL` / `PUBLIRA_PAYPAY_API_URL`: replace the origin of PAY.JP's and of PayPay's API, as in `publira server`. Unset in every deployment.
- `PUBLIRA_APP_STORE_API_URL` / `PUBLIRA_GOOGLE_PLAY_API_URL` / `PUBLIRA_GOOGLE_PLAY_TOKEN_URL` / `PUBLIRA_APP_STORE_ROOT_CERT_FILE`: replace where the stores are reached, and the root what the App Store signs is trusted to, as in `publira server`. Unset in every deployment.

A run the source refuses, or cannot be reached for, is recorded as failed on its row and logged with the tenant and the reason; the job goes on to the next and exits zero. It exits non-zero only when it cannot record the runs at all.

## build-data-exports

Builds every archive a reader asked for of what the install keeps about them and no worker has built, oldest first: the job the worker runs every 10 seconds on a queue of its own. Each one reads every table that holds the reader's rows into a ZIP of JSON files with the purchase history CSV beside them, stores it in the bucket saved in the platform's settings under `data-exports/<tenant>/`, outside the `tenants/` prefix `purge-orphan-images` sweeps, marks it ready for seven days, and queues the notice that tells the reader, as [Reader accounts](../../../docs/en/4-console/2-readers/1-accounts.md#a-readers-download-of-their-data) describes. A request the worker is building is not taken up a second time, and one a stopped worker left claimed is taken over 15 minutes after its claim. A run with none waiting does nothing.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job build-data-exports
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt the access key of an object store saved with one.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`: the ambient credential for an object store saved without an access key.

A request made while no object store is saved is recorded as failed, for the reader to ask again; the job goes on to the next and exits zero. It exits non-zero when it cannot store an archive or record one, leaving that request to the next run.

## purge-data-exports

Deletes, from the bucket and then from the database, every reader's archive whose seven days are up, every failed request seven days after it failed, and every request and archive of an account that was deleted, across every tenant. A row whose archive cannot be deleted is kept, so the next run tries again rather than forgetting an object. It then walks `data-exports/` and deletes every archive a day old that no row names, as a build cut off between storing an archive and recording it leaves.

```bash
eval "$(pnpm --silent export:dev-env)"
PUBLIRA_DATA_EXPORT_PURGE_DRY_RUN=true go -C server run ./cmd/publiractl job purge-data-exports
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt the access key of an object store saved with one.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`: the ambient credential for an object store saved without an access key.
- `PUBLIRA_DATA_EXPORT_PURGE_DRY_RUN`: `true` deletes nothing and reports the requests and archives the first chunk would remove, and the unrecorded archives the walk would.

The structured log records the requests, archives, and unrecorded archives deleted, whether it was a dry run, and the elapsed time.

## erase-tenants

Erases every tenant an operator asked to delete with [`tenant delete`](#tenant) or the Platform API's `DeleteTenant`, the longest waiting first: the job the worker runs every minute on a queue of its own. For each one it deletes

1. its entries in the Redis `PUBLIRA_REDIS_URL` names: the image conversions `publira server` cached of its images, and the rate limit counters charged on its behalf;
2. its rows, from every table with a `tenant_id` column but `platform_audit_logs`, a table before every table its foreign keys point at, in batches that each commit on their own. Its own audit log goes with them, and so do its closed royalty statements, its purchases, and its subscriptions;
3. its objects in the bucket saved in the platform's settings, under `tenants/<public ID>/`, `image-masters/<public ID>/`, and `data-exports/<public ID>/`;
4. its documents in the search engine saved in the platform's settings, from the index the search answers from and from one a build is filling;

and then deletes the tenant row, files `tenant_deleted` in the platform audit log, under the operator whose `tenant_deletion_requested` entry asked for it and with the tenant's public ID, name, domain, and console host, and files a `tenant_deleted` notification for every operator. From then on its hosts belong to no tenant.

```bash
eval "$(pnpm --silent export:dev-env)"
go -C server run ./cmd/publiractl job erase-tenants
```

Environment variables:

- `PUBLIRA_CONTENT_STATS_DB_URL`: dedicated connection URL, of a role that reaches every tenant. Falls back to `PUBLIRA_DB_URL`.
- `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`: decrypt the access key of an object store and the password of a search engine saved with one.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`: the ambient credential for an object store saved without an access key.
- `PUBLIRA_REDIS_URL`: the Redis `publira server` is given. Unset, the cache entries are left to expire on their own — an image conversion when its cache lifetime ends, a counter when its window does — and what each `publira server` keeps in its own memory does so in every case.

Every step deletes whatever of the tenant is still there, and the tenant row goes last, so a run can stop anywhere — on an error, a timeout, a killed process — and leave nothing half-recorded: the tenant stays marked, refused as suspended, and the next run, or the worker's next pass, takes it up again from what is left. A run that fails files a `tenant_deletion_failed` notification for every operator, once per tenant however many runs fail, and exits non-zero once it has tried every other tenant waiting. A run and the worker's pass take the same lock, so a run that finds the worker erasing does nothing. On a platform with no object store saved there is nothing in a bucket to delete, and the run deletes no object; on one whose search answers from the database there is no index document to delete.

The structured log records, per tenant, the rows erased from each table, the objects and cache entries erased, and how many tenants were erased or failed.
