# Server Agent Guide

Conventions for the Go backend module `github.com/publira/publira/server`. Prefer this file for server work; root [AGENTS.md](../AGENTS.md) remains the top-level source of truth for repo-wide agent policy. Database schema rules: [`db/AGENTS.md`](../db/AGENTS.md).

## Layout

| Path | Role |
| --- | --- |
| `cmd/` | Thin entrypoints only: `publira`, whose `server` command serves the API and image delivery and whose `worker` command is the long-lived process that schedules every recurring job — or both in one process with `server --with-worker` — and `publiractl`, the command that operates an install, including running a maintenance job by hand |
| `api/` | ConnectRPC handlers (admin / platform / public). Each package exports the registrar `publira server` mounts on a mux, never a whole listener's handler; `internal/imageserver` exports its image routes the same way |
| `internal/` | Shared business logic, middleware, storage, auth |
| `internal/db/` | Hand-written PostgreSQL integration tests for the schema in `db/migrations/` and the queries in `db/query/` |
| `internal/db/gen/` | **sqlc-generated** — do not hand-edit |
| `internal/proto/gen/` | **buf-generated** protobuf / Connect stubs — do not hand-edit |
| `config/` | Runtime config |
| `internal/testutil/` | Shared test helpers (Testcontainers PostgreSQL, a database per test or Snapshot/Restore) |

## Implementation rules

1. **Schema-first**: change API/DB contracts before handlers.
   - API: edit `proto/`, then `pnpm generate` (repo root).
   - DB: add a migration under `db/migrations/` and/or edit `db/query/`, then `pnpm generate`. `db/migrations/` is append-only; the policy is in `db/AGENTS.md`.
   - List RPC pagination is cursor-based and shared across RPCs: field names, token format, sort key rules, and the `pagination` helper are in [`proto/README.md`](../proto/README.md).
2. Keep `cmd/` thin; put real logic in `api/` / `internal/`.
3. **Every recurring background job is a River job the worker schedules**, never a cron entry, a Kubernetes CronJob, or a process on a ticker of its own. The worker is what `buildWorker` in `cmd/publira` builds, and it is the one long-lived background component: it drains the Outbox and hosts every River-backed job, so a new class of background work joins it rather than bringing a second River client, and a deployment that runs the worker needs no scheduler beside it. `publira worker` runs it as a process of its own, and `publira server --with-worker` runs the same worker inside the server's process for an install that will not scale the two apart; both host the one River client `buildWorker` starts, so a job wired into it reaches either deployment and is never wired anywhere else. The schedule, the overlap guard, and a record of each due run come with River instead of being a deployment to supervise, and `cmd/publira` only wires the jobs into the client, per rule 2. Every such job gets:
   - `UniqueOpts` over River's in-flight states. Each one spans every tenant, so two runs at once — from two worker replicas, or a pass that outlasts its interval — would write the same rows twice.
   - A queue of its own rather than River's default one, which the Outbox drain is sized for: one pass is long and rare where an outbox job is short and constant.
   - A `service.name` of its own through `tracing.Setup`, so its runs stay apart in a trace UI now that they share a process.
   - A pool of its own, on the role named for its work, never the worker's own pool: that login owns River's schema and holds `CREATE ON SCHEMA public`, which is the privilege the jobs must not have.
4. **Which family a recurring job joins follows what it answers to.**
   - A job that has to act the moment a stored instant passes — a scheduled publication, a free window boundary, a tenant's midnight — is a ticker job in `internal/tickerjobs`, on the `ticker` queue, connecting as `publira_ticker`. It runs on start and then on a short interval, so an instant that passed while the worker was down is acted on when it returns.
   - A job that rebuilds or purges a period of data is a maintenance job, connecting as `publira_content_stats` on the `maintenance` queue — or on a queue of its own when something an operator saved is waiting on it, as the catalog search index build is, so it neither waits behind the daily rebuilds nor holds them back. Its work is a settings type and a `Run` method in `internal/maintenance`, and its River kind in `internal/maintenancejobs` only wraps it. A rebuild of dated state records per tenant how far it has got (`daily_rebuild_progress`) and rebuilds every day it missed, in the chain's dependency order, rather than only the latest one. A purge drains everything past its cutoff at the moment it runs, so it needs no such record and is unique per interval instead, which keeps a restart from being another pass.
   - Every maintenance job is also a `publiractl job <kind>` subcommand (`cmd/publiractl`), the manual interface for backfilling a named date, recovering after an incident, a dry-run purge, or a one-off pass. Nothing schedules it. The correspondence is one-to-one: each subcommand is exactly one River kind in `internal/maintenancejobs`, named alike, and invokes the same `internal/maintenance` job that kind does, so a new job is an entry in both tables and an implementation in neither, and never code inside `cmd/`. It resolves `service.name` as `publira-<kind>`, the name the River kind's runs report as well; `TestJobsMatchTheWorkerMaintenanceKinds` fails when the two tables drift. `publiractl` is one binary and one image, so a new job is a new entry in its job table, never a new `cmd/` directory: per-job directories multiply the Docker matrix and the registrations in the `verify:docker:full` script in `package.json` and `scripts/ci-plan-jobs.sh`.
   - Ticker jobs get no `publiractl job` subcommand. A ticker job acts on every instant that has passed each time it runs, the first run after the worker starts included, so a manual run could do nothing the worker does not.
   - The correspondence binds the `job` group only. A `publiractl` command outside it — an install's own operation, such as creating a tenant — is not a worker job and is not held to it.
5. Never commit hand-edits to generated output. Regenerate instead. Every generator in this module writes into a `gen/` directory under the `internal/` package it belongs to — buf into `internal/proto/gen/`, sqlc into `internal/db/gen/`, the locale registry into `internal/locale/gen/` — so no file outside one is generated and the rule needs no list of file names.

## UI locale: no default

`internal/locale` has no `Default`, and adding one back under any name is forbidden. `locale.Resolve` reports `ErrUnresolved` for a stored value naming no supported code, and every caller fails on it: an RPC with `internalError` (`CodeInternal`), the invitation job with `Permanent`. Never with another language — a wrong locale shows the reader a page they cannot read and hides the fault that produced it.

The contrast with `tenanttz.Default` is deliberate: a timestamp rendered in the wrong zone is off by hours and still legible, so the time zone keeps its last-resort constant.

Each path takes the locale from the row it is about — `tenants.default_locale` for anything tenant-facing, the job payload for work that has no such row. `platformconfig.DefaultLocale` answers the platform console's own display language and stands in for no other row; tenant creation takes the locale from its request, and `CreateInitialUser` from the operator's choice on the setup screen.

