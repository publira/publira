---
title: Installing
description: Bring an empty install into service, from the services it depends on to the first sign-in to the tenant console.
published: 2026-10-06
updated: 2027-01-02
---

This page takes an install from nothing to a tenant console its first administrator signs in to. It follows the order the steps have to run in and explains what each one decides; the full list of variables each process reads, and every flag of `publiractl`, stay in the reference linked from each step.

It describes the smallest install, the one in the [Overview](./1-overview.md): `web-storefront`, `web-admin`, `publira server`, and `publira worker`, managed from `publiractl`. [Turning on the optional processes](#turning-on-the-optional-processes) at the end adds the HTML mail, the Platform Console, and the image processing service.

## Before you start

Every release publishes its images to the GitHub Container Registry as `ghcr.io/publira/<name>:<tag>`, under the release's version, which is its Git tag without the `v`, such as `0.1.0` for `v0.1.0`: `publira`, `publiractl`, `web-storefront`, and `web-admin`, plus `web-platform`, `email-renderer`, and `image-processor` for the optional processes. They are public, so your hosts pull them without signing in, and nothing has to be built. Each one is published for `linux/amd64` and `linux/arm64`; a host on any other platform finds no image to pull. The examples here name them `ghcr.io/publira/<name>:<tag>`; write the version of the release you are installing in place of `<tag>`. [Releases](./10-releases.md) says how the tags are numbered.

An install that changes the code, or runs on another platform, builds its own images instead, from the [image build instructions](https://github.com/publira/publira/blob/main/infra/docker/README.md) at the commit it runs, pushes them where its hosts pull from, and names them in place of the published ones throughout.

Every `publiractl` step runs the `publiractl` image of the release you are installing. It carries the migrations and the role definitions of that release, so an image from another release would apply a schema the processes do not expect.

To run the whole install on one host, the Compose file in the repository provisions the services and wires the variables for you, as [Docker Compose](./3-docker-compose.md) describes. The steps below are still what it runs.

## Provision the services

Create these before the first step. Publira creates everything inside them, so each one starts empty.

- **A PostgreSQL database**, and an administrative login that owns it and may create roles. On a PostgreSQL server you run yourself, that is its superuser. A managed PostgreSQL that keeps the superuser to itself gives you a login of this kind instead, such as Cloud SQL's `postgres` user, and Publira needs no more than that: no superuser, and no role that bypasses row-level security. Only the `publiractl db` commands connect as this login, and no long-lived process ever uses it. Each release is tested against PostgreSQL 18 and PostgreSQL 19, so the database can run either major.
- **A Valkey instance**, or any server that speaks the Redis protocol. `publira server`, `web-storefront`, and `web-admin` share it for the image conversion cache, the rate limit counters, and the web apps' cache. A connection that carries a password has to use `rediss://`, with TLS: `publira server` refuses to start on a `redis://` URL with a password in it.
- **An empty bucket** in an S3-compatible object store, and a credential that can read and write it. Every uploaded image is kept there. `publiractl setup` saves the bucket and the credential, so the processes need nothing else to reach it. If the processes should use a credential from their environment instead, such as an instance role, leave the access key out at setup and give `publira server`, `publira worker`, and `publiractl` the `AWS_*` variables.
- **An SMTP server**: its host, port, encryption, and the address mail is sent from, and the user name and password to sign in with, unless it relays without credentials, as a local MTA or a relay that trusts the host's address does. Reader sign-up, password reset, and administrator invitations all go through it.
- **DNS** for the tenant's domain and for `admin.<domain>`, both pointing at the edge in front of the install. The first serves the tenant's public site and the second its console. If the console belongs on another host name, choose it now: `publiractl setup` takes it as `--admin-domain`.

## Generate the secrets

An install needs a handful of secrets that only you hold. Generate a fresh set for every environment, keep them in your secret store, and never reuse a value written in the repository: those are for local development and are public.

| Secret | Generate it with | Set on | What it protects |
| --- | --- | --- | --- |
| The secret encryption keys | `k1:$(openssl rand -base64 32)` as `PUBLIRA_SECRET_ENCRYPTION_KEYS`, and `k1` as `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` | `publira server`, `publira worker`, `publiractl` | Every credential the install stores: the SMTP password, the object store's secret key, the search engine's password, the Web Push private key, and each tenant's payment, push, and sign-in credentials |
| The access token signing key | `openssl rand -base64 32` as `PUBLIRA_AUTH_JWT_SECRET` | `publira server` and `publira worker` | Every signed-in session, and the unsubscribe link in every notification mail. Whoever holds it can sign a token for any user and call every API as them |
| Each web app's session key | `openssl rand -base64 32` as that app's `PUBLIRA_AUTH_SECRET` | `web-storefront` and `web-admin`, one each | The session cookie, which carries the user's access token. The two apps may share one, but need not |
| The cache revalidation token | `openssl rand -hex 32` | `publira server`, `publira worker`, `web-storefront`, and `web-admin` as `PUBLIRA_REVALIDATE_TOKEN` | The endpoint the servers call to drop a web app's cached pages after a change. Without it the servers send nothing, and the web apps keep serving what they cached before the change. `publira server` and `publira worker` do not start on one shorter than 32 bytes |
| The web service token | `openssl rand -base64 32` as `PUBLIRA_WEB_SERVICE_TOKEN` | `publira server` and `web-admin` | The reads the console makes as itself rather than as one of its staff, such as the catalog lists every staff member sees alike, so it can cache them once for all of them. `web-admin` does not start without it, and `publira server` does not start on one shorter than 32 bytes |
| One password per database role | `openssl rand -hex 32`, six times | `publiractl db roles`, and the connection URL of the process that uses the role | The database itself. A connection URL carries the password unescaped, so keep to URL-safe characters, as the hex output does |

The encryption keys need the most care. `publiractl setup` seals the SMTP password and the object store's key with them, when you give it either, and `publira server` and `publira worker` unseal them with the keys they were given. A process given other keys cannot read what `publiractl` stored: the worker would fail to send mail, and the server to reach the object store. Lose the keys and every stored credential has to be entered again. To replace a key later without losing what it sealed, add the new key beside the old one rather than in its place, as [Rotating the secret encryption keys](../3-operations/12-security/1-rotating-secrets.md#rotating-the-secret-encryption-keys) describes.

## The database roles

The processes never connect as the administrative login. `publiractl db roles` creates six login roles, and each part of the install connects as the one that matches what it does:

| Role | Connects for | What it can reach |
| --- | --- | --- |
| `publira_public` | `publira server`, serving the public site and the mobile app | The rows of the tenant the request is for |
| `publira_admin` | `publira server`, serving the tenant console | The rows of the tenant the request is for |
| `publira_platform` | `publira server`, serving the Platform Console, and the `publiractl` commands that change platform settings, `setup` among them | Every tenant, and the platform's own settings |
| `publira_outbox` | `publira worker`, sending mail and push notifications and revalidating caches | Every tenant, and the platform settings its mail needs |
| `publira_ticker` | `publira worker`, running the jobs that act the moment a scheduled time passes, such as publishing an episode | The few tables those jobs touch |
| `publira_content_stats` | `publira worker` and `publiractl job`, running the maintenance and aggregation jobs | Every tenant, and the platform settings those jobs read |

The split is what keeps one tenant's data away from another's. The two roles that answer requests from readers and from a tenant's staff are bound by row-level security to the tenant a request names, so a defect in one of those paths cannot read another tenant's rows. The platform's own tables, which hold the operators' password hashes and the platform's mail credentials, are out of reach of every role but `publira_platform` and the narrow reads the others are granted back: the worker's roles read the settings their jobs and mail need, and the tenant console's role reads the few settings its requests apply, among them the address the platform's mail is sent from, but not the mail server, account, and password stored beside it. Each process therefore gets one connection URL per role it uses, and the [deployment reference](https://github.com/publira/publira/blob/main/infra/deploy/README.md#per-process) names which variable carries which.

## Bring the install up

### 1. Apply the migrations

Run `db migrate` on the administrative login's connection. It creates the schema, and exits without changing anything when there is nothing to apply.

```bash
docker run --rm -e PUBLIRA_DB_URL ghcr.io/publira/publiractl:<tag> db migrate
```

`PUBLIRA_DB_URL` is that connection, such as `postgres://postgres:<password>@db.internal:5432/publira?sslmode=require`.

### 2. Create the roles

Run `db roles` on the same connection, giving each role the password you generated for it. It grants on the tables the migrations created, which is why it runs second.

```bash
docker run --rm -e PUBLIRA_DB_URL -v /run/secrets:/run/secrets:ro ghcr.io/publira/publiractl:<tag> db roles \
  --public-password-file /run/secrets/publira-public-db-password \
  --admin-password-file /run/secrets/publira-admin-db-password \
  --platform-password-file /run/secrets/publira-platform-db-password \
  --outbox-password-file /run/secrets/publira-outbox-db-password \
  --ticker-password-file /run/secrets/publira-ticker-db-password \
  --content-stats-password-file /run/secrets/publira-content-stats-db-password
```

Running it again changes nothing but the passwords it is given, so it is also how a role's password is rotated later. The other ways to pass a password are in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#db).

### 3. Start the four processes

Start `publira server`, `publira worker`, `web-storefront`, and `web-admin` from the images of the same release — `ghcr.io/publira/publira:<tag>` for the first two, with `worker` as the container argument of the second, and `ghcr.io/publira/web-storefront:<tag>` and `ghcr.io/publira/web-admin:<tag>` — with the variables in the [deployment reference](https://github.com/publira/publira/blob/main/infra/deploy/README.md#environment-variables). Each connection URL names its role and the password `db roles` gave it, such as `postgres://publira_public:<password>@db.internal:5432/publira?sslmode=require` for `PUBLIRA_PUBLIC_DB_URL`. Set every one of them: a connection URL left unset falls back to a development URL, not to another of your variables, and fails to sign in.

`publira worker` creates the tables of its job queue when it starts, so it needs no step of its own. `publira server` and `publira worker` each report one check per database login in `GET /readyz`, so a role whose password does not match is named there.

### 4. Set the install up

`publiractl setup` saves what the install needs to serve its first tenant and creates the tenant's first administrator:

1. The platform's default locale, the time zone new tenants start on, and the currency a tenant sells in until its administrators choose one (`USD` unless you give another).
2. The object store, after a connection test it has to pass.
3. Optionally, the catalog search engine, which is the database itself unless you choose another.
4. The SMTP settings, and a test message if you give an address for one. Leave the user name blank for a relay that takes no credentials: mail is then sent without signing in, and no password is asked for.
5. Optionally, Web Push.
6. The tenant, on its domain.
7. Its first administrator, with a password you type or one it generates.

It connects as `publira_platform`, and seals the credentials it saves with the encryption keys, so give it the same keys the processes run with:

```bash
docker run --rm -it \
  -e PUBLIRA_PLATFORM_DB_URL \
  -e PUBLIRA_SECRET_ENCRYPTION_KEYS -e PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID \
  ghcr.io/publira/publiractl:<tag> setup
```

On a terminal it asks for every value. The same run can be made unattended, from a CI job or an init container, with every value given as a flag; that form is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#setup). The links it prints are built on `PUBLIRA_TENANT_URL_SCHEME`, the scheme readers' browsers reach the tenant on, which is `https` unless set. It describes the public address, not how the proxy reaches the processes, so a plain HTTP hop behind the TLS terminator does not change it. Set it to `http` only when browsers really open the tenant over HTTP, and then on `publiractl` and the processes alike. The web apps follow it for their cookies too: with `http`, they write them without `Secure`, because a browser drops a `Secure` cookie that a plain HTTP address other than `localhost` sets, and the sign-in with it.

A run that stops halfway, because a connection test failed for instance, is finished by running it again: it keeps every step already saved and asks only for the rest. A refused test message is the exception: the SMTP settings are saved before the test, so the next run keeps them and sends none. Correct a wrong setting with `publiractl smtp set` and send the test with `publiractl smtp test`, as in [Email](../3-operations/6-email.md#testing-the-account), and then run `setup` again.

`setup` can also take steps 1 and 2 on itself, and create an empty bucket that does not exist yet. Given `PUBLIRA_DB_URL` and each role's password, it applies the migrations and creates the roles before its own steps, and with `--create-bucket` it creates the bucket before the connection test. An install that runs every process only after `setup` has finished, as the [Docker Compose](./3-docker-compose.md) install does, then needs no other command; the flags are in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md#the-database-steps).

The summary at the end names the tenant site and the tenant console, and prints the administrator's password when it generated one. That is the only place the generated password appears, so keep it before you close the terminal.

### 5. Put the edge in front

The edge is whatever receives readers' requests and forwards them to the processes: a load balancer your platform manages, a reverse proxy you run, or a chain of them. Route the two host names to the processes:

- `admin.<domain>`, or the console host you chose, to `web-admin`.
- The tenant's domain to `web-storefront`.
- `/rpc/publira.v1.` and `/images` on either host to `publira server`, port `8000` by default.
- The rest of `/rpc` on either host to nowhere: the edge answers it with a `404`. That is where `publira server` answers the consoles' APIs, which the web apps call over the private network, as [Only the public API goes through the edge](./4-edge/index.md#only-the-public-api-goes-through-the-edge) explains.

Terminate TLS for both host names at the edge. [What the edge has to do](./4-edge/index.md#what-the-edge-has-to-do) states the rest of what it needs, whatever it is built from: the headers it passes on and the ones it removes, the client address, and the uploads and webhooks it has to let through. The repository's [sample configurations](./4-edge/1-sample-configurations.md) for Traefik, nginx, and Caddy are one way of doing all of it.

### 6. Sign in

Open the tenant console URL the `setup` summary printed — `https://admin.<domain>`, or the console host you gave it with `--admin-domain` — and sign in with the administrator's email address and password. The tenant console opens on the tenant `setup` created, and from there its staff can be invited and the site configured. The tenant's public site answers at `https://<domain>`.

## Turning on the optional processes

Any of these processes can be added to an install that is already serving. None of them keeps data of its own; turning one on is a matter of running it and restarting the processes whose variables change.

### HTML mail with `email-renderer`

Without `email-renderer`, the worker sends every mail as plain text. Run it, and set `PUBLIRA_EMAIL_RENDERER_URL` on `publira worker` to its address on the private network, such as `http://email-renderer:8080`; from then on every mail carries an HTML part beside the same text. Once the variable is set, the renderer is part of sending mail: while it is down, the worker holds each mail and retries it rather than falling back to plain text.

### The Platform Console with `web-platform`

`web-platform` is the Platform Console, where operators manage tenants and platform settings from a browser rather than from `publiractl`. To run it:

- Generate a session key for it the way you did for the other web apps, and set it as its `PUBLIRA_AUTH_SECRET`, at least 32 bytes; without one no operator can sign in. Give it the same `PUBLIRA_GRPC_URL`, `PNCH_REDIS_URL`, and `PUBLIRA_REVALIDATE_TOKEN` as `web-admin`.
- Generate a platform service token with `openssl rand -base64 32`, and set it as `PUBLIRA_PLATFORM_SERVICE_TOKEN` on both `web-platform` and `publira server`. The console reads the platform's tenants, settings, operators, and readers with it as itself rather than as one of its operators, and creates its first operator with it, so `web-platform` does not start without it, and `publira server` does not start on one shorter than 32 bytes. Give it a value of its own rather than the web service token's: `publira server` accepts each token on its own console's API alone, which keeps what `web-admin` holds away from the platform's data.
- Set `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` on `publira server` and `publira worker`, so cache revalidation reaches it, and `PUBLIRA_PLATFORM_APP_URL` on both, the address operators open it at. The links in its mail are built from that address, and its operators' passkeys are bound to the address's host.
- Choose a host name for it, such as `platform.example.com`, point it at the edge, give the edge a certificate for it, and route it to `web-platform`, with the same paths as the other hosts, as [Routing](./4-edge/index.md#routing) describes. The sample configurations take it in `PUBLIRA_EDGE_PLATFORM_HOSTS`.

Open it and create its first operator on the setup screen. That operator is separate from the tenant administrator `publiractl setup` created: the Platform Console has accounts of its own, and the screen is offered until the first one exists. The language chosen on that screen becomes the platform's default locale, replacing the one `publiractl setup` saved, and so does the time zone, which the screen starts on your browser's. The screen also asks for the default currency, starting on the one `publiractl setup` saved, so leaving it as it is keeps it. Every other setting stays, and `publiractl` keeps working beside the console.

### The image processing service with `image-processor`

`image-processor` converts images to WebP and AVIF, which take fewer bytes than JPEG and PNG, in a process of its own, so that the native codecs that decode the files people upload run apart from `publira server`. The server is its only caller, and calls it once `PUBLIRA_IMAGE_PROCESSOR_URL` gives it the service's address. An install works without that variable, whether the service runs or not: the server then makes the sizes of an uploaded image itself, and scales each image down to the size a page asks for and sends it as a JPEG or a PNG. Only with the service can a tenant [deliver its episode pages as shuffled tiles](../4-console/3-setup/1-settings.md#episode-page-delivery). To run the service:

- Start `ghcr.io/publira/image-processor:<tag>` with no argument. It listens on port `8090`.
- Let `publira server` reach it, and nothing else. It converts whatever it is sent without asking who sent it, so keep it on the private network and never route the edge to it.
- Give it no secret, no database URL, and no credential for the object store. Every image it works on arrives in the request, and it stores none.
- Size its memory for the images it works on at once.
- Once it is ready, set `PUBLIRA_IMAGE_PROCESSOR_URL` on `publira server` to its address on the private network, such as `http://image-processor:8090`, and restart the server. If you [split the server by role](./7-scaling-out.md#splitting-the-server-by-role), set it on every process that serves the `storefront` or the `admin` role.

`PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY` is how many images it works on at once, as many as the CPUs available to it unless set, and `PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH` how many more requests it holds beyond those, 32 unless set; a request past both is refused. The two bound its memory:

```text
concurrency × 1.5 GiB + (concurrency + queue depth) × 168 MiB
```

With a concurrency of 2 and a queue depth of 8, that is about 4.64 GiB. The 1.5 GiB is what an image of 40 million pixels, the largest it accepts, can take; an episode page of 6 million pixels takes about a tenth of that. You may therefore give it less memory than the bound, but when images take it past its limit, the platform kills the process, and every request it holds fails. Lower the concurrency rather than leave a small container on a host with many CPUs at the default.

From then on, the service converts and resizes the images the install delivers, and blurs the opening pages of an episode for a reader who cannot open it yet. It also makes the sizes in which an uploaded image is stored: the episode pages, covers, banners, logos, and icons staff upload, and the icon a reader uploads. Of a page, a cover, or a banner in HDR or in a wide gamut such as Display P3, it also makes a master, which keeps the colors the other sizes, in sRGB, cannot hold; the server stores it in the bucket beside them. Browsers and the app receive WebP or AVIF, whichever they accept, in the same sizes as before. A program that accepts neither, such as an older browser or a tool that reads a page, still receives a JPEG or a PNG in those sizes. On a screen that shows HDR, the covers and banners on the site and in the app, and the episode pages in the app, are made from the masters where there is one. [Image formats](../4-console/1-catalog/6-image-formats.md) lists what each format keeps, and when an image is shown without HDR. The server still decides who may see an image and who may upload one, and keeps the converted ones in its cache. Delivering and uploading images now depend on the service: while it does not answer, the server delivers an image that is not in its cache as it is stored, neither converted nor resized, and shows no blurred page in place of the ones a reader cannot open. An upload fails: the image it was to replace stays, and so do the episode pages it stored before that. Both work again as soon as the service answers. The [`publira server` reference](https://github.com/publira/publira/blob/main/server/README.md#converting-through-the-image-processing-service) lists what each failure is answered with.

It answers `/livez` and `/readyz` on the same port, and exports traces, as [Monitoring](../3-operations/11-monitoring.md) describes. Its other variables, such as its port, are in the [service's reference](https://github.com/publira/publira/blob/main/crates/image-processor/README.md#environment-variables).

## Next steps

The full list of variables each process reads is in the [deployment reference](https://github.com/publira/publira/blob/main/infra/deploy/README.md), and the optional ones in the READMEs of [`publira server` and `publira worker`](https://github.com/publira/publira/blob/main/server/cmd/publira/README.md), [`web-storefront`](https://github.com/publira/publira/blob/main/apps/web-storefront/README.md), [`web-admin`](https://github.com/publira/publira/blob/main/apps/web-admin/README.md), and [`web-platform`](https://github.com/publira/publira/blob/main/apps/web-platform/README.md). Every `publiractl` command is in the [`publiractl` reference](https://github.com/publira/publira/blob/main/server/cmd/publiractl/README.md). [Reference](../6-reference.md) lists these and the API definitions by the question each one answers.

On every later release, [Upgrading](./8-upgrading.md) brings the install forward: the migrations and the roles first, with that release's `publiractl` image, and then its processes.
