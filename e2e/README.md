# E2E test infrastructure

This directory provides shared Playwright infrastructure and scenarios spanning the public catalogue and admin publishing flows. It also standardizes startup, readiness, CI, and artifacts.

Development bootstrap, from empty database volumes through `pnpm run setup` and all `pnpm dev:all` services, uses a separate lifecycle without Playwright; [`bootstrap/README.md`](./bootstrap/README.md) is its source of truth (`pnpm e2e:bootstrap`). Edge routing also uses a separate non-Playwright lifecycle, exercising the reverse proxy configuration under `infra/proxy/` against echo backends; [`routing/README.md`](./routing/README.md) is its source of truth (`pnpm e2e:routing`).

## Prerequisites

- Docker with Compose v2 (Dev Container DinD is supported)
- [wait4x](https://github.com/wait4x/wait4x) for HTTP readiness, installed by `pnpm install` locally and by **Test / E2E** in CI
- `pnpm install --frozen-lockfile` and `pnpm install:server` from the repository root
- What [building the image processing service](../crates/image-processor/README.md#building-and-testing) needs; the first build compiles the native codecs, which takes a few minutes
- For the first run, Playwright Chromium OS dependencies:

  ```bash
  pnpm --dir e2e exec playwright install-deps chromium
  # If permissions are needed:
  sudo env "PATH=$PATH" pnpm --dir e2e exec playwright install-deps chromium
  ```

The default required host ports are `3000` (web-storefront), `3080` (Traefik edge), `4000` (web-admin), `4100` (web-platform), `8000` (the server: every Connect namespace under `/rpc`, and the images), `8003` (worker), `8090` (the image processing service), `8300` (email-renderer), `8400` (sign-in-provider), `8500` (stripe), `8800` (paidy), `8900` (payjp), `8910` (paypay), `8920` (stores), `8600` (google-tag-gateway), `8700` / `8701` (webhook-receiver, plain HTTP / https), `5433` (E2E Postgres), `6380` (E2E Redis), `9003` (E2E RustFS / S3), `1026` / `8026` (E2E Mailpit SMTP / API), and `3090` (the pinned browser the screenshot projects connect to). `pnpm e2e:search` also needs `9201` (E2E OpenSearch), and `pnpm e2e:tracing` `4319` / `16687` (E2E Jaeger OTLP intake / query API).

PIDs and logs default to `e2e/.run/`. When `PUBLIRA_E2E_*_PORT` or `COMPOSE_PROJECT_NAME` changes, `lib.sh` isolates state in a directory based on ports and project name; `PUBLIRA_E2E_RUN_DIR` takes precedence. A compose-project lease prevents `down` or `start-apps` from another run directory from operating on a remaining stack. The lock holder waits as a single process, so teardown also releases the lock. `pnpm down:e2e` recovers a stale lease by finding the holder through `/proc`, and reports the PID or `fuser` / `lsof` guidance when recovery is impossible.

A lease lives only as long as its holder process, while a stack outlives one, so `up`, `db`, `start-apps`, `stop-apps`, and `down` read ownership off the containers as well: `compose.yaml` labels every service with the run directory that created it (`com.publira.e2e.run-dir`). A stack whose lease holder is gone therefore still refuses a run or a teardown from another directory, and `up`, `db`, and `start-apps` also refuse a data port already published by a different compose project. The edge and the browser use the host's network and publish no port, so `up` refuses either one's port when anything but this stack's own container already listens on it. `pnpm down:e2e` stays the way to remove containers with no run-directory label, which nothing owns.

Use distinct compose projects and **all** distinct ports (`PUBLIRA_E2E_IMAGE_PROCESSOR_PORT`, `PUBLIRA_E2E_EMAIL_RENDERER_PORT`, `PUBLIRA_E2E_SIGN_IN_PROVIDER_PORT`, `PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT`, `PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT`, `PUBLIRA_E2E_EDGE_PORT`, `PUBLIRA_E2E_BROWSER_PORT`, `PUBLIRA_E2E_OPENSEARCH_PORT`, `PUBLIRA_E2E_JAEGER_OTLP_PORT`, and `PUBLIRA_E2E_JAEGER_QUERY_PORT` included) for parallel stacks. `PUBLIRA_REDIS_URL` (and the apps' `PNCH_REDIS_URL`, which carries the same value) and `PUBLIRA_S3_ENDPOINT` are always built from E2E ports so tests cannot accidentally use Dev Container Redis or RustFS. `lib.sh` provides the required `PUBLIRA_AUTH_SECRET` and `PUBLIRA_AUTH_JWT_SECRET`, forwarding supplied values to each app and API process. `PUBLIRA_REVALIDATE_TOKEN` is defaulted the same way and reaches the server, the worker's periodic jobs, and all three apps, so Next.js cache tags are actually dropped during a run; the `PUBLIRA_WEB_STOREFRONT_INTERNAL_URL`, `PUBLIRA_WEB_ADMIN_INTERNAL_URL`, and `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` targets it needs are built from the E2E ports like Redis and S3. `PUBLIRA_TENANT_URL_SCHEME` is `http`. `scripts/db-setup.sh` applies `db/seeds/scenarios/250_web_push.sql`, which stores a VAPID key pair and a subject, so the public API publishes a VAPID key and web-storefront serves the browser notification switch the member settings suite drives.

## One-command run

```bash
# Build → start Compose → migrate/seed → start apps → readiness → Playwright → cleanup
pnpm e2e
```

This always tears down app processes and compose volumes, including on failure or interruption.

### Individual commands

| Command | Purpose |
| --- | --- |
| `pnpm prepare:e2e` | Build the server binaries, the image processing service, the web apps, and email-renderer; install Playwright Chromium. |
| `pnpm build:e2e` / `pnpm install:e2e:browsers` | The two halves of `prepare`. |
| `pnpm e2e:prebuilt` | The lifecycle of `pnpm e2e` without the build, on what `pnpm build:e2e` left in the tree. |
| `pnpm up:e2e` | Start Postgres, Redis, RustFS, Mailpit, the Traefik edge, and the screenshot browser only. |
| `pnpm setup:e2e:db` | Migrate, apply development seed, point the seeded SMTP settings at the E2E Mailpit, name the stand-in's disposable-domain list in the platform policy, create the S3 bucket and upload the seed's images (`pnpm seed:storage`), and pin the timestamps the screenshot baseline records. |
| `pnpm start:e2e:apps` | Start the server, the image processing service, email-renderer, the worker, and the three web apps in the background. |
| `bash e2e/scripts/server.sh <start\|start-wait\|stop>` | Operate the server for outage scenarios. One process carries all three namespaces and the images, so this takes every console down with the tenant site. |
| `bash e2e/scripts/image-processor.sh <start\|start-wait\|stop>` | Operate the image processing service for its outage scenario. The server stays up and delivers originals unconverted while it is stopped. |
| `bash e2e/scripts/email-renderer.sh <start\|start-wait\|stop>` | Operate email-renderer on its own. |
| `bash e2e/scripts/sign-in-provider.sh <start\|start-wait\|stop>` | Operate sign-in-provider on its own. |
| `bash e2e/scripts/stripe.sh <start\|start-wait\|stop>` | Operate the Stripe stand-in on its own. |
| `bash e2e/scripts/paidy.sh <start\|start-wait\|stop>` | Operate the Paidy stand-in on its own. |
| `bash e2e/scripts/google-tag-gateway.sh <start\|start-wait\|stop>` | Operate the stand-in for Google's tag gateway on its own. |
| `bash e2e/scripts/webhook-receiver.sh <start\|start-wait\|stop>` | Operate the stand-in for a tenant's webhook receiver on its own. |
| `pnpm wait:e2e` | Wait for HTTP readiness with wait4x; failure is `readiness failed: …`. |
| `pnpm test:e2e` | Run Playwright only against a running stack. |
| `pnpm e2e:search` | The full lifecycle on the OpenSearch search backend, running the `search` group alone; see [Catalog search on OpenSearch](#catalog-search-on-opensearch). |
| `pnpm e2e:tracing` | The full lifecycle with every process tracing into a Jaeger of the stack's own, running the `tracing` group alone; see [Trace propagation](#trace-propagation). |
| `pnpm e2e:restore` | Build, then back the seeded stack up and restore it into empty services as the backup runbook says, running the `restore` group on the restore; see [Backup and restore](#backup-and-restore). |
| `pnpm smoke:upgrade` | Upgrade a Compose install of the newest release to the images `pnpm verify:docker:full` built, running the `upgrade` group at every step; see [Rolling upgrade](#rolling-upgrade). |
| `pnpm test:e2e:lib` | Verify `PUBLIRA_E2E_RUN_DIR` isolation, compose-project locks, and the retry of the image pulls (no Docker required; also run by `pnpm e2e`). |
| `pnpm down:e2e` | Stop applications and remove compose resources, including volumes. |

To keep a local stack while iterating:

```bash
pnpm prepare:e2e
pnpm up:e2e && pnpm setup:e2e:db && pnpm start:e2e:apps && pnpm wait:e2e
pnpm test:e2e
# …
pnpm down:e2e
```

For Next.js HMR during development, use `PUBLIRA_E2E_WEB_MODE=dev pnpm e2e`; CI does not use this mode.

## Layout

```text
e2e/
├── bootstrap/             # Development bootstrap check (separate lifecycle, no Playwright)
├── routing/               # Edge routing check (separate lifecycle, no Playwright)
├── browser/               # The pinned browser image the screenshot projects render in
├── server/                # The pinned image publira server runs in, carrying the libraries it converts images with
├── compose.yaml           # postgres + redis + rustfs + mailpit + traefik + browser, opensearch in the `search` profile, and jaeger in the `tracing` profile (project: publira-e2e)
├── fixtures/              # test images, rendered from the vector sources in the repository's assets/
├── playwright.config.ts
├── scripts/               # lifecycle, API controls, readiness, test, and locking helpers
├── src/                   # app login, API control, DB, scenario, session, and URL helpers
└── tests/                 # catalogue, admin, host, platform, health, and server log scenarios
    └── __screenshots__/   # committed screenshot baselines, one directory per project; the documentation's are under docs/
```

- **Compose dependencies:** PostgreSQL 18 (or the image `PUBLIRA_TEST_POSTGRES_IMAGE` names, [below](#postgresql-major)), Valkey (Redis-compatible), RustFS (S3-compatible, path-style, bucket `publira`), Mailpit (SMTP sink), Traefik, and the browser the screenshot projects connect to.
- **Host processes:** the server (`publira server`, carrying all three Connect namespaces under `/rpc` and the images on one port; the binary built on the host, run by `scripts/server.sh` in the image `server/Dockerfile` builds, on the host's network), the image processing service ([`crates/image-processor/`](../crates/image-processor/README.md#the-service), which the server converts every image it delivers through), email-renderer, the worker (`publira worker`, which also runs the periodic jobs that promote due episodes, apply free window boundaries, roll tenant days, and apply series' free-after-publication rules, on the intervals `PUBLIRA_E2E_PUBLISH_EPISODES_INTERVAL_SEC`, `PUBLIRA_E2E_FREE_WINDOW_INTERVAL_SEC`, `PUBLIRA_E2E_TENANT_DAY_INTERVAL_SEC`, and `PUBLIRA_E2E_FREE_AFTER_INTERVAL_SEC` shorten to seconds), and standalone `web-storefront`, `web-admin`, and `web-platform` (`node server.js`). None of them traces unless the run selects `PUBLIRA_E2E_TRACING=on` ([Trace propagation](#trace-propagation)): `scripts/lib.sh` drops an inherited `PUBLIRA_TRACING_ENABLED`, so a run inside the Dev Container starts them the way CI does.
- **Seed:** development `pnpm setup:db`: public domain `localhost:<edge>`, admin domain `admin.localhost:<edge>`, tenant `Seed Tenant`, and platform user `platform@example.com`. The seed tenant and `platform_config` both store `en` as their default locale, so every console and public site opens in English with no `publira_locale` cookie — which is the copy the specs locate elements by. `pnpm setup:e2e:db` then runs `pnpm seed:storage`, which uploads the images `db/seeds/dev/060_images.sql` names: an eye-catch for every series and label, an icon for every creator, and eight body pages for every episode, so the canvas viewer has something to draw whichever episode a spec opens. The two commenting suites seed episodes of their own, so they call `scripts/upload-episode-pages.sh` for those after applying their scenario: the comment section is the page after the last page of an episode, so those episodes need pages to turn as well, and seeding their tenants for the whole stack would put them in the tenant list the platform screenshot baseline photographs.

### Mail

The `mailpit` service is the stack's SMTP sink: intake on `PUBLIRA_E2E_MAILPIT_SMTP_PORT` (default `1026`), messages on `PUBLIRA_E2E_MAILPIT_HTTP_PORT` (default `8026`). `pnpm setup:e2e:db` points the platform and tenant SMTP settings at that intake, so what publira server and the worker send lands there.

`src/mail.ts` reads it back over that API, at the origin `MAILPIT_BASE_URL` in `src/urls.ts` names (`PUBLIRA_E2E_MAILPIT_BASE_URL`): `waitForMessageTo(recipient, matches?)` returns the newest message for one address that `matches` accepts, `carriesLink(message, pathname)` says whether a message carries a link with that path, `clearMessagesTo(recipient)` deletes that address's mail, and `tokenFromLink(message, pathname)` returns the `token` query value of the link whose path matches.

The `email-renderer` service turns a template into the HTML part of the mail the worker delivers; the subject and the plain-text body are the worker's own. It is a host process like the rest: `PUBLIRA_E2E_EMAIL_RENDERER_PORT` (default `8300`) is its port, and `PUBLIRA_EMAIL_RENDERER_URL` — built from that port, never inherited — is what points the worker at it. A run whose renderer is not up still delivers mail, as text alone, so a suite that asserts on the HTML part needs it running.

The `sign-in-provider` process stands in for Apple's, Google's, and Microsoft's signing keys. It listens on `PUBLIRA_E2E_SIGN_IN_PROVIDER_PORT` (default `8400`) with a key pair it keeps in the run directory, so a restart signs with the key the server already fetched: publira server reads the public half from `/keys` through `PUBLIRA_SIGN_IN_APPLE_KEYS_URL` and `PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL`, and from `/keys/microsoft`, whose key names Microsoft as its issuer, through `PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL`, all of which `lib.sh` builds from that port, and a spec signs the ID token a provider would have issued by posting its claims to `/id-tokens`. It also serves the disposable-domain list at `/disposable-email-domains`, since no list ships with the server: `pnpm setup:e2e:db` names that URL in the platform policy, and `scripts/server.sh` sets `PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES` to its loopback address, so a tenant that switches the list on refuses the domains on it, and a spec reads them back with `disposableEmailDomains()` from `src/sign-in-provider.ts`.

The `stripe` process stands in for Stripe. It listens on `PUBLIRA_E2E_STRIPE_PORT` (default `8500`), and publira server calls it in place of Stripe's API through `PUBLIRA_STRIPE_API_URL`, which `lib.sh` builds from that port. A spec registers the storefront's webhook URL under the secret key it stores for the tenant with `registerStripeWebhook()` from `src/stripe.ts`, and stores the signing secret it answers beside that key. The endpoint renders every event delivered to it in the API version it was registered on, as a Stripe endpoint does, and never in the `Stripe-Version` of the request that caused the event: `registerStripeWebhook()` takes an `apiVersion`, and an endpoint registered without one is on a fixed version of an earlier release train than the one stripe-go pins. A checkout the gate starts then sends the reader to the stand-in's own page, which names the line item and its price; paying there delivers a signed `checkout.session.completed` to the registered URL and, once the storefront accepts it, returns the reader to the success URL, so the episode is already open when the page loads. A refund the console submits refunds whatever is left of a payment intent the secret key paid: one the checkout page paid, or one a spec registered with `registerStripePaymentIntent()` for the payment ID a scenario seeds. A subscription plan the console saves names a recurring Price, which the server reads from the stand-in; a spec makes one first with `createStripePrice()`. It serves webhook endpoints, Checkout Sessions, coupons, recurring Prices, refunds, and payment intents, and delivers no refund event. It keeps everything in memory and apart by secret key, as Stripe keeps each account's, and answers a repeated idempotency key with the session it first made, so a suite that starts over on a stack it already ran on stores a secret key of its own.

The `paidy` process stands in for Paidy. It listens on `PUBLIRA_E2E_PAIDY_PORT` (default `8800`), and publira server calls it in place of Paidy's API through `PUBLIRA_PAIDY_API_URL`, which `lib.sh` builds from that port. A spec routes the storefront payment page's request for `https://apps.paidy.com/` to the stand-in's fake of Paidy Checkout with `routePaidyCheckout()` from `src/paidy.ts`, so no request reaches Paidy. The fake opens a dialog naming the amount and the buyer: **Authorize** makes an authorized payment of the payload at the stand-in and hands its id to the page, which hands it to the server, and **Close** hands the page no payment. The server then reads, captures, and refunds the payment at the stand-in. A public key and a secret key with the same text after `pk_` and `sk_` name one account, and a key of `pk_test_` makes test payments. It sends a notification only when a spec asks: `notifyPaidyRefund()` has it send the `refund_success` notification of a payment's latest refund to the webhook URL the console shows, and `paidyRefunds()` reads back the refunds it made. It keeps everything in memory.

The `payjp` process stands in for PAY.JP. It listens on `PUBLIRA_E2E_PAYJP_PORT` (default `8900`), and publira server and the worker call it in place of PAY.JP's API through `PUBLIRA_PAYJP_API_URL`, which `lib.sh` builds from that port. A spec registers the storefront's webhook URL under the secret key it stores for the tenant with `registerPayjpWebhook()` from `src/payjp.ts`, and stores the webhook token it answers beside that key. A checkout the gate starts sends the reader to the stand-in's own page, which names what is sold and its price: **Pay** delivers `checkout.session.completed` to the registered URL, carrying the token, and returns the reader to the success URL once the storefront accepts it, and **Cancel** returns the reader to the cancel URL with nothing paid. A key of `sk_live_` takes live payments and any other test ones. It keeps everything in memory and apart by secret key, so a suite that starts over stores a secret key of its own.

The `paypay` process stands in for PayPay. It listens on `PUBLIRA_E2E_PAYPAY_PORT` (default `8910`), and publira server and the worker call it in place of PayPay's API, production and sandbox alike, through `PUBLIRA_PAYPAY_API_URL`, which `lib.sh` builds from that port. A spec registers the API key, its secret, and the merchant ID it stores for the tenant, together with the storefront's webhook URL, with `registerPaypayMerchant()` from `src/paypay.ts`; every API call under that key has to be signed with its secret, as PayPay checks one. A checkout the gate starts sends the reader to the stand-in's payment page, where **Pay** completes the payment, notifies the registered URL, and returns the reader to the redirect URL once the storefront accepts the notification. It keeps everything in memory and apart by API key, so a suite that starts over stores a key of its own.

The `stores` process stands in for the App Store and Google Play. It listens on `PUBLIRA_E2E_STORES_PORT` (default `8920`), and publira server and the worker call it in place of the App Store Server API, the Google Play Developer API and its token endpoint, and the key set a Google Play notification's token is signed with, through `PUBLIRA_APP_STORE_API_URL`, `PUBLIRA_GOOGLE_PLAY_API_URL`, `PUBLIRA_GOOGLE_PLAY_TOKEN_URL`, and `PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL`, which `lib.sh` builds from that port. `ensure_store_keys` in `lib.sh` writes a certificate chain of the shape Apple signs with into the run directory, and names its root in `PUBLIRA_APP_STORE_ROOT_CERT_FILE`, so what the stand-in signs verifies as the App Store's. The server, the worker, and the stand-in each call it as they start, since the server and the worker read the root then even on a stack that runs no stand-in for the stores, and the chain is kept for the run. A spec asks it, through `src/stores.ts`, for the keys a tenant stores in the console, for what a store hands the app once a reader paid, and to send a store's refund notification to the URL the console shows. It keeps everything but the chain in memory.

The `google-tag-gateway` process stands in for Google's tag gateway, `https://<tag ID>.fps.goog`. It listens on `PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_PORT` (default `8600`), and web-storefront forwards a tenant's gateway path to it in place of Google through `PUBLIRA_GOOGLE_TAG_GATEWAY_URL`, which `lib.sh` builds from that port. A loader it serves sends one hit back through the same path, and a hit is answered with two of Google's first-party cookies beside a cookie and a `Clear-Site-Data` the storefront must not pass on. It records every request the storefront forwarded, which a spec reads with `googleTagGatewayRequests()` from `src/google-tag-gateway.ts`.

The `webhook-receiver` process stands in for the system a tenant runs behind a webhook endpoint. The worker delivers to it over https on `PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT` (default `8701`), and a spec reaches it over plain HTTP on `PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT` (default `8700`). `webhook-receiver.sh` makes a self-signed certificate for `127.0.0.1` in the run directory, which `worker.sh` hands the worker as `SSL_CERT_FILE`, and `worker.sh` also sets `PUBLIRA_WEBHOOK_ALLOWED_ADDRESSES` to that address, so every other private or loopback address is still refused. A spec names an endpoint with `webhookReceiverEndpoint()` from `src/webhook-receiver.ts`, hands the receiver the secret the console showed with `setWebhookReceiverSecret()`, and reads what arrived, with whether its `X-Publira-Signature` verified, with `webhookReceiverDeliveries()`.

### The edge

An image is `/images/...` on the origin of the page that renders it, and only the server can answer it, so one origin has to serve both the app and the images. That is what the `traefik` service is for: it listens on `PUBLIRA_E2E_EDGE_PORT` (default `3080`), sends `/images` to the server, and each host to its app: the development seed's tenant and every scenario tenant, whose hosts `up.sh` reads from `src/tenant-hosts.ts`, and the Platform Console. A host not among them reaches nothing, so a scenario that adds a tenant adds it to `SCENARIO_TENANTS` there, and a spec that makes a host up during the run opens the app on its own port instead. Every app is opened through it, so `PUBLIRA_E2E_WEB_STOREFRONT_BASE_URL`, `PUBLIRA_E2E_WEB_ADMIN_BASE_URL`, and `PUBLIRA_E2E_WEB_PLATFORM_BASE_URL` name the edge port rather than the apps' own. A tenant is found by its host with the port included, so every seeded and scenario tenant is stored on this port: `pnpm setup:e2e:db` seeds with `PUBLIRA_EDGE_PORT` set to it, and `applyScenarioSql` passes it as `tenant_port`. It runs with `network_mode: host` because its backends are host processes on loopback. Its routing is the repository's own `infra/proxy/traefik/dynamic`, mounted straight in, with two files replaced by ones `up.sh` writes to `$PUBLIRA_E2E_RUN_DIR/traefik/` for this run: `services.yaml`, because a file provider substitutes no variables and the ports are overridable, and `routes.yaml`, copied with every [request-rate allowance](../infra/proxy/README.md#request-rates) raised past what the suite sends. It trusts loopback as a hop in front of it for the reader's region alone, with `PUBLIRA_EDGE_TRUSTED_PROXIES`, so the `X-Forwarded-CountryRegion` a spec sends reaches `web-storefront` as the one a CDN in front would.

This runs the same routing contract as the Dev Container but does not verify it; [`infra/proxy/README.md`](../infra/proxy/README.md) states the contract and [`routing/`](./routing/README.md) is what checks it.

Host-based URL constants are in `src/urls.ts`, which takes a scenario tenant's hosts from `src/tenant-hosts.ts`. web-storefront resolves the tenant through `Host` / `x-forwarded-host`, port included, and `tenantHost` gives the stored host for a name on the edge; Chromium resolves `*.localhost` to loopback under RFC 6761, so neither DNS registration nor a hosts-file entry is needed. Use non-`localhost` hosts only through the browser (`page.goto`), because Node's `request` fixture uses OS name resolution.

## Parallelism and isolation

`playwright.config.ts` uses `workers: 3` and `fullyParallel: false`: files run in parallel while tests within a file run serially, except in `docs-screenshots`, which runs test by test (see [Documentation screenshots](#documentation-screenshots)). This matches the four vCPUs CI's `ubuntu-26.04` runner has on a public repository; temporarily serialize with `pnpm test:e2e --workers=1`.

### Groups

Every project belongs to one of eight groups, and CI runs each group as a job of its own, on a runner and a stack of its own (see [CI](#ci)). A ninth, `search`, takes two projects of `main` onto the OpenSearch backend for `pnpm e2e:search`:

| Group | Projects | What it needs of its stack |
| --- | --- | --- |
| `screenshots` | `screenshots-storefront`, `screenshots-admin`, `screenshots-platform` | The state `pnpm setup:e2e:db` seeded, before any publishing suite adds to it. |
| `docs-screenshots` | `docs-screenshots-setup`, `docs-screenshots` | The same as `screenshots`, apart from it so that CI shards it across three stacks without running the baseline in each. |
| `main` | `web-storefront`, `web-platform`, `catalog-search`, `platform-search-settings`, `tablet-storefront`, `tablet-platform` | Nothing beyond the seed. Its files already run beside each other, so CI also shards it across two stacks. |
| `admin` | `web-admin`, `tablet-admin` | The same as `main`. It is a group apart because its tests take far longer than theirs, and Playwright shards by test count; CI shards it across three stacks. |
| `exclusive` | The outage and error-boundary projects, the projects below that rewrite state the whole console reads, `docs-screenshots-first-operator`, and `platform-setup` | No other suite running while one stops a process or rewrites that state; the group keeps its own chain. |
| `performance` | `viewer-performance` | A machine with nothing else running on it. |
| `tracing` | `trace-propagation` | Every process tracing into the stack's Jaeger, which `PUBLIRA_E2E_TRACING=on` starts and no other group's stack runs. |
| `restore` | `restore` | The services `scripts/backup-and-restore.sh` restored from a backup of the seed, which no other group's stack is. |
| `upgrade` | `upgrade` | The Compose install `scripts/smoke-upgrade-compose.sh` upgrades, seeded with the previous release's development seed, which is not the E2E stack at all. |
| `search` | `catalog-search`, `platform-search-settings` | The OpenSearch backend `pnpm e2e:search` starts and saves. |

`PUBLIRA_E2E_GROUP` runs one group alone, through `pnpm e2e` or `pnpm test:e2e`; a name that is not a group fails the run before any test starts:

```bash
PUBLIRA_E2E_GROUP=exclusive pnpm e2e
```

A dependency between projects of two groups only orders work on a stack they share, so a group run drops it and keeps the dependencies inside the group. A project therefore must not need anything a project of another group leaves behind. Without `PUBLIRA_E2E_GROUP`, every group but `tracing`, `restore`, and `upgrade` runs on one stack, ordered by the whole graph described below.

`server-logs` belongs to every group but `upgrade`, whose processes log to Docker rather than under `.run/logs/`. It is the teardown of every other project, so it reads the logs once everything before it has finished — in a run of the whole graph, in a group run, and in each shard of one.

### Order on one stack

The `screenshots-storefront`, `screenshots-admin`, `screenshots-platform`, and `docs-screenshots` projects run **before** everything else — the `main` and `admin` projects declare them as `dependencies` — because what they record is the state `pnpm setup:e2e:db` seeded, and the publishing suites add series and episodes to the lists they photograph. A baseline that no longer matches therefore stops the run before the functional projects start: update the baselines (below) and run again.

Specs that stop a shared process run in isolated projects after the ordinary `web-storefront`, `web-admin`, and `web-platform` projects, and the `viewer-performance` timing project runs after all of those. `catalog-outage` precedes `catalog-error-boundary`, which precedes `image-delivery-outage`, whose spec stops the image processing service rather than the server; `admin-error-boundary` and then `platform-error-boundary` follow it, and cover what each console shows while the server is down. In an `exclusive` group run the same chain starts at `catalog-outage`. Suites that modify shared seed data use `test.describe.configure({ mode: "serial" })` inside that file.

A spec that changes state the whole console reads gets an isolated project for the same reason, and these do:

- `platform-locale-switching` (`platform.locale-switching.spec.ts`): `platform_config` holds a single default language for the deployment, and every web-platform screen without a `publira_locale` cookie renders in it, so the spec runs after `platform-error-boundary` rather than beside the specs that read that console.
- `platform-operator-management` (`platform.operator-management.spec.ts`): it promotes one account seeded by `030_platform_operators.sql` and deactivates another, while `platform.tenant-ops.spec.ts` re-applies that same file from inside its own tests — which would reactivate a deactivated operator half-way through an assertion. It follows `platform-locale-switching`.
- `platform-storage-settings` (`platform.storage-settings.spec.ts`): `platform_storage_config` is the one object store every upload and every image read resolves, and the spec empties it once to see the unconfigured state, so it follows `platform-operator-management`, precedes every project that reads an image, and puts the row `pnpm setup:e2e:db` saved back on teardown.
- `platform-webpush-settings` (`platform.webpush-settings.spec.ts`): `platform_webpush_config` holds the installation's one VAPID key pair and subject, which the storefront's browser notification switch depends on, and the spec clears the subject to see the unconfigured state, so it follows `platform-storage-settings`, runs after the `web-storefront` project whose member settings suite subscribes a browser, and puts the row `pnpm setup:e2e:db` saved back on teardown.
- `platform-sign-in` (`platform.sign-in.spec.ts`): `platform_sign_in_config` holds the platform's Google and Microsoft clients, which decide what the console's sign-in screen offers, and the spec registers and removes both, so it follows `platform-webpush-settings` and puts the row it found back on teardown.
- `platform-configuration-status` (`platform.configuration-status.spec.ts`): the configuration overview is read from those same two rows, and the spec empties the object store and clears the Web Push subject to see an unfinished installation, then saves the store again, so it follows `platform-sign-in` and puts both rows `pnpm setup:e2e:db` saved back on teardown.
- `platform-tenant-deletion` (`platform.tenant-deletion.spec.ts`): the spec deletes the tenant `810_tenant_deletion.sql` seeds and waits for the worker to erase it, and the erasure files a notification for every operator, the seeded Super admin included, whose inbox `platform.notifications.spec.ts` expects to be empty. It follows `platform-configuration-status`, runs beside the rest of the chain until `platform-mfa-sign-in`, which it precedes, and deletes the notifications and whatever is left of the tenant on teardown.
- `platform-search-settings` (`platform.search-settings.spec.ts`): `platform_search_config` names the engine every storefront search answers from, and the spec saves another and moves the search onto it, so it follows `catalog-search` and puts the row `pnpm setup:e2e:db` saved back on teardown — or deletes it, where that saved none.
- `storefront-coins` (`storefront.coins.spec.ts`): `platform_policy_config` decides as well whether tenants may issue coins, and the spec lets them, as an operator from the Platform Console, so its readers can spend the coins of the tenant `700_storefront_coins.sql` seeds. `platform.security-policy.spec.ts` expects that allowance off when it starts, so this project follows `admin-age-verification`, precedes `admin-coin-settings`, and switches the allowance off again from the Platform Console on teardown, so that console shows it off as well.
- `admin-coin-settings` (`admin.coin-settings.spec.ts`): the tenant console offers its Coins screen only while tenants may issue coins, so the spec allows it the same way, to have the administrator of the tenant `710_admin_coin_settings.sql` seeds set coins up from nothing. It follows `storefront-coins`, precedes `docs-screenshots-coins`, and switches the allowance off again on teardown.
- `docs-screenshots-coins` (`admin.coins.docs-screenshots.spec.ts`): photographs that screen for the documentation on the tenant `700_storefront_coins.sql` seeds, and allows coins for as long as it runs too, so it follows `admin-coin-settings`, precedes `admin-mfa-sign-in`, and switches the allowance off again on teardown.
- `admin-mfa-sign-in` (`admin.mfa-sign-in.spec.ts`): `platform_policy_config` decides whether a tenant administrator without an authenticator is held at `/mfa` for an enrollment, and the spec requires it of every tenant administrator to enroll one, so it follows `docs-screenshots-coins`, precedes `platform-mfa-sign-in`, and clears the requirement again on teardown.
- `platform-mfa-sign-in` (`platform.mfa-sign-in.spec.ts`): `platform_policy_config` decides as well whether a Platform Console operator without an authenticator is held at `/mfa`, and the spec requires it of every operator, so it follows `admin-mfa-sign-in` and `platform-tenant-deletion`, precedes `viewer-performance`, and switches the requirement off again on teardown by applying `490_platform_operator_mfa.sql`, since no operator could sign in to the console to do it.
- `docs-screenshots-first-operator` (`platform.first-operator.docs-screenshots.spec.ts`): photographs the initial setup screen for the documentation, for which it empties `platform_users` the way `platform-setup` does. It runs right before that project, for the same reason, and restores the development seed's platform rows and the documentation's operators on teardown.
- `platform-setup` (`platform.setup.spec.ts`): `/setup` renders only while `platform_users` is empty, so the spec empties it and creates the platform's first operator through the form. Every console sign-in in the suite reads that table, so this project runs after every other one but `server-logs` — `viewer-performance` included, when that shares the stack — and restores the development seed's platform rows on teardown.

## Catalog search on OpenSearch

The stack searches the catalog on PostgreSQL. `PUBLIRA_E2E_SEARCH_BACKEND` selects the engine a run saves as the platform's, and `scripts/lib.sh` derives everything else from it, never from an inherited URL:

| `PUBLIRA_E2E_SEARCH_BACKEND` | Saved engine | Engine |
| --- | --- | --- |
| `sql` (default) | None: an install with no search settings searches on `sql` | Not started |
| `opensearch` | `opensearch` at `PUBLIRA_E2E_OPENSEARCH_URL`, `http://127.0.0.1:<PUBLIRA_E2E_OPENSEARCH_PORT>` | The `opensearch` service, through `COMPOSE_PROFILES=search`, on `PUBLIRA_E2E_OPENSEARCH_PORT` (default `9201`) |

On `opensearch`, `pnpm setup:e2e:db` ends with `publiractl search set` and `publiractl search reindex`, so the index holds the seed and the search answers from it before any server starts: the seed writes straight to Postgres and queues none of the events that keep the index in step. Everything a spec writes through a console reaches the index through the worker. The engine is the image [`infra/docker/opensearch`](../infra/docker/opensearch/Dockerfile) builds, with no volume.

`pnpm e2e:search` sets `PUBLIRA_E2E_SEARCH_BACKEND=opensearch` and `PUBLIRA_E2E_GROUP=search`, which runs two projects of the `main` group. `catalog-search` is `tests/catalog.search.spec.ts` alone, and an ordinary `pnpm e2e` runs it too, on SQL: the publish and unpublish case holds on both backends, and the case only the engine answers — a word with a wrong character — is registered on OpenSearch alone. `platform-search-settings` is `tests/platform.search-settings.spec.ts`, which follows it because it moves the whole installation's search: on OpenSearch it moves the search to PostgreSQL and back from the Platform Console, and on SQL, where there is no engine to move to, it saves one nothing listens on and watches its build fail while PostgreSQL keeps answering.

To keep a stack on the engine while iterating, export the variable for every step:

```bash
export PUBLIRA_E2E_SEARCH_BACKEND=opensearch
pnpm prepare:e2e
pnpm up:e2e && pnpm setup:e2e:db && pnpm start:e2e:apps && pnpm wait:e2e
PUBLIRA_E2E_GROUP=search pnpm test:e2e
pnpm down:e2e
```

## Trace propagation

The stack traces nothing. `PUBLIRA_E2E_TRACING` selects whether it does, and `scripts/lib.sh` derives every OpenTelemetry variable the processes read from it, never from an inherited value:

| `PUBLIRA_E2E_TRACING` | The processes | Collector |
| --- | --- | --- |
| `off` (default) | `PUBLIRA_TRACING_ENABLED` unset, so nothing is recorded or exported | Not started |
| `on` | `PUBLIRA_TRACING_ENABLED=true`, exporting over OTLP to `http://127.0.0.1:<PUBLIRA_E2E_JAEGER_OTLP_PORT>`, every root span sampled | The `jaeger` service, through `COMPOSE_PROFILES=tracing`, on `PUBLIRA_E2E_JAEGER_OTLP_PORT` (default `4319`) for the intake and `PUBLIRA_E2E_JAEGER_QUERY_PORT` (default `16687`) for the query API, which a spec reads at `PUBLIRA_E2E_JAEGER_BASE_URL` |

`pnpm e2e:tracing` sets `PUBLIRA_E2E_TRACING=on` and `PUBLIRA_E2E_GROUP=tracing`, which runs one project, `trace-propagation` (`tests/storefront.trace-propagation.spec.ts`). The run of the whole graph leaves the group out, since its stack traces nothing.

## PostgreSQL major

The `postgres` service runs the PostgreSQL 18 image `compose.yaml` pins. `PUBLIRA_TEST_POSTGRES_IMAGE` names another image in its place, which is how a run is taken on PostgreSQL 19, the other major a release is tested against:

```bash
PUBLIRA_TEST_POSTGRES_IMAGE=postgres:19-alpine pnpm e2e
PUBLIRA_TEST_POSTGRES_IMAGE=postgres:19-alpine pnpm e2e:restore
```

The same variable chooses the image of the Go integration tests, the [bootstrap check](bootstrap/README.md), and `pnpm smoke:docker:publiractl`. In CI, `Test / Restore` runs on both majors and the other Playwright groups on PostgreSQL 18 alone, as [the workflow overview](../.github/workflows/README.md#postgresql-majors) lists.

## Backup and restore

`pnpm e2e:restore` builds the stack's processes and the `publiractl` image, `publira/publiractl:local`, and runs [`scripts/backup-and-restore.sh`](../scripts/backup-and-restore.sh) on them. The script seeds the stack with its bucket named `publira-images`, takes a backup with the commands of [Backup and restore](../docs/en/2-deployments/9-backup-and-restore.md), replaces PostgreSQL, RustFS, and Valkey with empty ones, restores the backup with the page's commands, and fails when a plain `pg_dump` of the restored database differs from one of the backup restored with its owners, grants, and policies, or the objects in the restored bucket differ from the ones backed up. It then starts the processes, waits for their readiness, runs the page's `db version` and `storage test`, and runs the `restore` group (`tests/backup.restore.spec.ts`): the tenant console's sign-in, a series' cover, and an episode's pages.

## Rolling upgrade

`pnpm smoke:upgrade` runs [`scripts/smoke-upgrade-compose.sh`](../scripts/smoke-upgrade-compose.sh) on the images `pnpm verify:docker:full` built. The script installs the newest release from the Compose archive and the images it published, adds that release's development seed and the `010_multi_tenant` scenario, and upgrades the install to the built images with the commands of [Upgrading](../docs/en/2-deployments/8-upgrading.md#on-the-docker-compose-install) while it keeps serving. It runs the `upgrade` group (`tests/rolling.upgrade.spec.ts`) at every step where the two releases run together — the previous release's processes on the migrated schema, either set of processes replaced first, the web apps rolled back — once every process is replaced, and once more with the image processing service turned on, then goes back to the previous release from the page's backup and runs the group again. The group signs the tenant console's administrator and the site's reader in, loads a series' cover and an episode's pages, reads the reader's purchases, checks that neither seeded tenant reaches the other's readers or series, and has the reader follow a series named for the step, expecting the follows of every step the database still holds. The release is chosen as `PUBLIRA_UPGRADE_SMOKE_FROM`, or the newest release tag without one.

## Readiness and failures

| Stage | Failure signal |
| --- | --- |
| Readiness | `readiness failed: <name>` in logs; Playwright does not start. |
| Playwright | `Playwright tests failed`; inspect `test-results/`, `playwright-report/`, and `.run/logs/`. |

`wait-ready` verifies RustFS on `:9003/health`, the server's readiness on `:8000` (one probe, and its body names a check per database role), the image processing service on `:8090/readyz`, email-renderer on `:8300/readyz`, sign-in-provider on `:8400/readyz`, the Stripe stand-in on `:8500/readyz`, the Paidy stand-in on `:8800/readyz`, the PAY.JP, PayPay, and stores stand-ins on `:8900`, `:8910`, and `:8920/readyz`, the stand-in for Google's tag gateway on `:8600/readyz`, the worker on `:8003/readyz`, `/livez` / `/readyz` for the three web apps on `:3000`, `:4000`, and `:4100`, and finally web-storefront's `/readyz` through the edge on `:3080`. `pnpm up:e2e` owns compose health checks for Postgres, Redis, RustFS, and Mailpit.

## Fixture images

`fixtures/eye-catch/*.jpg` are what `admin.eye-catch-upload.spec.ts` picks in the console's file field: one card per accepted aspect ratio, a 2400x3200 card large enough for all four at once, and a 600x800 card below the portrait minimum.

None of them is edited directly. Their vector originals are in the repository's [`assets/`](../assets/README.md), which maps each one to the paths it renders to, and `pnpm generate:images` renders them.

## Screenshot baseline

`tests/storefront.screenshots.spec.ts`, `admin.screenshots.spec.ts`, and `platform.screenshots.spec.ts` record what a screen looks like, so a change to it arrives for review as an image beside the image it replaces. Each screen is taken full-page at 390px, the width of a phone, at 834px, a tablet held upright, and at 1280px, the width the two consoles are used at. The baselines are committed under `tests/__screenshots__/<project>/<screen>-<width>.png`; a run compares against them and fails with a diff image in `test-results/`.

Screens covered: the public site's catalog top page, ranking, series list, label list, creator list, series detail, label detail, creator detail, an episode with a comic body and one with no body, search results, sign-in, and not-found; the tenant console's sign-in, dashboard, series list, series edit form, theme settings, and the public site preview behind that screen's tab; the operator console's sign-in, dashboard, and tenant list.

These make a shot on one machine comparable with the run on another:

- **The browser is pinned.** Fonts, FreeType, and Chromium all decide where a pixel goes, and a workstation shares none of them with a CI runner. `browser/Dockerfile` builds the Playwright image of the exact `@playwright/test` release this package depends on, adds the Noto CJK faces the font stacks fall back to on Linux — at a pinned package version, from a pinned Ubuntu archive snapshot, so a rebuild installs the same outlines rather than the day's — and runs `playwright run-server`; only the screenshot projects connect to it, through `connectOptions`. Everything else keeps driving the Playwright Chromium installed on the host. `pnpm up:e2e` builds it, which pulls a base image of a couple of gigabytes the first time. Bumping `@playwright/test` means bumping the image tag and the `PLAYWRIGHT` and `PLAYWRIGHT_CORE` pins, each a version with the integrity of its registry tarball, in the same commit; Renovate raises all of them in one pull request.
- **The image libraries are pinned.** The image processing service converts every page, cover, and banner for delivery, renders the preview of an episode, and makes the renditions of an upload, and carries its codecs itself, each built from a pinned source; `tests/image-processor.spec.ts` holds what it converts to the same bytes everywhere. The libvips of the image `server/Dockerfile` builds, which `scripts/server.sh` runs the server in, converts nothing here: the binary links it for an install that sets no `PUBLIRA_IMAGE_PROCESSOR_URL`.
- **The dates are pinned.** The development seed publishes its catalogue and creates its accounts relative to the moment it runs, and six of these screens print one of those timestamps. `db/seeds/scenarios/160_screenshot_baseline.sql`, applied by `pnpm setup:e2e:db`, rewrites them to fixed literals.
- **The ranking is seeded.** Nothing in the development seed produces the reading signals the engagement batch ranks, so the ranking page and the top page's numbered module would photograph as an empty state and a recommendation shelf. `db/seeds/scenarios/170_ranking.sql`, applied by `pnpm setup:e2e:db` for the same reason as the baseline above, writes the snapshots that batch would have computed.

### Icons

`expectScreenshot`, `expectElementScreenshot`, and `expectDocsScreenshot` leave the box of every icon `@publira/icons` draws, every `svg.lucide`, out of the comparison, so a lucide-react release that redraws a glyph fails no shot. `expectToMatchApartFromIcons` in `src/screenshots.ts` says how. A baseline is still written whole, icons included.

What that leaves uncaught:

- An icon replaced by another one, on purpose or by mistake. One that disappears or moves still fails.
- A redrawn icon in a committed image: the image keeps the old drawing until that shot is taken again.

### Updating a baseline after an intended change

```bash
pnpm prepare:e2e
pnpm up:e2e && pnpm setup:e2e:db && pnpm start:e2e:apps && pnpm wait:e2e
pnpm test:e2e --project=screenshots-storefront --project=screenshots-admin --project=screenshots-platform --update-snapshots
pnpm down:e2e
```

Run it against a stack that has just been seeded — a stack the whole suite has already run on holds the series, episodes, and tenants those suites created, and they are in the shot. Commit the changed PNGs with the change that caused them; a redesign pull request is reviewed by looking at them.

## Documentation screenshots

The `docs-screenshots` project takes the screenshots the user documentation shows, and compares each with the image committed beside its page under `docs/<locale>/`; [`docs/README.md`](../docs/README.md#screenshots) states the rules those images follow, and `pnpm docs:check` checks them. It is one project for both consoles: each `tests/<app>[.<area>].docs-screenshots.spec.ts` sets its console's `baseURL`, and runs each of its tests once for every locale with a tree under `docs/`, read from the directory (`DOCS_LOCALES` in `src/docs-screenshots.ts`).

It renders in the same pinned browser, on the same pinned dates, and before the same suites as the projects of the [screenshot baseline](#screenshot-baseline), leaves out the same [icons](#icons), at a 1280px viewport with `deviceScaleFactor: 2`, and after those three projects rather than beside them: a documented screen often needs state the seed does not hold, so `tests/admin.docs-screenshots.setup.ts`, the `docs-screenshots-setup` project, applies the scenario seeds of the tenants that hold it, and a tenant created while `screenshots-platform` runs would be in the tenant list it photographs. The setup applies each of them once, before any shot, rather than each spec applying what it reads: the specs run beside one another, and applying a file again deletes rows another spec may be photographing. Nothing is reverted afterwards, since every suite that owns one of those tenants applies its file again before it runs. What differs is what a test takes and where it goes:

- `test` from `src/console-sessions.ts` carries the worker-scoped `consoleSessions` fixture, which the specs of `screenshots-admin` and `screenshots-platform` use as well. `consoleSessions.signIn(page, credentials, baseUrl)` signs the account in on a context of its own the first time a worker asks for it, and gives the test's context the cookies that sign-in left, so the test's first navigation is the screen it photographs. A test whose subject is signing in — the sign-in screen, turning on two-step verification, the first operator's setup — opens a context that has not signed in, and goes through the form itself.
- `setDocsLocale(page, baseUrl, locale)` stores the `publira_locale` cookie the console's language menu writes, so the screen renders in that tree's language.
- `docsText(locale, key)` is the copy the console renders from `key` in `locales/<locale>.json`, `docsTextPattern(locale, key)` a pattern for a message with a placeholder, and `docsLabelPattern(locale, key)` the name of a control labelled with `key`, whose label ends in an asterisk when the field is required. A spec finds what it takes by these rather than by English copy, so the same spec photographs a translated tree.
- `docsScreen(page)`, `docsScreenHeader(page)`, `docsSection(page, heading)`, and `docsField(control)` find the regions a passage usually explains: a whole short screen, a screen's title with the buttons beside it, a card or a section by its level-2 heading, and a form's row by the control in it.
- `expectDocsScreenshot(page, { element, locale, mask, page, subject })` takes `element` alone, never the full page — or, for a pair of elements, the run of the page from the first one's top to the second one's bottom — with a margin of the screen around it, and compares it with `docs/<locale>/<page directory>/<page slug>-<subject>.png` — `index-<subject>.png` for an `index.md` — where `page` is the path the website publishes the page at, without the numbers of its file names: `console` for `4-console/index.md`, `console/catalog/episodes` for `4-console/1-catalog/2-episodes.md`. `mask` covers what a screen draws anew on every visit, such as a secret generated for it, in grey.

A screen that prints a date shows one of the literals `db/seeds/scenarios/160_screenshot_baseline.sql` pins, or one a scenario seed writes as a literal; a date that moves with the day the stack was seeded makes an image that never matches twice. A spec that needs a form filled in or a dialog open sets that up itself and saves nothing, except where the state is a saved one, which it saves on a scenario tenant no other shot reads. A saved state that belongs to the whole install — the Platform Console's saved access key and SMTP password, and a search index that failed to build — is written by the one test that photographs it, which puts back the row `pnpm setup:e2e:db` saved however the test ends.

Unlike the rest of the suite, the project runs test by test (`fullyParallel: true`) rather than file by file. A test that saves a state, on the install or on a scenario tenant, is therefore put together with every test that photographs the screen it changes in a `test.describe` that encloses the loop over `DOCS_LOCALES`, or in a file of its own, and the `test.describe` or the file calls `test.describe.configure({ mode: "default" })`. Playwright runs such a group in order on one worker, so each locale's copy finds the state the one before it left, and no other shot sees the screen while it is changed. A group takes one worker however many the run has, so it holds nothing that does not have to wait.

The Platform Console's initial setup screen renders only while the platform has no operator, which no other console screen survives, so `tests/platform.first-operator.docs-screenshots.spec.ts` runs in a project of its own, `docs-screenshots-first-operator`, at the end of the `exclusive` chain right before `platform-setup`, and puts the platform's operators back on teardown. The tenant console's Coins screen is offered only while tenants may issue coins, an allowance the whole install holds, so `tests/admin.coins.docs-screenshots.spec.ts` runs in the `exclusive` chain too, as `docs-screenshots-coins`.

Regenerate every image after an intended change, against a stack that has just been seeded:

```bash
pnpm prepare:e2e
pnpm up:e2e && pnpm setup:e2e:db && pnpm start:e2e:apps && pnpm wait:e2e
pnpm test:e2e --project=docs-screenshots --update-snapshots
pnpm test:e2e --project=docs-screenshots-coins --no-deps --update-snapshots
pnpm test:e2e --project=docs-screenshots-first-operator --no-deps --update-snapshots
pnpm down:e2e
```

Playwright writes a new image and never deletes one a test stops taking; `check-docs.ts` reports an image no page beside it shows, which is how such a leftover is found.

## Viewer rendering performance

`tests/storefront.viewer-performance.spec.ts` puts a budget on the canvas reader (`@publira/comic-viewer`, wired up in `apps/web-storefront/.../_components/episode-comic-viewer.tsx`) so a rendering regression fails a build instead of being noticed by a reader. The four budgets are `BUDGET` at the top of that file, which is also where each one says what it measures and why it sits where it does.

It runs as its own Playwright project, `viewer-performance`, so nothing else on the machine is being measured with it: in CI it is the `performance` group, on a runner of its own, and on a stack every group shares it runs after every other project but `platform-setup` and `server-logs` has finished.

`Seed Episode 001-02` is free and the suite reads it signed out, and the server encrypts a free body as readily as a paid one, so every number above includes reversing `xor-hmac-sha256-v1` in the browser for each page drawn.

### Taking the numbers again

```bash
pnpm prepare:e2e
pnpm up:e2e && pnpm setup:e2e:db && pnpm start:e2e:apps && pnpm wait:e2e
pnpm test:e2e --project=viewer-performance --no-deps
pnpm down:e2e
```

Each measurement is attached to the test result as a `viewer-performance:<metric>` annotation, so `--reporter=json` (or the HTML report) prints what the run actually measured rather than only whether it stayed under budget. Numbers from a machine that is also running a dev stack are not comparable with CI's; measure on an idle one.

## Adding scenarios

1. Optionally add fixture SQL under `db/seeds/scenarios/<name>.sql` and apply it with `applyScenarioSql('name')` from `src/db.ts`.
2. Add `e2e/tests/<area>.spec.ts` using `test` / `expect` from `@playwright/test`. `admin.*.spec.ts` runs under the web-admin project; `platform.*.spec.ts` under web-platform. Specs that stop shared processes must include `.outage.` or `.error-boundary.`, which keeps them off the parallel projects, and each file needs a project of its own in the chain of [Order on one stack](#order-on-one-stack), since no other project runs it; a spec that records a screen is named `.screenshots.` and joins the project of the app it photographs; a spec that takes the documentation's screenshots is named `<app>.docs-screenshots.spec.ts`, or `<app>.<area>.docs-screenshots.spec.ts` for one part of an app's documentation, and runs in `docs-screenshots`; a spec that drives an app as a tablet does — across tablet widths, with a touch screen and a coarse pointer — is named `<app>.tablet.spec.ts` and runs in that app's `tablet-*` project, under an iPad descriptor; a spec that rewrites state the parallel specs read gets an isolated project named after its own file, the way `platform-locale-switching`, `platform-operator-management`, and `platform-setup` do, in the `exclusive` group. A new project joins the group whose stack it can share (see [Groups](#groups)); a group of its own also needs an entry in the `Test / E2E` matrix.
3. For a new host, add a project `baseURL` in `playwright.config.ts` or use an absolute `page.goto` URL; centralize constants in `src/urls.ts`.
4. When starting another process, add it and its probe to `scripts/start-apps.sh`, `wait-ready.sh`, and `stop-apps.sh`. Verify edge routing in [`routing/`](./routing/README.md), not here.
5. Run `pnpm e2e`, or keep the stack running and use `pnpm test:e2e`.
6. Changes to relevant paths run **Test / E2E**. Changes only in `e2e/routing/**` run **Test / Routing** (`pnpm e2e:routing`) without Playwright.

`tests/` is the list of suites, and [`db/seeds/scenarios/README.md`](../db/seeds/scenarios/README.md) says which scenario seed each one applies.

Outage specs must run through `pnpm test:e2e`, which sources `lib.sh`. Filtering by file name can leave only isolated projects, so pass `--no-deps` when selecting an isolated project directly (for example, `--project=catalog-outage`).

## CI

Job: **Test / E2E** (`.github/workflows/ci.yml`)

- Path filter: `e2e/**` except `e2e/routing/**`, the three web apps, packages, the locale catalogs, server, the Rust workspace, db, the documentation's PNG screenshots under `docs/`, and related build inputs.
- **Test / E2E Build** runs `pnpm build:e2e` once and uploads the server binaries, the image processing service, the apps' standalone output, email-renderer, and every workspace package's `dist/` as one tar, `e2e-build`.
- **Test / E2E** is a matrix with one entry per [group](#groups), two for `main` (`--shard=1/2` and `--shard=2/2`), and three for `admin` and for `docs-screenshots`. The `tracing` entry runs its stack with `PUBLIRA_E2E_TRACING=on`; every other one traces nothing. Every entry unpacks `e2e-build` and runs `pnpm e2e:prebuilt` with `PUBLIRA_E2E_GROUP` set, so it seeds, starts, and tears down a stack of its own; one runner per entry is what keeps the default compose project, ports, run directory, database, bucket, and Redis of one entry away from every other.
- Failure artifact: `e2e-artifacts-<entry>` (report, test results, and app logs of that entry), such as `e2e-artifacts-admin-2`. When a `screenshots` or `docs-screenshots` entry passes, it uploads its app logs alone, such as `e2e-logs-screenshots` or `e2e-logs-docs-screenshots-1`.
- Every entry also uploads a Playwright blob report, `e2e-blob-<entry>`. When an entry fails, **Test / E2E Report** merges them into one HTML report, `e2e-report`, whose tests carry the tag of the group they ran in.
- Chromium only; `workers: 3`, `fullyParallel: false` but for `docs-screenshots`, and one retry in CI.
- The `screenshots` and `docs-screenshots` entries render in the browser image compose builds.
- Every entry runs the server from `e2e-build` in the image `server/Dockerfile` builds, as a workstation does.
- The required branch check is the final **Summary** job, as with all CI jobs; it reports the matrix as one `Test / E2E` result.

Job: **Test / E2E Search** runs `pnpm e2e:search`. Its path filter is the OpenSearch backend and its wiring — the search packages under `server/`, `db/query/catalog_index.sql`, `infra/docker/opensearch/**`, the E2E compose file, lifecycle scripts, `package.json`, Playwright configuration, `tests/catalog.search.spec.ts`, `tests/platform.search-settings.spec.ts` and the Platform Console screen it drives, the helpers under `src/`, and `db/seeds/**`, whose rows the OpenSearch-only cases search for — and its failure artifact is `e2e-search-artifacts`.

Job: **Test / Restore** runs `pnpm e2e:restore` once on each PostgreSQL major, as `Test / Restore (PostgreSQL 18)` and `Test / Restore (PostgreSQL 19)`; its path filter is in [the workflow overview](../.github/workflows/README.md#path-filters), and its failure artifact is `restore-artifacts-postgres-<major>`.

Job: **Test / Upgrade** runs `pnpm verify:docker:full` and `pnpm smoke:upgrade`, on its path filter, every night, and on a release pull request; its failure artifact is `upgrade-artifacts`.

See [the workflow overview](../.github/workflows/README.md) for job layout, filters, and failure triage.