The one empty answer is `CheckSetupStatus` on a platform whose settings row does not exist yet: nothing has been saved, and the setup screen negotiates its first language from `Accept-Language`. A row that exists and names no supported locale is not that state and fails like every other read. Resolve the locale before anything that fails retriably, too — the invitation job does it before the SMTP settings, so an outage cannot disguise a locale no retry can fix.

No lint covers this. The read paths are in `api/*/`, `internal/outbox/`, and `internal/platformconfig/`; the frontend half of the same rule is the **UI locale** section of [`apps/AGENTS.md`](../apps/AGENTS.md).

## A mail's own words are the catalogs', not the renderer's

`emailrenderer` answers with the HTML part of a mail and nothing else. The subject line and the plain-text alternative are composed in `internal/outbox` out of `locales/*.json`, through `locale.Message` and `locale.FormatDateTime` over the tables `scripts/locales/generate-locale-registry.ts` compiles into `internal/locale/gen/`. Putting a subject back into `RenderEmailResponse` would make a separate service the only source of one again, and a mail unsendable for as long as that service is down.

The same reasoning makes the renderer optional: a worker started without `PUBLIRA_EMAIL_RENDERER_URL` delivers the text it composed and calls nothing, and no default URL may be reintroduced — one would point every deployment that runs no renderer at a service that is not there.

For the same reason a mail the renderer refuses with `invalid_argument` goes out as that text, with a warning in the log, rather than failing: the renderer judged data that is the same on every attempt, and a retry would only spend the event's budget and leave the recipient with nothing. A renderer that is down, or that answers with no HTML, is still a failure to retry.

A template is therefore two halves added together: the React component under `packages/email-templates`, and the entry in `emailTemplates` (`internal/outbox/email_copy.go`) naming, in order, the catalog keys its lines are read from. A mail whose template has no entry there fails permanently rather than going out with no subject.

The data a handler fills a template with is built by a function of its own, such as `purchaseReceiptEmailRequest`, called by the handler and by `TestEmailDataContract`. That test writes what every builder produces to `packages/email-templates/testdata/server-email-data.json` and fails while the file is stale; the package's `server-data.test.ts` runs each entry through its template's schema. A builder that gains a branch or a field gains a case there, and the file is rewritten with `go test ./internal/outbox -run TestEmailDataContract -update`, never by hand.

No lint covers this — nothing can compare a React component against a list of message keys. `TestEmailCopyCoversEveryTemplateInEveryLocale` is what fails when a catalog is missing one of them.

## Every admin RPC names the weakest tenant role it admits

A tenant's console staff hold one of three roles, ranked the way `auth.ResolveTenantRole` ranks them, and every `publira.admin.v1` RPC is placed at one of them as its level: the weakest role it admits, every stronger role included.

| Level | Helper | What is placed there |
| --- | --- | --- |
| `tenant_admin` | `requireTenantAdmin` | Members and invitations; every write to a tenant setting, the site settings and the branding included; email, payment, push and sign-in integrations, reads and writes alike; reader accounts and anything that shows their addresses, the contact inbox among them; access tickets; royalties and their exports, and changing the share a credit is paid, which decides them; the audit log; deleting an episode or a series, which takes what readers left on it with it, and deleting a label, a creator, or a page |
| `tenant_editor` | `requireTenantEditor` | Every other write to the catalogue (series, episodes, credits, free windows, creators, labels, genres, creator roles), to pages, and to announcements, and the moderation of comments |
| `tenant_auditor` | `requireTenantAuditor` | Every read an editor needs for that work, which a tenant_auditor may make too: the catalogue, pages, announcements, comments and their reports, the dashboard and engagement, and the tenant's own settings, which every member of staff may see but only a tenant_admin change |

Place a new RPC by asking these in order. Does it read or write something only a tenant_admin may see — a credential, a reader's account or address, money, the staff list, the audit log — or change how the whole tenant behaves? Then it is `tenant_admin`, whether it reads or writes. Otherwise, does it write anything? Then `tenant_editor`. Otherwise it is `tenant_auditor`. Marking one's own notifications read is the one write at `tenant_auditor`: the bell belongs to the person it rings for, and every member of staff gets one.

The handler calls its level's helper itself, exactly once, rather than through a helper of its own, and the RPC's proto comment ends with the same level as `Minimum role: tenant_<level>.`. `TestEveryAdminRPCRequiresItsLevel` reads both and fails on an RPC that calls none, calls more than one, or disagrees with its proto; `TestDBEveryAdminRPCRefusesTheRolesBelowItsLevel` calls every RPC as each role against a database. `AdminAuthService` RPCs that run before a session exists or act on the caller's own account — signing in, the password, the address, MFA — carry no level and are listed in that test; the ones in it that touch the tenant's data have a level like any other.

`requireTenantAuditor` is also the one helper the web apps' service credential passes. Which procedures that credential may call is decided before any handler, by `serviceProcedures`, and `TestServiceProceduresAreAuditorReads` keeps every one of them a `tenant_auditor` read.

A tenant's API key passes all three helpers, since what it may call is decided before any handler too, by `apiKeyProcedures` and the key's scopes. `TestAPIKeyProceduresKeepToTheirScopes` keeps the read scopes to reads and `catalog:write` to `AdminSeriesService`'s `tenant_editor` writes, so placing an RPC at a level never opens it to a key; listing it in `apiKeyProcedures` does.

A level gates the RPC, not what is in the answer or in every field of the request: an RPC may still leave a field out for a weaker role, the way `GetCreator` answers the reader accounts linked to a creator to a tenant_admin alone, and refuse a change to a field a weaker role may not make, the way a credit write is `tenant_editor` while the share on the credit is money and a tenant_admin's. A save of credits by an editor or an API key is refused when it would leave any credit paid other than before, which `refuseCreditShareChange` checks against the stored credits rather than against the shares the request names, since dropping a paid credit or moving it onto someone else changes a payout as surely as a new share does.

## Every platform RPC names what it asks of its caller

Every `publira.platform.v1` RPC has an entry in `platformProcedures` (`api/platformapi/authorization.go`), which the interceptors read before any handler runs:

| Entry | What it admits | What is placed there |
| --- | --- | --- |
| `platformWriteRole` | An operator session of `platform_operator` or `platform_super_admin` | Every RPC that changes shared platform or tenant state, a connection test against a service the settings name included |
| `platformAnyRole` | An operator session of any role, `platform_auditor` included, and the web apps' service token for the reads in `serviceProcedures` | Reads, the audit log and its export, and the caller's own notifications |
| `platformOpen` | No session | Signing in, the first-run setup, the links in the mails they send, and the RPCs beside them in `PlatformAuthService` that check the signed-in operator's own session in the handler |

Both interceptors refuse an RPC the map does not name, or names for the other one, so an RPC added without an entry fails closed. `TestEveryPlatformProcedureIsClassified` fails on an RPC the map does not name, `TestPlatformWriteProceduresRefuseTheAuditor` calls every `platformWriteRole` RPC as a `platform_auditor`, and `TestDBPlatformOpenProceduresWithoutCredentials` lists every `platformOpen` RPC with the code it answers a caller without credentials. A handler that needs more than its entry, as the operator management RPCs need `platform_super_admin`, checks that itself.

The RPC's proto comment ends with the weakest role it admits, as `Minimum role: platform_<role>.`, or `Minimum role: none.` for a `platformOpen` RPC that needs no session. `TestEveryPlatformRPCNamesItsMinimumRole` holds the line to the entry, to `superAdminRPCs` for the ones that check `platform_super_admin` themselves, and to `sessionlessProcedures` for the ones that need no session.

No lint covers which entry an RPC belongs in; that is a review judgement.

## Every public RPC says whether it needs a session

A `publira.v1` RPC's proto comment ends with `Authentication: required.`, `optional.`, or `none.`, as [`proto/README.md`](../proto/README.md#who-may-call-an-rpc) defines them. `TestEveryPublicRPCNamesItsAuthentication` reads the handler's source: one that reaches `currentUserFromSession` is `required`, one that only verifies a session through `authenticateAccessToken` or `verifyAccessToken` is `optional`, and any other is `none`. A handler that has to refuse a guest therefore goes through `currentUserFromSession`.

## A console RPC a stolen session must not reach asks for a re-authentication

A console session lives a day, so a session alone is not proof that the person using it is the one who signed in. An RPC whose effect would outlast the session, or reach past the tenant, therefore asks for a recent re-authentication as well: a step-up token, which `Reauthenticate` answers for the account's password, proof of one of its second factors, or a fresh ID token of a Google or Microsoft account linked to it for the console, sent in the `Publira-Step-Up` header beside the session. The token is bound to the session, the account, the tenant, and the credentials version, and lives `auth.StepUpTokenTTL`.

Place an RPC there by asking whether, made by someone holding nothing but the session, it would do one of these:

| What it does | What is placed there |
| --- | --- |
| Gives someone a way into the tenant that outlasts the session | Giving a console role at once or by invitation, changing one, issuing an API key |
| Points the tenant's money, mail, events, or sign-ins somewhere else, or replaces a credential the tenant holds with another service | The payment providers and the app store settings, the SMTP, inbound mail, and mail event settings, push credentials, the Apple, Google, and Microsoft sign-in settings of the site and of the console, whether the console takes a password, whether it accepts a provider's second factor in place of its own, a webhook endpoint's address and its signing secret |
| Moves money out | Refunds |
| Takes a reader's account, or what protects it, away from its owner | Deleting a reader, removing a reader's multi-factor authentication |

A read is never placed there, and neither is a write that only takes something away from the person holding the session — revoking a key, removing an endpoint or a member, cancelling an invitation — since each is undone by the owner, and the owner reaches for them first after a session is lost. A change to the caller's own sign-in — the password, the address, a second factor, a linked provider account — asks for its own proof in its own request and is not placed there either.

The RPC goes in `stepUpProcedures` (`api/adminapi/step_up.go`), which is checked before any handler runs, and its proto comment carries `Requires a recent re-authentication.` on the line above its level. `TestStepUpProceduresMatchTheirProtoComments` fails when the two disagree, when such an RPC is not at `tenant_admin`, and when an API key or the web apps' service credential could call it, since neither has a password to re-authenticate with. Every one being at `tenant_admin` is what lets a weaker role reach the handler's own refusal instead of being asked for a password that would not admit it.

The Platform Console's session is held to the same rule, and reaches further: what it changes is the install, or any tenant on it. `PlatformAuthService.Reauthenticate` answers a step-up token for the operator's password, a code from their authenticator, or a fresh ID token of a Google or Microsoft account linked to them, bound to the session, the operator, and the credentials version, and read from the same header. Place a `publira.platform.v1` RPC there by asking the same question:

| What it does | What is placed there |
| --- | --- |
| Gives someone a way into the platform or a tenant that outlasts the session | Creating an operator, changing an operator's role, creating a tenant with its first admins, giving a tenant console role at once or by invitation, changing one, changing the hosts a tenant's sign-in links point at, changing the Google and Microsoft clients operators sign in through, turning the password sign-in off or on, and accepting a provider's second factor in place of the console's |
| Points the install's mail, files, or search somewhere else, or replaces a credential it holds with another service | The SMTP, storage, and search settings |
| Takes away what protects every account, or what records what was done | The platform policy, the retention defaults |
| Takes away what cannot be given back | Deleting a tenant, deleting a reader, deactivating an operator |

The exclusions are the tenant console's: a read, a write the owner undoes — suspending and resuming a tenant, a reader, or an operator, removing a member, cancelling an invitation — and a change to the operator's own sign-in. The RPC goes in `stepUpProcedures` (`api/platformapi/step_up.go`) with the least role its handler admits, so a weaker role reaches the handler's own refusal, and its proto comment carries `Requires a recent re-authentication.` on the line above it. `TestStepUpProceduresMatchTheirProtoComments` of that package fails when the two disagree, when such an RPC is not a `platformWriteRole` one, and when the service token could call it.

No lint covers which RPCs belong in either list; that is a review judgement.

## A public RPC answers one refusal with one code

The web apps and the mobile app branch on the Connect code alone, so a refusal the public API answers with one code in one RPC and another in the next is a branch every client has to get right twice. Each of these situations has one code in every `publira.v1` RPC:

| Situation | Code |
| --- | --- |
| A record the caller cannot see — missing, of another tenant, unpublished, or not listed on the calling surface | `not_found`, as one answer for all of them, so the refusal does not say which |
| A value outside a list the tenant keeps, such as a tip amount it does not take | `invalid_argument` with a field violation on that field, like any other value refused as malformed or out of range. `failed_precondition` is for the state of the tenant or the record, such as a tenant that takes no tips |
| A webhook or store notification whose signature, token, or certificate chain does not verify, and an unsigned one that names nothing of the tenant's | `unauthenticated`. A payload that verifies but cannot be read, or names another app or tenant, stays `invalid_argument`. The storefront answers an inbound email provider 401 with the challenge SNS waits for, and a payment provider 400, since it has no credentials to answer a challenge with |
| An RPC that requires a session, called without one | `unauthenticated`, whatever else is wrong with the request: `currentUserFromSession` is the first thing the handler does, before any field of the request is read |

No lint covers this; the handler tests assert the code each RPC answers, and a new refusal is checked against this table in review.

## A role variable resolves on its own, and no one else's

Each connection is made with the dedicated PostgreSQL login named for the work it does, read from that role's own `PUBLIRA_*_DB_URL` and falling back to its development URL. `PUBLIRA_DB_URL` is not a link in that chain: it is the migration tooling's connection and the superuser locally, so a process that falls back to it runs with more privilege than the role it was given, in exactly the deployment where the variable was forgotten. Failing to authenticate on a development password is the better outcome, and it is what every server already does.

Neither may one chain reach into another's variable. A shared fallback looks harmless while both happen to run on the same connection and turns into a silent role change the day either one is repointed. The `publiractl job` subcommands are the one place a chain runs several variables deep, and it stays inside the jobs' own names before passing through `PUBLIRA_DB_URL` and ending, like every other chain, at its role's development URL.

The rule is about roles rather than about processes, and the two processes show why. `publira worker` opens a pool for its ticker jobs (`PUBLIRA_TICKER_DB_URL`) and another for its maintenance jobs (`PUBLIRA_CONTENT_STATS_DB_URL`) because the login that owns River's schema is not the one either should write with, and neither is the other's. And `publira server` serves all three Connect namespaces and therefore opens a pool per login — `PUBLIRA_PUBLIC_DB_URL`, `PUBLIRA_ADMIN_DB_URL`, `PUBLIRA_PLATFORM_DB_URL` — picking the pool by the namespace the procedure path names, and answering an image on the public or the admin pool by the host it arrived on. Three chains in one process are still three chains; sharing a pool between namespaces would hand `publira.v1` the reach of `publira_platform` across every tenant, and the image routes get no pool of their own because they answer as logins the process already holds. A server given `--role` opens the chains of its roles and no others — `--role storefront` the public one alone — so a read a namespace makes has to stay on that namespace's own pool, the platform's settings it needs included, or the role that serves it would need a second login. A worker given `--queue` likewise opens the chains its queues' jobs connect as, beside `publira_outbox`, which River itself connects as — `--queue outbox` that one alone — so a job has to stay on the pool of its own family. `publira server --with-worker` holds all six chains for the same reason, or those its roles and its queues need, and shares none of its pools between the server and the worker.

Adding a role means adding it to `db/seeds/baseline/000_rls_bypass_role.sql` with the grants that process needs and to `dbroles.LoginRoles`, giving it a development password in `db/seeds/dev/000_role_passwords.sql`, pointing local development at it (`scripts/dev-env/lib.sh`, `e2e/scripts/lib.sh`, `e2e/bootstrap/scripts/lib.sh`), and updating the **Database users** table in [README.md](README.md). A role that only production uses is a role whose grants are first exercised on a deploy.

No lint covers this — the variable names are strings in each `cmd/` entrypoint.

## A secret is handed over as a file

A secret — a password, a key, a token, a connection URL that carries a password — reaches a process as a file by default: the file a variable's `_FILE` form names (`PUBLIRA_AUTH_JWT_SECRET_FILE=/run/secrets/auth-jwt-secret`), read through `internal/secretenv`, or the file a `publiractl` command's `--<name>-file` flag names, declared through `commandFlags.Secret`. An environment variable is inherited by every process started from the one that holds it, and is read back from `/proc/<pid>/environ`, from `docker inspect` or the orchestrator's description of the task, and from a crash report or a diagnostic dump that records the environment; a file can be made readable by the one user the process runs as, and kept on a tmpfs.

The variable itself, and `--<name>-env`, stay as the fallback for a platform that can pass a secret no other way, such as Amazon ECS, and everything that names the choices presents them in that order: a README and a `docs/` page give the file first and the variable as that fallback, a usage text lists `--<name>-file` before `--<name>-env`, and an error that asks for a missing secret names the file form first. None of them presents the two as equal options, or lists only what the variable makes easier. A new secret gets both forms, and no command-line flag that takes the value itself, which `ps` and the shell history would show.

Enforced in part: `TestRunGroupHelpNamesTheVariableLastAsTheFallback` holds `publiractl`'s usage to that order, and `commandFlags.Secret` declares no flag that takes the value. Whether a variable is read through `secretenv.Lookup` at all, and how prose or an error message orders the choices, no lint covers.

## A storefront read reaches the replica only where it is listed

`PUBLIRA_PUBLIC_DB_REPLICA_URL` gives the storefront a second pool on a hot standby, as the same `publira_public` login, and nothing is answered there by default. A `publira.v1` procedure is answered on it only when `replicaProcedures` (`api/publicapi/replica_reads.go`) lists it, and only for a request that carries no credential. List a procedure by asking, in order: does it write anything? Then never. Does its answer depend on who is asking — a `ListMy*` or `GetMy*` read, or an access state such as `GetSeriesEpisodeAccess`? Then never. Is it a sign-in path? Then never. Otherwise it is a read of the published catalog, and it may be listed. An image route reaches the replica through `SiteDB.Reads` on the same terms: a route that reads a credential, as the episode body does, opens `SiteDB.Tenants`, and so does the blurred preview for a request that carries a previewed media token.

`internal/readreplica` is what keeps the lag out of sight, by answering on the replica only once it has replayed everything the primary had committed when the request arrived; a listed handler adds nothing for it. The replica variable has no development default and falls back to nothing: unset is no replica.

`TestReplicaProceduresAreCatalogReads` checks the list against what a procedure's name gives away, and `TestDBReplicaProceduresWriteNothing` calls every listed procedure against a standby, which refuses any write, so a listed procedure missing from its table fails it as well.

## A maintenance read reaches the replica only where it reads content_events

`PUBLIRA_CONTENT_STATS_DB_REPLICA_URL` gives the `maintenance` queue, and the `publiractl job` subcommands of the same jobs, a second `publira_content_stats` pool on a hot standby, and a job reads on it only where `maintenance.Deps.Replica` says it does. A read joins that list by asking, in order: is it a write, a lock, or a record of progress? Then never. Does the job act on what it read — the projection writing the reads it has not projected, a purge deleting what it found? Then never: the read is the write's own condition, and splitting the two across servers would let another write land between them. Is it a read of `content_events` by a rebuild that replaces rows of its own with what it read? Then it may be listed, and it reads through `readreplica.Pools.CaughtUp` in the rebuild's transaction on the primary, after its lock. The search index build stays off it as well, because it counts on the order of the `catalog_index_sync` events the worker drains from the primary.

`readreplica.Pools.CaughtUp` keeps the lag out of the rows the same way `Acquire` does for the storefront, with a wait sized for work nobody waits on. A rebuild is not given a rule of its own for a day that has ended: a late projection, a hidden comment, and a deleted account all change a past day, and a replica that has not replayed them would rebuild it without them.

`TestDBRebuildsOnAReplicaWriteThePrimarysRows` runs the rebuilds against a standby that catches up during the wait and one that does not, and fails when either writes rows other than the primary's, or when the reads of `content_events` land on the wrong server.

## Stored objects must be named by a row the sweep knows

The orphan image sweep — `maintenance.purge_orphan_images` on the worker, and `publiractl job purge-orphan-images` by hand — treats the database as the authority over the bucket: it walks every object under `tenants/` and, for the masters of uploads, `image-masters/`, and deletes the ones no variant row `ListReferencedObjectKeysAcrossTenants` (`db/query/storage.sql`) reads names. A new upload path that writes under either prefix without a row in one of those tables therefore has its objects deleted a day later, silently.

So a new kind of stored object either records its key in one of the existing `*_image_variants` tables, or brings its own table and a clause in `ListReferencedObjectKeysAcrossTenants` (`db/query/storage.sql`) — never a bare `Upload` with the key kept somewhere else. Where the row points at an image an entity elects (an icon, an eye catch), add the matching `DeleteUnreferenced*ImagesAcrossTenants` query too, so a replaced image's row stops protecting its objects.

An aggregate that carries an image in that shape — the owner, `<owner>_images`, `<owner>_image_variants` — stores, replaces, and reads it through `internal/ownerimages`, contributing an `ownerimages.Owner` over its own generated queries rather than another copy of the upload sequence. The package keeps the object key layout the sweep and the image routes rely on, so a new owner gets it without spelling it out.

`TestTheOrphanImageSweepReadsEveryTableWithAnObjectKey` in `internal/db` fails on a table with an `object_key` column that `ListReferencedObjectKeysAcrossTenants` does not read. Nothing catches a key kept in a column of another name, or in no row at all. A new image table also gets a live and a replaced image in `TestDBReclaimerRun`. The reclamation logic is `internal/orphanimages`, documented in [`cmd/publiractl/README.md`](cmd/publiractl/README.md).

## A reader-writable RPC charges the shared flood control

Every public RPC a signed-in reader writes through spends an allowance before it reaches the database: `chargeReaderAction` in `api/publicapi`, over the counters in `internal/ratelimit`. Adding one is an action name and its rules in `reader_guards.go`, its limits in the platform policy (`internal/platformpolicy`, stored in `platform_policy_config` and edited through `PlatformPolicyService` and `publiractl policy set`), and the charge in the handler — never a limiter of its own or an environment variable, either of which would be a second policy an operator has to find before they can raise a limit.

A public RPC that writes nothing but sends a request on the tenant's credentials — a checkout started with the tenant's payment provider — is charged the same way, because what one reader can use up there is the tenant's request quota with that provider. An idempotency key does not stand in for the charge: it makes the provider answer a repeated request with what it made before, and the request is still sent. Several RPCs that spend the same quota share one action, so rotating between them buys a reader nothing.

An RPC that stores something a reader can repeat verbatim also claims that text for the window, so the same body arriving twice is refused rather than stored twice.

`FinishPasskeyRegistration` is the one public RPC that writes on a session and spends nothing, because it spends the ceremony `BeginPasskeyRegistration` stored, and that begin spent the passkey allowance. `TestEverySessionWriteSpendsAnAllowance` in `api/publicapi` holds every other one to it: each public RPC that takes the reader's session has to reach a charge, or be listed there as a read or as an exception named here, so a write added without one fails the test.

The counters live in Redis when `PUBLIRA_REDIS_URL` names one and in this process when it does not, and a Redis that stops answering falls back to the in-process counters rather than to no limit: a rate limiter that fails open is one an outage turns into the flood it was there to stop.

The step-up password check is charged differently, and not as one of those actions. `ChangePassword`, `DeleteMe`, `RequestEmailChange`, `BeginPasskeyRegistration`, `DeletePasskey` and `UnlinkIdentity` ask for the account's password on top of the session, in the tenant console's and the Platform Console's `ChangePassword` and `RequestEmailChange` as on the storefront, and so do each console's `Reauthenticate` and the Platform Console's `LinkIdentity` and `UnlinkIdentity`. Every RPC that does spends the account's step-up allowance through `loginguard.Guard.ChargeStepUp` — one budget for all of them, because a budget per RPC would hand a guesser one of each to rotate between. The multi-factor authentication RPCs of the public API spend the same one for every code they check, `VerifyMfa` at sign-in included, since a code is a secret of the account as its password is. The charge goes **after the checks that refuse on what the caller typed and before the verification**, so a request those refuse costs nothing and an attempt past the limit costs no bcrypt and reaches no row, and a verification that succeeds clears the count through `ClearStepUp`: the limit is there for the caller who does not know the password, and that caller never gets that far.

The allowance lives in the login guard rather than among the reader actions because the storefront and the tenant console check the password of the same account, and `publira server` hands every API it serves the one guard: the scope is the tenant's id for both, as it is at sign-in, and `loginguard.PlatformScope` for the Platform Console. Counters kept in two limiters would be two budgets whenever no Redis is named.

A public RPC a **guest** may write through charges a second action keyed on the caller instead of on an account, through `chargeClientAction`: there is no account to hold a budget, so a limit that only knew accounts would be no limit at all. `SubmitContactMessage` is the one that does, and it spends both — the client's whoever is asking, and the account's on top when there is one — so signing up does not widen what one client may send. The client's key leaves the tenant out, the way `mailguard`'s origin allowance does, because what it bounds is one caller spreading the same traffic over every storefront on the platform.

A notification of a payment provider that signs none — `ProcessPaymentWebhook` for a provider whose `Declaration.SignatureHeader` is empty — is the same kind of request, sent by nobody signed in, and is held to two things before the provider reads anything of it from its API on the tenant's credentials. It spends the client's `actionPaymentWebhookFromClient` allowance, keyed on the tenant as well as the client, because the provider's own servers send every tenant's notifications from the same few addresses; and it must name something of the tenant's through the provider — a checkout it started, a payment a purchase recorded or a checkout kept, or, while one of its checkouts can still be paid and keeps none, any payment — or it is refused as an invalid signature. That is why such a provider is a `paymentprovider.UnsignedNotifier`, which says what a notification names without calling out, and declares stored checkouts, which the subject is held to; `NewRegistry` panics on one that is not.

A reply mailed back to a contact message is written by nobody signed in and posted by the mail provider's servers on every sender's behalf, so neither an account nor a client can hold its allowance. `ProcessInboundEmailWebhook` charges the message it stores the reply under and the tenant, through `chargeInboundReply`, once the reply is known to be storable and before the write, and gives both back when the write stores nothing. A reply past either is acknowledged and dropped rather than refused, because the provider would deliver a refused one again.

Beyond that test's lists, no lint covers this — nothing can tell an RPC that writes on a reader's behalf from one that does not, or one that asks for a password from one that does not.

## A cache invalidation is recorded before anything sends it

A write that leaves a Next.js cache entry stale goes through `revalidate.Requester`, never through `revalidate.Client` directly: the client is the sender, and the two places that drive it are the requester's own immediate attempt and the outbox handler behind it. `Record` writes the tags down as a `next_cache_revalidation` outbox event, on the querier of the write it answers for, so a handler inside a transaction commits the debt with the row it is about and a rollback takes both. `Send` then attempts the drop on a context of its own, off the caller's goroutine, and marks the event done once every app has answered.

The order is the whole rule: record first, on the write's own querier, and send only once that write has committed. A send before the commit fills the cache back up with the answer the write is replacing, and a record after it is a drop a crash can lose — which is the state this replaced, where the row committed and an HTTP call nothing remembered followed it. A record that fails inside a transaction fails the handler and rolls that transaction back, rather than committing a write whose drop nothing owes; a record that fails after the commit is only logged, because there is nothing left to undo.

A caller that marks work done on the strength of the invalidation — the free window boundaries, the day roll — keys that on the record rather than on the send, because the record is what guarantees the drop will happen. A caller inside the `worker` process itself records and stops there: the drain that sends it is seconds away, and `publira_ticker` may insert an outbox event and not update one, so an attempt from there could not be marked done and would be sent twice.

A write that `publiractl` can make as well records through `revalidate.RecordDeferred` instead, on the same transaction and for the worker alone to send. `publiractl` reads no revalidation secret from its environment, so it holds no client and could build no requester, and only the worker knows whether revalidation is on, so the record is made either way. The time it names is for a drop whose source is still cached in the API process for a while after the write: sent at once, it would only refill the entry with the answer the write replaced.

No lint covers this. `revalidate.Client` has to stay exported for the worker's handler, so nothing can tell a handler that took one from the worker that owns it.

## A change writes its audit entry with the change

A console RPC that changes state writes the success entry of the change with `auditlog.WriteTenant` or `auditlog.WritePlatform` on the querier of the transaction that makes it — in `adminapi` through `writeChangeAudit` or `writeTenantSettingAudit`, inside the `writeAndRevalidate` closure or before the handler's own `Commit` — and an entry that cannot be written fails the RPC and rolls the change back. A handler whose write runs outside a transaction opens one for the write and its entry. An export changes nothing but hands data out, so it writes its entry the same way before answering, and answers no file without it.

The `auditlog.Recorder` that `recorderFor` answers is for the entries that accompany no change: a refusal, a failure, a connection test. In production it is `auditlog.AsyncRecorder`, which writes after the request has answered and drops an entry when its queue is full, its retries run out, or the process stops; a change recorded through it can stand with no entry saying who made it.

A save that leaves every value as it was writes no entry: it is not a change anyone has to answer for, and an entry for it would bury the ones that are.

`TestAdminRecorderCallersRecordNoChange` lists every `adminapi` function that reaches the recorder with the reason it changes nothing, and fails on one it does not list. Whether a listed function still records only refusals and failures is a review judgement.

## A form that mails an address charges the mail guard

An RPC that queues mail for an address the request has not authenticated spends two allowances first, through `internal/mailguard`: one held by the mailbox, one held by the request's origin. `CreateUser`, `RequestEmailVerification`, `RequestPasswordReset` and `RequestEmailChange` all do, on every API surface that has them, and so does `SubmitContactMessage`, whose acknowledgement goes to the address the sender typed, unless that is the confirmed address of the signed-in account. A new form of the same shape is a `Guard.Allow` call with the tenant's id as its scope — `mailguard.PlatformScope` for the console that has no tenant.

The charge goes **as late as it can and still be before the first write**, and never after one: an attempt refused after a write would leave the outbox an event the worker has to recognize and drop. Every check that can reject the request without mailing anything therefore runs first, because an allowance spent on a request that sends no mail is one the mailbox it names cannot spend on its own password reset. `RequestEmailChange` is where that bites: it answers an address that already has an account with `already_exists` and mails nothing, so charging before that lookup would let any signed-in caller burn the allowance of every address they can name.

The exception is the forms that answer a registered address exactly as they answer a free one — `CreateUser`, `RequestEmailVerification`, and `RequestPasswordReset` on all three API surfaces. Their handlers never look the address up: they charge the guard, record the request as an outbox event as their only write, and leave it to the worker to decide which case the address is in, so neither the answer nor the time it takes depends on it.

A caller over either allowance gets `resource_exhausted` with `Retry-After` and nothing else. The refused request is charged to neither allowance, since it sends no mail.

An RPC that mails several addresses in one request charges them through `Guard.AllowEach`, which charges nothing at all when any one of them is refused.

Mail a session-bearing RPC sends to the account's own confirmed address — a password-changed notice, an email-changed notice — is not this: there is an account to attribute it to and no arbitrary recipient to aim.

No lint covers this — nothing can tell an RPC that queues mail for an address the caller chose from one that queues it for an address already on file.

## Sign-in charges the login guard

An RPC that checks a password against an address the caller typed — `Login` on all three API surfaces — spends its allowances first, through `internal/loginguard`: one held by the request's origin, and the address's within its scope. The scope is the tenant's id, which the storefront and the tenant console share because they sign in the same account, or `loginguard.PlatformScope` for the Platform Console. Which of the address's allowances an attempt spends depends on the request's `device_token`: one the address's previous sign-in from that device answered spends that device's own, and any other attempt spends the address's at the request's origin and the one every such attempt at the address shares. No allowance a stranger can spend is one the owner's device depends on, so the limit cannot be used to lock an account out.

The charge goes **before the address is looked up**, so the refusal — `resource_exhausted` with `Retry-After` — is the same whether or not an account holds the address, and an attempt past the limit costs no bcrypt and reads no row; the device token is checked by its signature alone for the same reason. Once the password verifies, the handler calls `Attempt.Verified`, whatever it answers after that: the attempt's own count is cleared and what it spent of the others refunded, so what every allowance counts is the guesses. The `LoginDevice` it answers goes on every response that carries the password's success, a challenge for the second factor included.

An attempt the guard lets through runs **one bcrypt comparison whatever the address holds**, so that the time a refusal takes does not tell a registered address from a free one. Where no account holds the address the handler calls `auth.RejectPassword` before answering; `auth.VerifyUserPassword` does the same for an account that has no password; and a check that can refuse a found account without the password — the Platform Console's role — runs after the comparison rather than in its place.

The `FinishPasskeyLogin` of the tenant console and of the Platform Console checks no password and names no address, so it spends the origin's allowance alone, through `Guard.BeginFromSource`, and the account its passkey names is held by the lock of its second factors.

A new RPC of the same shape joins this guard rather than charging a limiter of its own. The step-up check behind a session is not one: it has an account to charge, and spends `Guard.ChargeStepUp` instead.

No lint covers this — nothing can tell an RPC that checks a password against a typed address from one that does not.

## The worker handles what the previous server writes

An upgrade rolls the workers and the servers of two releases in any order, so the worker of each release drains outbox events that the other's server wrote. A handler therefore keeps accepting every event type and every payload the newest release writes: a type's handler is removed only once the newest release no longer writes the type, and a payload field a handler starts to need has a fallback for an event written without it.

The other direction is the worker's own. A worker that meets an event type it has no handler for leaves the event pending, charging it no attempt, for a worker of the newer release to claim, and marks it dead only once the event is older than the window `deferUnknown` keeps. The worker of the release before therefore never loses an event of a type only the new release writes, and adding an event type asks nothing of it.

A new value in an event of a type both releases handle is left the same way. A handler that meets a value it does not know — in the payload, or in the row the event refers to, such as an announcement's `delivery` or its audience's `version` — returns `Unrecognized(err)` rather than `Permanent(err)`, and the worker leaves the event for the newer release's worker within the same window. What it answers `Unrecognized` for is a value a later release can add: an enum value, a version above its own, a condition type. A value no release writes, such as a version below its own or a malformed field, stays `Permanent`. A release that starts writing a new value therefore does not wait a release for it, provided the release before already answers `Unrecognized` for it.

No lint covers this: nothing records which release last wrote an event type or a value.

## A new outbox event type ends in the channel it reaches a person through

The type is what the worker's logs and metrics call an event by, so it says on its own what the event is about and how it is delivered: `<subject>_<event>_<channel>`, such as `contact_message_reply_email` or `comment_approved_notification`. The channel is what the type's handler does:

| Ending | The handler |
| --- | --- |
| `_email` | Sends a mail, and writes no `notifications` row |
| `_push` | Sends a push message, and writes no `notifications` row |
| `_notification` | Writes `notifications` rows, whether or not it also sends the mail about them, as `episode_review_returned_notification` does |

A type whose handler reaches nobody itself names the work in place of an event and a channel, `<subject>_<work>`, such as `payment_refund_follow` or `reader_signup_request`, and uses none of the three endings.

The rule is for new types. An existing name that does not follow it, such as `purchase_receipt`, `subscription_started`, or `member_push_notification`, is a leftover rather than a precedent, and is not renamed in one change: `outbox_events` rows hold the old name, and so do the servers of the release before. A rename takes two releases. The first writes the new name and keeps the old one's handler registered, and the second removes that handler. Until then, a SQL function that lists the old name, such as `outbox_strips_on_finish`, lists both. An idempotency key usually begins with the type, so the first release also keeps the old prefix in the key wherever a repeat under the new one would tell somebody twice.

No lint covers this: a handler does not declare which channel it uses.

## An outbox handler's failure says who can clear it

What a handler returns decides what the worker does with the event, and the choice is made by asking who or what can make the next attempt succeed:

| Return | When | What the worker does |
| --- | --- | --- |
| `nil` | The work is done, or the install has switched it off for good, so nothing on the other end would ever take it: revalidation without `PUBLIRA_REVALIDATE_TOKEN`, the search index on the `sql` backend. Also when what the event is about was deleted, or no longer wants it, before the worker reached it: an account, a token or change request, a contact message or entry, a payment, a purchase, a review round. That is ordinary operation, so the handler logs it with `logDroppedEvent` and returns `nil` | Marks the event done |
| `Permanent(err)` | Nothing will ever make it succeed, and someone has to find out why: a payload that does not decode or disagrees with its event, a tenant that is gone, a locale that does not resolve, an answer from the other end that refuses it for good, a deadline that has passed | Marks the event dead at once |
| `Undeliverable(err)` | A mail's recipient cannot receive it: the SMTP server refused the address with a `5yz` reply, or it is not an address. `deliverEmail` returns it by itself; a handler that mails several people passes over that one and goes on | Marks the event done and logs a warning: a bounce is not the install failing, and no requeue would deliver it |
| `Unrecognized(err)` | The payload, or the row the event refers to, holds a value only a later release writes, such as an announcement `delivery` or an audience `version` this release does not know: **The worker handles what the previous server writes** says when | Hands it back after `UnknownTypeWait`, charging no attempt, and marks it dead once it is older than the window an unknown event type waits |
| `Blocked(err)` | It cannot go on until an operator or a tenant changes something, and the event stays owed until they do: a dependency the worker was started without, such as its database, the SMTP client, or a store's or a payment provider's client; a tenant's settings or credentials that are missing, switched off, or do not decrypt, or that an SMTP server answers with `530` for want of a sign-in | Hands it back after `BlockedWait`, charging no attempt, for as long as that takes |
| a plain error | The next attempt might succeed on its own: a database that did not answer, a network failure, a timeout, a `5xx` from the other end | Spends an attempt, retries with backoff, and marks it dead once the budget is spent |

A tenant's setting with a deadline behind it is `Blocked` only while waiting can still pay off: a Google Play acknowledgement waits for the tenant's key until Google Play's three days are out and is `Permanent` after, and an Apple authorization code, which expires within minutes, is `Permanent` as soon as the tenant's key is found missing. A missing dependency or setting is never a plain error: the budget is spent within hours, an outage nobody has noticed yet outlasts that, and the event is dead by the time the operator or the tenant has put it right.

`TestWorkerWithoutItsDependenciesBlocksEveryEvent` runs every registered handler on a worker built with none of its dependencies, and fails on one that answers anything but `Blocked`, or anything but done for the work an install switches off. A handler of a tenant's event reads the tenant through `eventTenant`, whose error is `Permanent` already, and `TestWorkerRefusesAPayloadThatDoesNotNameItsEventsTenant` hands every such handler a payload that names another tenant or none. The rest of the choice is a review judgement.

## Verification after Go changes

Run verification from the **repository root** unless noted. Use the pnpm scripts that CI runs.

### Default checklist (almost always)

| Step | Command | When |
| --- | --- | --- |
| Static analysis + formatting | `pnpm lint:server` | After any `server/` change; CI gates on it (`Lint / Go`) |
| Unit / package tests (fast) | `pnpm test:server:short` | After any non-trivial `server/` change |
| Affected packages | `go test ./<pkg>/...` from `server/` | Before finishing, for every package that can see the change; includes Testcontainers DB tests (needs Docker) |
| Full Go tests (CI parity) | `pnpm test:server` | When the change crosses packages widely; otherwise the pull request's CI runs it |
| Build binaries | `pnpm build:server` | When changing `cmd/` or wiring that might break compile |

Equivalent Go commands (from `server/`):

```bash
golangci-lint run ./...
go test -short ./...
go test ./...
go build -o bin/ ./cmd/...
```

### Lint (golangci-lint)

Rules live in [`.golangci.yml`](.golangci.yml); the enabled set is golangci-lint's own `standard` default (`errcheck`, `govet`, `ineffassign`, `staticcheck`, `unused`), plus the `gofmt` formatter. `Lint / Go` in CI runs the same file and the same pinned version, so a clean `pnpm lint:server` means a clean CI job.

- **Formatting is part of the same gate.** `golangci-lint run` reports a `gofmt`-dirty file as `File is not properly formatted (gofmt)`, so `pnpm lint:server` (and therefore `Lint / Go`) fails on it — there is no separate formatting job. To fix only formatting, run `golangci-lint fmt ./...` from `server/` (`gofmt -w` on individual files works too); it rewrites files in place and reports nothing.

- Generated code is excluded by its canonical `Code generated … DO NOT EDIT.` header, not by path. Leave it that way rather than listing `gen/` directories in `exclusions.paths`: the header covers a new generator's output the day it is added, while a path list has to be extended by hand and stops matching without failing. Keep `exclusions.generated` at `strict`; `lax` matches "do not edit" anywhere in a file's leading comments and silently skips hand-written files that say so in prose.
- **Fix the finding rather than suppress it.** The one standing exception is `errcheck` on deferred cleanup, where the error is unactionable and `defer` has no statement form to discard it:

  ```go
  defer tx.Rollback()  //nolint:errcheck
  defer db.Close()     //nolint:errcheck
  ```

  Outside `defer`, discard explicitly with `_ = conn.Close()` instead of a directive.

- Suppressing anything else needs a reason on the line (`//nolint:staticcheck // …`) or, for a whole rule, a comment in `.golangci.yml`. Bare directives beyond the `defer` convention above, and blanket `linters.disable` entries, do not belong here.
- Adding or removing a linter or formatter is its own change, separate from the work that surfaced the need. The formatter set is plain `gofmt`; swapping in a stricter one (`gofumpt`, `goimports`, `golines`) reformats the whole module and needs its own discussion.
- The project pins golangci-lint in [`package.json`](../package.json) for both contributors and CI.

### When codegen inputs change

If you touched `proto/**`, `db/migrations/**`, `db/query/**`, or `sqlc.yaml` / `buf.gen.yaml`:

```bash
pnpm proto:lint                 # buf lint and buf format on proto/ (CI runs this)
pnpm generate                        # sqlc generate + buf generate
sqlc diff                       # must be clean (CI runs this)
scripts/check-proto-compat.sh   # proto/ still serves the newest release (CI runs this)
```

Then re-run `pnpm test:server:short` and the packages the regenerated code reaches.

### When Go module deps change

```bash
pnpm install:server                        # go mod tidy
scripts/check-go-mod-tidy.sh            # CI parity (`Lint / Go`)
scripts/check-go-vulns.sh origin/main   # CI parity (`Scan / Go`)
```

Commit `go.mod` / `go.sum` exactly as `go mod tidy` leaves them; CI fails when tidy would change either file. CI also fails when the change makes the server reach a Go vulnerability that `govulncheck-ignore.json` does not accept; what to do about one is under **Vulnerability scan** in [`.github/workflows/README.md`](../.github/workflows/README.md#vulnerability-scan).

### Optional quick compile check

```bash
# from server/
go test -c -o /dev/null ./...
# or package-scoped while iterating:
go test ./api/adminapi/ -count=1
```

## Testing notes

- **Unit tests**: prefer `sqlmock` for DB-facing logic when a real Postgres is unnecessary.
- **sqlmock expectations use sqlc's exported query constants**: `mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID))`, never copied SQL or a fragment of it. A statement sqlc does not generate is a constant exported by the package that sends it, such as `tenantconn.SetUserSQL`, and is expected the same way; only the savepoints of `internal/publicid` are written out, matched whole with `^…$`.
- **Integration tests**: use `internal/testutil` (Testcontainers PostgreSQL). They skip when Docker is unavailable or when `-short` is set.
- **A test that starts PostgreSQL is named for it**: the function is `TestDB…`, its file ends in `_db_integration_test.go`, and a helper that several files of the package share for such tests is in `db_testhelpers_test.go`. `go test -run '^TestDB' ./<pkg>/...` from `server/` therefore runs those tests alone, and `*_db_integration_test.go` finds them. No other test is named `TestDB…`; a test that needs a container but no database, such as an object store's, is in a file ending in `_integration_test.go`, and helpers no database is behind are in `testhelpers_test.go`. The functions of `internal/testutil` that start PostgreSQL fail a test whose name or file breaks this, under `-short` as well; nothing checks the helper files, or a `TestDB…` that starts no database.
- **A database test runs in parallel on a database of its own**: it calls `t.Parallel()` first, then takes one from `testutil.StartIsolatedPostgres`, so that the database is created while other tests run. It stays serial only when it uses something the whole process or the whole cluster shares: a role it changes, an environment variable it sets (`t.Setenv` refuses to run in a parallel test), a search engine container, or a timing it measures, which the other tests' load would skew. A serial test adds its whole duration to its package's run, and the slowest package sets how long `Test / Go` takes.
- Prefer adding focused package tests next to the code under test (`*_test.go` in the same package or `_test` package as existing files do).
- Do not rely on a shared long-lived local DB for default unit tests; use mocks or Testcontainers helpers.

## Out of scope for this file

Env vars, storage backends, JWT details, and operator runbooks live in [README.md](README.md). Keep this guide to agent conventions and verification only.
