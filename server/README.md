# server

The Go backend. It is operated as a single module, `github.com/publira/publira/server`.

## Directory layout

```text
server/
├── cmd/
│   ├── publira/           # `publira server` (ConnectRPC API + image delivery) and `publira worker` (Outbox drain + River jobs)
│   └── publiractl/        # The command that operates an install (`job <kind>` runs a maintenance job by hand)
├── bin/                   # Binaries produced by task build
└── internal/
    ├── db/                # PostgreSQL integration tests for db/migrations and db/query
    │   └── gen/           # sqlc-generated code (do not edit)
    ├── proto/
    │   └── gen/           # buf-generated code (do not edit)
    └── testutil/          # Shared test helpers such as Testcontainers
```

## Responsibilities

- Serving the API for multi-tenant operation
- Business logic for content submission and publication
- Recurring jobs that act on schedules and maintain stored data
- Authentication and security foundations

## Implementation rules

1. Schema-first development: change `proto/` or the golang-migrate files under `db/migrations/` (`.up.sql` / `.down.sql`) first, then run `pnpm generate`
2. Keep `cmd/` thin and put the implementation in `internal/`
3. The background worker (`publira worker`, in `cmd/publira`) is a long-lived process separated from the API, where River executes every recurring job — the Outbox drain, the [periodic jobs](cmd/publira/README.md#periodic-jobs) that act when a scheduled time passes, and the [maintenance jobs](cmd/publira/README.md#maintenance-jobs) that look after stored data. Running it is all the scheduling a deployment needs. [`publiractl job <kind>`](cmd/publiractl/README.md#job) runs a maintenance job by hand

## Development commands

```bash
pnpm setup:db
PUBLIRA_DB_SEED=dev pnpm seed:db
PUBLIRA_DB_MIGRATION_NAME=add_example_column pnpm create:migration
pnpm dev:api
pnpm dev:worker
pnpm install:server
pnpm build:server
pnpm lint:server
pnpm test:server
```

## Lint

- `pnpm lint:server` (= `golangci-lint run ./...`) runs the static analysis. It is the same configuration and the same version as the `Lint / Go` job in CI.
- The rule set is [`.golangci.yml`](.golangci.yml). It enables golangci-lint's own `standard` default set (`errcheck` / `govet` / `ineffassign` / `staticcheck` / `unused`).
- `pnpm install` installs the same [workspace version of golangci-lint](../package.json) in the Dev Container and on the host.
- Generated code (`internal/proto/gen/**`, `internal/db/gen/**`) is excluded automatically by its `DO NOT EDIT.` header. The hand-written integration tests under `internal/db/` stay in scope.

## Tests

- Unit tests mostly mock the database with `sqlmock`.
- Integration tests against a real database start a PostgreSQL container with [Testcontainers for Go](https://golang.testcontainers.org/).
  - Shared helpers: `internal/testutil` (applying migrations, seeding the app roles, Snapshot/Restore, seeding tenants and the catalog)
  - Open a connection per app role with `OpenPlatformDB` / `OpenAdminDB` / `OpenPublicDB`. The latter two have RLS enabled, so they can verify the tenant boundary itself.
  - Examples: `TestDB*` in `api/platformapi` (tenant creation, uniqueness constraints, state transitions), `TestDB*` in `api/adminapi` (tenant isolation), `TestDB*` in `api/publicapi` (published/unpublished filtering, member authentication)
  - The container runs PostgreSQL 18, the major the Compose stacks run, unless `PUBLIRA_TEST_POSTGRES_IMAGE` names another image. CI runs every package whose tests can start one once more on PostgreSQL 19 that way, and the same run locally is `PUBLIRA_TEST_POSTGRES_IMAGE=postgres:19-alpine pnpm test:server`.
- The catalog search tests start an OpenSearch and an Elasticsearch node with `StartOpenSearch` / `StartElasticsearch`. The OpenSearch image carries the language plugins the tests of a definition for Japanese, Korean, or Chinese build on, and those tests run there alone (`EachSearchEngineWithLanguagePlugins`); the Elasticsearch image is the official one with no plugin, so every test that runs on both engines (`EachSearchEngine`) shows the default analysis working on an engine nobody installed a plugin on. Each runs the image named by its variable when that is set, and otherwise builds one from [`infra/docker/opensearch`](../infra/docker/opensearch/Dockerfile) or [`infra/docker/elasticsearch`](../infra/docker/elasticsearch/Dockerfile), which Docker's build cache keeps for the next run. CI builds both once and sets the variables.

  | Variable | Image |
  | --- | --- |
  | `PUBLIRA_TEST_OPENSEARCH_IMAGE` | An image built from `infra/docker/opensearch/Dockerfile` |
  | `PUBLIRA_TEST_ELASTICSEARCH_IMAGE` | An image built from `infra/docker/elasticsearch/Dockerfile` |

- Requirement: Docker must be usable locally (the affected tests skip when it is not running)
- For a faster run, `go test -short ./...` skips the integration tests that start containers

## Entrypoint details

- `publira server` (the API and image delivery) and `publira worker` (the Outbox drain and every recurring job): [cmd/publira/README.md](cmd/publira/README.md)
- `publiractl` (the command that operates an install): [cmd/publiractl/README.md](cmd/publiractl/README.md)

## Where the design is explained

How a subsystem decides or records something is explained in the doc comment of the code that does it, which `go doc` shows (`go doc -u` for an unexported handler):

- `internal/httpserver`: how a stopping process drains its requests, stops its job queue, and flushes the audit log, the telemetry, and the database pools on one deadline
- `internal/contentevents`: what each kind of event in `content_events` records, for whom, and what happens when it cannot be written; the handlers that file them are `RecordContentView` (with the `publira_aid` cookie), `RateEpisode`, and `MarkEpisodeAsRead` in `api/publicapi`
- `db/query/series_rating.sql`: the series rating derived from its episodes' reactions
- `ListMyEpisodeReads`, `SaveReadingPosition`, `GetMyReadingPosition`, `GetMySeriesProgress`, and `DeleteMyReadingHistoryEntry` in `api/publicapi`, and the queries in `db/query/episode_read.sql`, `db/query/episode_reading_position.sql`, and `db/query/reading_history.sql`: a member's own reading history and reading positions, and what removing them leaves
- `ListEpisodeReadThrough` in `api/adminapi` and `db/query/episode_read_through.sql`: the read-through rate the console reports
- `internal/contentstats`: the daily aggregates, the comment count among them
- `internal/episodetext`: the text body an episode has in place of pages, what one may hold, how it is stored, and how much of it a reader who may not open it is shown
- `internal/auth`: the token audiences, and the media tokens an image URL carries for a reader, a free body, a previewed episode, and a console preview, and the preview grants
- `internal/mfaflow`, `internal/mfa`, and `internal/tenantwebauthn`: the second factor of the tenant consoles, the site, and the Platform Console, the challenge that stands in for a session until it is answered, and the passkeys of each
- `internal/credentialflow`: the email change, the password reset, and the signed-in password change of the site, the tenant console, and the Platform Console, with what each confirmation link answers
- `internal/paymentprovider`: what a web payment provider declares and implements, and the events it turns its notifications into
- `startNextCheckout` and `completeBrowserCheckout` in `api/publicapi`, and `db/query/payment_checkout.sql`: how a checkout is started, reused by a retry, started again once it has expired, and completed from the reader's browser
- `ProcessPaymentWebhook` in `api/publicapi`, `internal/paymentrecord`, and the queries in `db/query/payment_refund.sql` and `db/query/payment_dispute.sql`: what a payment, a refund, and a dispute write, in whichever order they arrive, and what revokes a purchase
- `proto/publira/v1/catalog.proto` and `proto/publira/v1/subscription.proto`: how an in-app purchase and a store subscription are started, confirmed, and followed through the stores' notifications
- `recordSubscription` and `recordStoreSubscription` in `api/publicapi`, `internal/storesubscription`, and `NewSubscriptionCancelHandler` in `internal/outbox`: how a subscription follows whoever bills it, and what happens to it when the reader's account is deleted
- `ContactService.ProcessInboundEmailWebhook` in `proto/publira/v1/contact.proto`: how a reader's emailed reply is matched to its contact message, stored, and bounded

## Graceful shutdown

On SIGINT / SIGTERM, `publira server` and `publira worker` stop within 30 seconds. Give the orchestrator a SIGKILL grace period longer than that (on Kubernetes, a `terminationGracePeriodSeconds` of 45 or more). Draining readiness at the load balancer is configured separately.

## Episode purchases

A paid episode is sold as a one-time payment, through one of the web payment providers the tenant holds or, in a tenant's app, through the in-app purchase of the App Store or Google Play. A web payment provider is a package under `internal/paymentprovider` that implements `paymentprovider.Provider`, and `providers.Registry()` lists the ones a tenant may choose from. This build ships [Stripe](#stripe), [PAY.JP](#payjp), [PayPay](#paypay), and [Paidy](#paidy).

`web-storefront` receives the notifications on the tenant's public domain and forwards the raw body and the headers to the API server. The App Store's payload carries its own signature, so its body goes alone:

| `POST` | RPC | Sender |
| --- | --- | --- |
| `/api/v1/webhook/payment/<provider>` | `ProcessPaymentWebhook` | The web payment provider; its section below names what to register |
| `/api/v1/webhook/payment/app-store` | `ProcessAppStoreNotification` | App Store Server Notifications V2. Register the URL for both the production and the sandbox server in App Store Connect |
| `/api/v1/webhook/payment/google-play` | `ProcessGooglePlayNotification` | A Cloud Pub/Sub push subscription in the tenant's own Google Cloud project, with authentication on: the service account is the one saved under Google Play, and the audience is this URL |

A notification that does not verify or cannot be read is answered 400, one from a provider the registry does not know 404, and one the tenant has no usable configuration for 503, which the provider retries.

`AdminPaymentSettingsService` reads and writes a tenant's settings, but for the platform's default currency:

| Setting | Stored in |
| --- | --- |
| The web payment providers and their credentials | `tenant_payment_providers`, one row per tenant and provider, every field encrypted |
| The currency the tenant sells in, as an ISO 4217 code | `tenant_payment_config.currency`. A tenant that has saved none sells in `platform_config.default_currency`, which `publiractl setup --default-currency` or the initial setup screen takes, `publiractl platform set --default-currency` changes, and which is `USD` until one is given |
| How the app sells | `tenant_config.app_purchase_route`: `external_checkout` for the web checkout, or `store` for the store's in-app purchase |
| The App Store Connect API key: issuer ID, key ID, and `.p8` private key | `tenant_app_store_config` |
| The JSON key of the Google Play service account | `tenant_google_play_config` |

The app each store sells in is the one the tenant's mobile app association names. Every price is an integer in the minor unit of the tenant's currency, so a price of 500 is 500 yen in JPY and 5.00 dollars in USD, and every recorded amount names its currency beside it.

### Stripe

`internal/paymentprovider/stripe` starts a hosted Checkout Session per purchase. A session whose `livemode` is false completes a test purchase. It charges in the currencies Stripe states a minimum charge for, less ISK and UGX. Its fields are the secret key (`secret_key`) and the webhook signing secret (`webhook_secret`), both secret and required, and it signs its notifications in `Stripe-Signature`.

| Event | Answered as |
| --- | --- |
| `checkout.session.completed` | `PurchaseCompleted` for a settled checkout, `CheckoutPaymentPending` for an unpaid checkout with a tenant promotion code, or `Ignored` for other unpaid checkouts. In subscription mode, `SubscriptionChanged` or `Ignored` for a session that names no plan |
| `checkout.session.async_payment_succeeded` | `PurchaseCompleted` for a delayed method once it is paid; `SubscriptionChanged` in subscription mode |
| `checkout.session.async_payment_failed` | `CheckoutExpired` for a purchase with a tenant promotion code, otherwise `Ignored` |
| `checkout.session.expired` | `CheckoutExpired`, or `Ignored` for a session that names no purchase or is in subscription mode |
| `charge.refunded` | `Refunded` |
| `refund.updated`, `refund.failed` | `RefundFailed` for a refund that failed or was canceled, with what stays refunded read from the payment intent's charge, or `Ignored` for any other change |
| `charge.dispute.created` | `Disputed` |
| `charge.dispute.closed` | `DisputeLost` for a dispute closed as lost, or `Ignored` for one won or an inquiry closed without becoming a chargeback |
| `customer.subscription.updated`, `customer.subscription.deleted` | `SubscriptionChanged`, or `Ignored` for a subscription that names no plan |
| `invoice.payment_failed` | `SubscriptionChanged` naming the subscription the invoice bills, or `Ignored` for an invoice no plan's subscription raised |
| `invoice.paid` | `SubscriptionPaid` with the amount, the period its subscription lines bill for, and the payment intent read from the invoice's payments, or `Ignored` for an invoice no plan's subscription raised or one that paid nothing |
| Any other | `Ignored` |

In the Stripe Dashboard, register the tenant's public domain `https://<tenant-domain>/api/v1/webhook/payment/stripe` as the webhook endpoint and enable the events above. A tenant that sells no subscription plan may leave out `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`, and `invoice.paid`. For local development, forward with the Stripe CLI:

```bash
stripe listen --forward-to localhost:3080/api/v1/webhook/payment/stripe
```

Save the `whsec_...` it prints as that tenant's webhook signing secret through `UpsertTenantPaymentProvider`. For test cards, Stripe's `4242 4242 4242 4242` with any future date and a valid CVC works.

### PAY.JP

`internal/paymentprovider/payjp` starts a hosted Checkout Session per purchase on PAY.JP's API v2, cards only and with 3-D Secure required. A payment flow whose `livemode` is false completes a test purchase. It charges in JPY alone. Its fields are the secret key (`secret_key`) and the webhook token (`webhook_token`), both secret and required.

In the PAY.JP dashboard, register `https://<tenant-domain>/api/v1/webhook/payment/payjp` as the webhook endpoint, and store the secret key from the API settings page and the webhook token from the account settings. For local development, log in with the [PAY.JP CLI](https://docs.pay.jp/v2/guide/developers/payjp-cli) and forward test-mode events, which it delivers with the headers PAY.JP sends them with:

```bash
payjp-cli login
payjp-cli listen --forward-to localhost:3080/api/v1/webhook/payment/payjp
```

For test cards, `4242 4242 4242 4242` with any future date and any three-digit CVC works; in test mode, 3-D Secure shows PAY.JP's test authentication screen, where the outcome is chosen.

### PayPay

`internal/paymentprovider/paypay` creates a code per purchase on PayPay's Open Payment API for Web Payment (`POST /v2/codes` with `codeType` `ORDER_QR`), which the reader pays in the PayPay app or on PayPay's web page. It charges in JPY alone. Its fields are the API key (`api_key`) and the API secret (`api_secret`), both secret and required, which sign every request with PayPay's HMAC authentication; the merchant ID (`merchant_id`), required and not secret, which every request names in `X-ASSUME-MERCHANT`, as PayPay asks of every request; and the environment (`environment`), neither secret nor required: empty for production (`https://apigw.paypay.ne.jp`), and `sandbox` for PayPay's sandbox (`https://apigw.sandbox.paypay.ne.jp`), every payment of which is a test purchase.

A notification is answered by the payment it names, read from the API under the tenant's key:

| Payment `status`                         | Answered as           |
| ---------------------------------------- | --------------------- |
| `COMPLETED`, `REFUNDED`                  | `PurchaseCompleted`   |
| `FAILED`, `CANCELED`, `EXPIRED`          | `CheckoutExpired`     |
| `CREATED`, `AUTHORIZED`, `REAUTHORIZING` | `Ignored`             |
| Not held under the tenant's key          | `ErrInvalidSignature` |

Any other notification, such as the reconciliation file's `file.created`, is `Ignored`.

In PayPay for Developers, copy the API key, the API secret, and the merchant ID of the environment the tenant sells in, and register `https://<tenant-domain>/api/v1/webhook/payment/paypay` as the URL the transaction events are sent to. The worker reads every checkout's payment back whether its notification arrives or not, so local development needs no tunnel: save the sandbox's key, secret, and merchant ID with `environment` set to `sandbox`, start a purchase, and pay the code as one of the test users PayPay for Developers lists for the sandbox. The episode opens once the worker reads the payment back, which it tries again every ten minutes while the code can still be paid.

### Paidy

`internal/paymentprovider/paidy` takes payments through Paidy Checkout, the script Paidy serves at `https://apps.paidy.com/`, which lets a reader pay later with a phone number and an email address and no card. It charges in JPY alone. Its fields are the public key (`public_key`), public and required, which the storefront page configures the script with, and the secret key (`secret_key`), secret and required, which every request of Paidy's API (`https://api.paidy.com`, `Paidy-Version: 2018-04-10`) is made under. An account holds a pair of keys for its test mode and another for live payments, on the same API, and a payment made with the test keys reads `"test": true`, which completes a test purchase.

The script runs on the storefront page at `/pay/paidy/<checkout_id>`. A notification is answered by its `status` and the payment it names, read from the API under the tenant's secret key:

| Notification `status` | Answered as |
| --- | --- |
| `authorize_success`, `capture_success` | `CheckoutAuthorized` for an authorized or captured payment that names an `order_ref`, which the server completes as it completes the page's, or `Ignored` for any other |
| `refund_success` | `Refunded`, with the total of the payment's `refunds` |
| Any other, such as `close_success` and `update_success` | `Ignored` |
| A payment not held under the tenant's key | `ErrInvalidSignature` |

In Paidy's merchant dashboard, copy the public key and the secret key of the mode the tenant sells in, and register `https://<tenant-domain>/api/v1/webhook/payment/paidy` as the webhook URL, under the test URL for the test keys, since Paidy sends a test payment's notifications to that URL alone. Local development needs no tunnel: the page completes the checkout itself. Save the test keys, start a purchase, and pay as the buyer Paidy's testing guide gives for a successful payment (`successful.payment@paidy.com`, `08000000001`, and the code `8888`).

### Adding a payment provider

A provider whose specification and sandbox are public, such as PayPay or Paidy, is contributed to this repository through the steps below. GMO Payment Gateway, SB Payment Service, Sony Payment Services, and Veritrans give their specifications and test environments to merchants under contract only, and a provider of theirs is not contributed here: nobody without a contract can read what its code is written against, so nobody here could review it or keep it working when the provider changes. The operator who holds the contract implements it in their own fork of this repository, as the Apache License 2.0 permits, and runs it from there.

The steps are written for that fork as much as for this repository. A fork registers its provider and records its fixture in the same way, and the notifications recorded in the provider's sandbox are what hold the provider to the same contract as the providers this build ships in the fork's own CI.

```text
internal/paymentprovider/
├── provider.go           # Provider, Declaration, Field, Credentials, and the events
├── registry.go           # Registry, and the rules a declaration is checked against
├── subscription.go       # Subscription, its statuses, and the events a provider that sells plans reports
├── paymentprovidertest/  # The contract suite: Fixture, RunParse, Harness, Run
├── providers/            # providers.Registry(), the providers this build ships
│   └── providerstest/    # The contract fixture of every registered provider
└── <id>/                 # One provider
    ├── <id>.go
    └── <id>test/         # Its contract fixture
        └── testdata/     # Notifications recorded from its sandbox
```

1. **Implement `paymentprovider.Provider`** in `internal/paymentprovider/<id>`. The doc comments of `Provider`, `Declaration`, and the events say what each method answers. A provider that differs in one of these ways implements an interface beside it, whose doc comment says what it adds:

   | The provider | Implements or declares |
   | --- | --- |
   | Carries nothing of the purchase on its payment | `Declaration.StoredCheckouts` and `CheckoutLifetime`, with `PaymentsByCheckout` when its API reads a payment by the checkout's id alone |
   | Signs no notification | An empty `Declaration.SignatureHeader`, and `UnsignedNotifier` |
   | May send a payment's notification only once | `CheckoutFollower` |
   | Sends no notification of a refund | `RefundFollower` |
   | Creates its payments only through a script in the reader's browser | `BrowserCheckout` |
   | Tells a test payment by the credentials rather than by the payment | `TestModeByCredentials` |

2. **Register it** in `providers.Registry()`.
3. **Record its fixture.** `<id>test` implements `paymentprovidertest.Fixture`, and a constructor for it is added to the map in `providers/providerstest`. To record the notifications, point the sandbox's at a URL you can read (for Stripe, `stripe listen --print-json`), make a test payment, refund it, and save each body the sandbox delivers under `testdata/`, with any personal data in it replaced by placeholders. `stripetest` is the worked example, and the fake providers of `paymentprovidertest/readbacktest` are the ones for the interfaces in step 1. The other fixture interfaces in `paymentprovidertest` cover what only some providers do, such as a refund that fails after it was accepted.
4. **Run the contract.** `TestEveryRegisteredProviderReadsItsNotifications` in `providers`, part of `pnpm test:server:short`, reads the fixture's notifications through the provider, and `TestDBEveryRegisteredPaymentProviderPassesTheContract` in `api/publicapi`, part of `pnpm test:server`, delivers them through `ProcessPaymentWebhook` to PostgreSQL. Both fail, naming the provider, while it has no fixture.
5. **Add its console copy.** The payment settings page of `web-admin` lists the provider under its `DisplayName` and labels each field through the switches in `apps/web-admin/app/[tenant_id]/[locale]/(protected)/integrations/payment/_components/payment-provider-fields.tsx`, which name every key statically, so a key in the catalogs alone changes nothing on the page. Add `admin.settings.payment.fields.<id>.<field>`, the field's label, to every catalog in `locales/`, and give `PaymentCredentialName` a `case` for `<id>.<field>` that renders it. Do the same with `admin.settings.payment.field_sources.<id>.<field>`, which says where in the provider's dashboard the value is found, in `PaymentCredentialSource`. A field with no `case` shows the name it is declared under, and nothing about where to find it.
6. **Document its setup** in a section beside [Stripe](#stripe): what a tenant registers with the provider, and how to reach the sandbox from local development.

The settings store, the admin RPCs, the webhook route, and the proxy routes are generic over the declaration, so nothing else changes, in this repository or in a fork.

## Subscription plans

A tenant sells a subscription plan through Stripe alone: `subscriptions` and `subscription_payments` record what it sold under Stripe's ids, so the server takes `*stripe.Provider` rather than any `paymentprovider.Provider` wherever a plan is sold or its subscription is read, recorded, or canceled. A plan (`subscription_plans`) names a recurring Stripe Price, keeps the amount and interval that Price bills, which never change in Stripe, and opens the whole catalog, the series of some labels, or some series (`subscription_plan_targets`). `AdminSubscriptionPlanService` manages them, reading the Price from the tenant's Stripe account whenever a plan is saved with a new one, and `SubscriptionService` in `publira.v1` lists the published ones, starts a checkout, and answers the reader's subscription.

A plan may also name the auto-renewable subscription it is sold as in the tenant's iOS app (`app_store_product_id`) and in its Android app (`google_play_product_id`), each unique within the tenant and entered rather than derived from the Price. A subscription the app buys there is a `subscriptions` row too, with `provider` `app_store` or `google_play` in place of `stripe`, the store's own ID of it in `store_subscription_id` (the App Store's `originalTransactionId`, or the Play purchase token), the product in `store_product_id`, and none of Stripe's columns. `is_test` marks a subscription of Stripe's test mode, the App Store sandbox, or a Play license tester, and `ended_at` is when one that is over ended, as Stripe or the store reported it. Everything that reads `subscriptions` for access, `episode_grants` and the subscriber count among them, reads it whoever bills it, and so does `billed_subscriptions`, the ones someone goes on billing; the reads of Stripe's ids from it pass over a row that names none.

## Coins

A tenant may sell coins that its readers buy in advance and spend on its episodes once two switches are on: the platform policy's `tenant_coins_allowed`, and the tenant's own `enabled` in `tenant_coin_config`. `AdminCoinService` manages the tenant's side.

- **Settings.** `tenant_coin_config` holds the switches, what one coin is worth, how long a purchased coin lasts, and the disclosures a prepaid instrument carries.
- **Name.** `tenant_coin_name_translations` holds the word readers see, one row per locale, and `tenant_coin_name_for(tenant_id, locale)` picks the one to show.
- **Packs.** `tenant_coin_packs` holds the coins, bonus coins, and price of each pack.
- **Balances.** `coin_grants` holds each grant of coins to a reader, with the coins of it left unspent and when they expire; a reader's balance is the unspent coins of the grants that have not expired. `coin_transactions` is the reader's history of grants, spends, revocations, and expiries, and `coin_spend_allocations` records which grants each spend drew on and what the coins drawn were worth. `CoinService` answers the settings, the balance, and the history to readers, and `PayEpisodeWithCoins` opens an episode by spending its price in coins from the grants that expire first, recording a purchase under the provider `coins` at what those coins were paid for. A royalty statement and the revenue statistics count that purchase as the sale, and leave the pack's own purchase out. The worker's `ticker.expire_coin_grants` records the coins a grant held when it expired.

## Contact message replies by email

Staff answer a contact message from the console, and the `contact_message_reply_email` outbox handler mails the answer to the reader through the tenant's SMTP settings. Where the reader's reply goes depends on whether the tenant receives inbound email:

- **Not configured.** The answer's `Reply-To` is the answering staff member's account address, so the reply lands in that person's mailbox and Publira never sees it.
- **Configured and ready.** The answer's `Reply-To` is the message's own address on the tenant's inbound domain, `contact+<message public id>@<inbound domain>`. The provider receives the reply there and posts it to `POST /api/v1/webhook/email/<provider>` on `web-storefront`, which forwards the raw body and every header to `ContactService.ProcessInboundEmailWebhook`.

Each answer also carries the message's reference (`contact_messages.reference`), the code `SubmitContactMessage` answered the reader with and the `contact_message_received_email` acknowledgement repeated, by which staff find the message through `AdminContactService.GetContactMessageByReference`.

An inbound provider is a package under `internal/inboundprovider` that implements `inboundprovider.Provider`, and `providers.Registry()` lists the ones a tenant may choose from. Tenant administrators choose one from `ListInboundEmailProviders` and store it, the inbound domain, and the credential fields it declares through `AdminInboundEmailSettingsService`; the fields are stored encrypted in `tenant_inbound_email_config` and shown back masked. The settings are ready once they are enabled with a domain and every required field.

The tenant points the inbound domain's MX records at the provider. A domain of its own, such as `reply.<tenant domain>`, keeps the tenant's other mail where it is.

### SendGrid Inbound Parse

`internal/inboundprovider/sendgrid` reads both forms Inbound Parse posts, the parsed one and the raw MIME one. Inbound Parse signs nothing, so its one field is a webhook token (`webhook_token`, secret and required) that the tenant chooses and puts in the destination URL as the basic auth password. In SendGrid, add the inbound domain under **Settings → Inbound Parse** with the destination URL `https://inbound:<token>@<tenant-domain>/api/v1/webhook/email/sendgrid`.

### Resend

`internal/inboundprovider/resend` verifies the Svix signature of an `email.received` event and reads the mail's text and headers from Resend's receiving API, since the event carries only metadata. Its fields are the API key (`api_key`) and the webhook signing secret (`webhook_secret`), both secret and required. In Resend, add the inbound domain for receiving, and register `https://<tenant-domain>/api/v1/webhook/email/resend` as a webhook for `email.received`.

### Mailgun

`internal/inboundprovider/mailgun` reads what a Route's `forward()` action posts to a URL ending in `json`: the mail already parsed into one JSON document, attachments included, signed over the whole body in `X-Mailgun-Signature`. The post carries the whole mail, so nothing is read from Mailgun's API, and the EU and US regions need no setting. Its one field is the HTTP webhook signing key (`webhook_signing_key`, secret and required), found under **Settings → API Security** in Mailgun; for a domain on a subaccount, the subaccount's key and the primary account's both work. In Mailgun, add the inbound domain under **Domains** and point its MX records at the ones Mailgun shows for receiving, then create a Route under **Receiving** with the filter `match_recipient(".*@<inbound domain>")` and the action `forward("https://<tenant-domain>/api/v1/webhook/email/mailgun/json")`.

### Amazon SES

`internal/inboundprovider/ses` reads what an SNS topic delivers to an HTTPS subscription when an SES receipt rule publishes to it. A rule's SNS action puts the mail in the notification's `content`, base64 when the action's encoding is `BASE64`, and SES fails that action for a mail over 150 KB. A rule's S3 action writes the mail to a bucket and publishes where it is, and the provider reads it from there with the tenant's AWS access key. Either way the envelope recipients come from `receipt.recipients` and are matched ahead of the mail's `To` and `Cc`, and the SES message id is the delivery key.

The SNS signature (`SignatureVersion` 1 or 2) proves only that SNS sent the request, and any AWS account can subscribe its own topic to the URL. A request is therefore the tenant's when it also carries the webhook token as the basic auth password of the subscription URL and names the stored topic ARN; the signing certificate is fetched only from an HTTPS URL on an `sns.<region>.amazonaws.com` host. A `SubscriptionConfirmation` that passes all three is confirmed by fetching its `SubscribeURL`, and anything but a `Received` notification is ignored. SNS sends the credentials in the subscription URL only once a response challenges it for them, which `web-storefront` does on every 401 from this path.

| Field |  |  |
| --- | --- | --- |
| `webhook_token` | secret, required | The basic auth password of the subscription URL |
| `topic_arn` | required | The topic the receipt rule publishes to |
| `access_key_id` |  | The S3 action only: the access key of an IAM user allowed `s3:GetObject` on the bucket, and `kms:Decrypt` on the key when the bucket's default encryption is SSE-KMS. A notification from the S3 action with no key stored is answered as unavailable |
| `secret_access_key` | secret | The secret of that access key |
| `region` |  | The bucket's region, when it is not the topic's |
| `bucket` |  | When stored, the one bucket a mail is read from |

In SES, in a region that [receives email](https://docs.aws.amazon.com/general/latest/gr/ses.html#ses_inbound_endpoints), verify the inbound domain and point its MX record at `inbound-smtp.<region>.amazonaws.com`, create an SNS topic in the same region, and add a receipt rule for the domain with an S3 action that names the topic, or with an SNS action whose encoding is Base64. Save the provider in the console, then subscribe `https://inbound:<token>@<tenant-domain>/api/v1/webhook/email/ses` to the topic over HTTPS with raw message delivery off.

### Raw MIME over HTTPS

`internal/inboundprovider/mime` reads one whole RFC 5322 mail posted as the request body with `Content-Type: message/rfc822`, for anything that can hand a received mail to an HTTPS endpoint and has no provider of its own: a Cloudflare Email Worker, a Postfix `pipe` transport running `curl`, a script. Nothing on that side signs what it posts, so its one field is a webhook token (`webhook_token`, secret and required) that the tenant chooses and the sender sends as the basic auth password, the same way SendGrid does: `https://inbound:<token>@<tenant-domain>/api/v1/webhook/email/mime`. A post with another token is refused as unsigned, and one whose body is not a mail with a `From` is refused as malformed.

The `X-Envelope-To` request header names the envelope recipients, comma-separated, and they are matched ahead of the mail's `To` and `Cc`. A mail an alias or a forward passed on often no longer names `contact+<message public id>@<inbound domain>` in its headers, while the side that received it still knows the address it was delivered to: a Cloudflare Email Worker's `message.to`, Postfix's `${recipient}`. The Worker and the Postfix transport that post this way are on the [Email page](../docs/en/4-console/3-setup/7-email.md#posting-raw-mail-from-cloudflare-email-routing) of the documentation.

The **Email** page under **Integrations** in `web-admin` is where a tenant administrator does this: it shows the webhook URL to register on the tenant's domain and, once a domain is saved, the reply address pattern `contact+*@<inbound domain>`.

To have a provider post to a development machine, put a tunnel in front of the edge that rewrites the `Host` header to the seed tenant's domain, which `web-storefront` resolves the tenant from, such as `cloudflared tunnel --url http://localhost:3080 --http-host-header localhost:3080`, and register the tunnel's host in place of the tenant's domain. The raw MIME provider needs no tunnel: anything on the machine can post to `http://localhost:3080/api/v1/webhook/email/mime`.

### Adding an inbound provider

The layout follows `internal/paymentprovider`: implement `inboundprovider.Provider` in `internal/inboundprovider/<id>`, register it in `providers.Registry()`, and add a fixture implementing `inboundprovidertest.Fixture` in `<id>/<id>test` to the map in `providers/providerstest`. `TestEveryRegisteredProviderReadsItsWebhook` in `providers` runs `RunParse` against the fixture, and `TestDBEveryRegisteredInboundProviderStoresAReply` in `api/publicapi` delivers its requests through `ProcessInboundEmailWebhook` to PostgreSQL; both fail, naming the provider, while it has no fixture.

The **Email** page lists the provider under its `DisplayName` and labels each field through the switches in `apps/web-admin/app/[tenant_id]/[locale]/(protected)/integrations/email/_components/tenant-inbound-email-settings-form.tsx`, which name every key statically, as the payment form's do. Add `admin.settings.inbound_email.fields.<id>.<field>`, the field's label, and `admin.settings.inbound_email.field_sources.<id>.<field>`, which says where the value comes from, to every catalog in `locales/`, and give `InboundEmailCredentialName` and `InboundEmailCredentialSource` each a `case` for `<id>.<field>` that renders its key. A field with no `case` shows the name it is declared under, and nothing about where to find it.

Document its setup in a section beside [SendGrid Inbound Parse](#sendgrid-inbound-parse). A service that can post the whole mail to a URL needs no package of its own: [Raw MIME over HTTPS](#raw-mime-over-https) already reads it.

## Bounces and complaints of notification mail

A relay that accepts a mail may still learn later that the mailbox does not exist, or that the reader marked the mail as spam. The provider behind the relay reports either to a webhook, and Publira stops sending the reader notification mail:

- **A permanent bounce** sets `users.email_undeliverable_at`, as a refusal in the SMTP conversation does. Proving the address again, by confirming it or by following a password reset link mailed to it, clears it.
- **A complaint** sets `users.email_complained_at`. Only confirming a different address clears it, because the address takes mail and its reader said they do not want this one.

Both keep every notification mail from the reader, an announcement to everyone included, and change none of their notification settings. A temporary bounce changes nothing.

There are two endpoints, one for each kind of relay a tenant's mail goes out through, and each has settings of its own:

| Relay | Settings | Webhook RPC |
| --- | --- | --- |
| A tenant's own SMTP settings | `AdminMailEventSettingsService`, in `tenant_mail_event_config` | `NotificationService.ProcessMailEventWebhook` |
| The platform's SMTP settings, shared by every other tenant | `PlatformMailEventSettingsService`, in `platform_mail_event_config` | `PlatformMailEventWebhookService.ProcessPlatformMailEventWebhook` |

A provider posts to `/api/v1/webhook/mail-events/<provider>`, the `webhook_path` that the settings services list it with. The web app that serves the path forwards the raw body and every header to the endpoint's RPC: `web-platform`, on the Platform Console's host, for the platform's relay, and `web-storefront`, on the tenant's domain, for a tenant's own. A tenant administrator chooses the provider, stores its credentials, and copies the URL on the **Email** page under **Integrations** in `web-admin`.

Before the worker hands a notification mail to the relay, it records the mail in `notification_email_deliveries` under a `Message-ID` of its own, with the relay, the tenant, the reader, and the address. A report has to be signed with the credentials of the endpoint it arrived at, and is applied only to the delivery that its `Message-ID` names, that went through that endpoint's relay, and whose address is the one reported; for a tenant's endpoint, the delivery is also that tenant's. A report that names no such delivery is acknowledged and does nothing: the address alone never picks a reader. Neither does a report about a mail sent before the reader proved the address again or replaced it, or one delivered twice. A delivery is kept for 30 days, and `purge-notification-email-deliveries` deletes it after that.

A mail event provider is a package under `internal/mailevent` that implements `mailevent.Provider`, and `providers.Registry()` lists them. Its `ReferenceHeaders` are the headers a mail carries for the provider to give its `Message-ID` back in a report, written once the provider is enabled for the relay.

A relay with no provider here, such as an SMTP server of one's own, reports nothing, and only the refusals in the SMTP conversation are recorded.

### SendGrid events

`internal/mailevent/sendgrid` reads the Event Webhook: a `bounce` event whose `type` is `bounce`, and `spamreport`. Its one field is the verification key of the **Signed Event Webhook** (`verification_key`, required), a public key and so not a secret.

SendGrid returns the `Message-ID` through the unique arguments that Publira names in each mail's `X-SMTPAPI` header, which needs nothing set in SendGrid. In SendGrid, create an Event Webhook that posts **Bounced** and **Spam Reports** to `/api/v1/webhook/mail-events/sendgrid`, and turn on its signature verification.

### Mailgun events

`internal/mailevent/mailgun` reads the `failed` event of severity `permanent` and reason `bounce`, and `complained`. Its one field is the HTTP webhook signing key (`webhook_signing_key`, secret and required), found under **Settings → API Security**; for a domain on a subaccount, the subaccount's key and the primary account's both work.

Mailgun returns the `Message-ID` through the variables that Publira names in each mail's `X-Mailgun-Variables` header, which needs nothing set in Mailgun. In Mailgun, add `/api/v1/webhook/mail-events/mailgun` to the sending domain as the webhook for **Permanent Failure** and **Spam Complaints**.

### Amazon SES events

`internal/mailevent/ses` reads what an SNS topic delivers to an HTTPS subscription: a `Bounce` of type `Permanent`, and a `Complaint`. It leaves out the ones SES raises without sending the mail, because the address is on a suppression list. It verifies the topic the way [the inbound provider](#amazon-ses) does.

| Field |  |  |
| --- | --- | --- |
| `webhook_token` | secret, required | The basic auth password of the subscription URL |
| `topic_arn` | required | The topic SES publishes to |

SES replaces a mail's `Message-ID` and returns the original one only among the mail's original headers, so a report without them does nothing. In SES, give the sending identity's **Bounce** and **Complaint** feedback notifications the SNS topic, and turn on **Include original email headers** for both; the events of a configuration set carry the headers already. Save the settings, then subscribe `https://events:<token>@<host>/api/v1/webhook/mail-events/ses` to the topic over HTTPS with raw message delivery off.

### Adding a mail event provider

A provider can be added only when it documents that a report returns a reference set on the mail over SMTP, the `Message-ID` or a value named in a header. Implement `mailevent.Provider` in `internal/mailevent/<id>`, register it in `providers.Registry()`, and add to `internal/mailevent/maileventtest` a fixture of the provider and its recorded payloads, `testdata/<id>_bounce.json`, `<id>_temporary_bounce.json`, and `<id>_complaint.json`. `TestEveryRegisteredProviderReadsItsReports` fails, naming the provider, while it has no fixture, and `maileventtest.RunEndpoint` posts the payloads of every fixture to both endpoints over PostgreSQL.

The Platform Console draws the settings from the provider's declaration, and shows a field under its declared name until it has copy for it. Add the field's label, where its value comes from, and how the webhook URL is registered to `platform.settings.mail_events` in every `locales/*.json`, with a case for each in `mail-event-credential.tsx` and `mail-event-settings-form.tsx` of `apps/web-platform`.

The **Email** page of `web-admin` lists the provider under its `DisplayName` and labels each field through the switches in `apps/web-admin/app/[tenant_id]/[locale]/(protected)/integrations/email/_components/tenant-mail-event-settings-form.tsx`. Add `admin.settings.mail_events.fields.<id>.<field>`, `admin.settings.mail_events.field_sources.<id>.<field>`, and `admin.settings.mail_events.webhook_url_<id>_description` to every catalog in `locales/`, and give `MailEventCredentialName`, `MailEventCredentialSource`, and `MailEventWebhookNote` each a `case` that renders its key.

## Image storage configuration

The installation has one object store, saved in `platform_storage_config` through `PlatformStorageSettingsService` or `publiractl storage set`: its backend, then the bucket and public base URL, with, for an S3-compatible store (`s3`), the region, endpoint, path-style mode, and an optional access key, and for Google Cloud Storage through its JSON API (`gcs`, `internal/storage/gcs`), an optional service account key. No process reads it from its environment. `publira server` (the tenant console's uploads and images on the admin pool, the storefront's images and the readers' icon uploads on the public pool), the worker's `maintenance.purge_orphan_images`, `maintenance.build_data_exports`, and `maintenance.purge_data_exports`, and the `publiractl job` commands of the same names each resolve it from that row and read the row again every 30 seconds (`platformstorage.RefreshInterval`), so a saved change reaches every process without a restart.

Every process starts with nothing saved. Until something is, an upload fails with `FailedPrecondition` and the `STORAGE_NOT_CONFIGURED` reason, an image answers `503`, and the orphan sweep fails (the worker cancels the job).

- An access key or a service account key saved with the configuration is stored encrypted, so each of those processes needs `PUBLIRA_SECRET_ENCRYPTION_KEYS` / `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID` to use it.
- Without one, each process signs with the credential it finds for itself: on `s3`, what the AWS SDK finds (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`, a web identity token, or an instance role); on `gcs`, Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS`, the attached service account, or Workload Identity Federation).

### Initializing the bucket

Creating the bucket is not the application's responsibility (it is never created from a regular request). In the development environment, the following task prepares it idempotently:

```bash
pnpm init:storage
```

It creates `PUBLIRA_S3_BUCKET` with the aws CLI, succeeds as-is when the bucket already exists, and saves that bucket (with `PUBLIRA_S3_ENDPOINT`, `PUBLIRA_S3_FORCE_PATH_STYLE`, and `AWS_REGION`) as the platform's object store with `publiractl storage set`, signed with the ambient credential. It runs that command through `go run`, or through the binary `PUBLIRA_PUBLIRACTL` names when that is set, as the E2E stack sets it to its own `server/bin/publiractl`. Those variables are read by the scripts alone. `pnpm dev:all` runs it before starting each server. `pnpm run setup`, the E2E preparation, and the bootstrap check run `pnpm seed:storage` instead, which creates the bucket the same way and then uploads the images the development seed's rows name. Production buckets are out of scope and are provisioned separately, together with their IAM and lifecycle settings.

### Development environment (RustFS)

The Dev Container starts the S3-compatible RustFS and connects to it path-style (endpoint `http://rustfs:9000`, bucket `publira`, with the local-only credentials `publira` / `publirapass`). The console URL is under [Dependency services](../CONTRIBUTING.md#dependency-services) in `CONTRIBUTING.md`, and the values to export on the host under [Environment variables on the host](../CONTRIBUTING.md#environment-variables-on-the-host).

The Go integration tests against RustFS use the Testcontainers helper `StartRustFS` in `internal/testutil` to verify uploads in `internal/storage/s3` and fetches in `internal/imageserver`, and those of `internal/storage/gcs` run against [fake-gcs-server](https://github.com/fsouza/fake-gcs-server) through `StartFakeGCS` (both skipped under `-short` or without Docker).

## Image delivery

After checking permissions, the image routes of `publira server` deliver an image at the size `w` / `h` ask for and the quality `q` asks for. What they deliver depends on whether the server has the [image processing service](#converting-through-the-image-processing-service), which is optional:

| Stored image | With the service | Without it |
| --- | --- | --- |
| JPEG | AVIF or WebP, whichever the `Accept` prefers; for one that names neither, JPEG, scaled down to the size asked for | JPEG, scaled down to the size asked for |
| PNG | AVIF or WebP, whichever the `Accept` prefers; for one that names neither, PNG, scaled down to the size asked for | PNG, scaled down to the size asked for |
| WebP | AVIF or WebP, whichever the `Accept` prefers; for one that names neither, JPEG, or PNG when it has transparency; all scaled down to the size asked for | JPEG, or PNG when it has transparency, scaled down to the size asked for |
| GIF | AVIF or WebP, whichever the `Accept` prefers; for one that names neither, PNG, scaled down to the size asked for | PNG, scaled down to the size asked for |
| AVIF | AVIF or WebP, whichever the `Accept` prefers; for one that names neither, JPEG, or PNG when it has transparency; all scaled down to the size asked for | As it is stored |
| Animation | As it is stored | As it is stored |

Without the service the server scales in Go (`imageproc.ScaleDown`) and makes neither WebP nor AVIF, so its answers do not depend on `Accept`.

An image that is only scaled down, which is every one without the service and, with it, a WebP, an AVIF answered as one, or another image asked for by an `Accept` that names neither WebP nor AVIF, is delivered as it is stored when it is asked for at no size or is within the size asked for. The orientation a JPEG or a PNG records is applied, and the color profile is kept. An image whose colors a JPEG or a PNG of 8 bits cannot keep, which is one in CMYK or in HDR, a WebP that records an orientation, and one that cannot be decoded or comes out over 20 MiB, are delivered as they are stored too.

With the service, an AVIF is converted at any size, also when it is asked for at none, for a client whose `Accept` does not list AVIF, which may not show it. A client that lists AVIF gets it as it is stored when it asks for no size. What is made of an AVIF is in sRGB, whatever format it is answered in: one in HDR is tone-mapped, and colors outside sRGB are brought into it, as those of [an upload](#the-renditions-of-an-upload) are. An AVIF the service cannot read or map, such as one with a gain map, is delivered as it is stored to every client.

A resize never goes past the original's own size: whatever `fit` a request names, it is converted as `scale-down`, and a `w` or `h` above 16383, the longest side WebP encodes, is answered 400 without the original being read. At most one image per available CPU (`GOMAXPROCS`) is scaled at once in this process, and a request beyond them waits for one to finish. The result is kept in an intermediate cache, so the same request does not hit S3 or run the conversion again.

For episode body images on a tenant site, the cached converted plaintext is never returned as-is: the server encrypts it just before the response, bound to a JWT and its `sub`. An encrypted response has `Content-Type: application/octet-stream`, and the following headers are the decryption contract. Non-body public images — the tenant icon, logo, sign-in image, and brand marks, eye catches, creator images — and every response on a console host remain ordinary image responses, because the console renders bodies with an `<img>` that cannot decrypt.

The preview of a withheld body, `GET /images/episodes/{media_id}/preview`, is not a body image in this sense and is never encrypted: it is a JPEG rendered from the page's smallest stored rendition, by `imageproc.BuildEpisodePreview` or by the [image processing service](#converting-through-the-image-processing-service), the same bytes for every reader, cached under a key of its own and served `public`. It answers for the episode's opening pages (`imageproc.EpisodePreviewPageCount`) once the episode is published, applies neither the price nor the tenant's age rule, and ignores `w` / `h` / `fit` / `q` and `Accept`.

| Header | Value / meaning |
| --- | --- |
| `X-Publira-Image-Encryption` | The [algorithm](#the-encryption-of-a-page): `xor-hmac-sha256-v1` or `aes-256-ctr-v1` |
| `X-Publira-Image-Content-Type` | The MIME type after decryption (`image/webp`, `image/avif`, `image/jpeg`, and so on) |
| `X-Publira-Image-Key-Id` | An opaque identifier for the converted rendition |

An episode page delivered as a [puzzle](#episode-pages-as-puzzles) carries `X-Publira-Image-Puzzle` as well, whose value is [encrypted](#the-encrypted-layout) where the page is.

A tenant's image host answers as its storefront, but on an origin other than the storefront's pages, so every response there also carries `Access-Control-Allow-Origin` naming the storefront's origin and `Access-Control-Expose-Headers` naming these four headers, which a cross-origin `fetch()` cannot read otherwise. The storefront's own domain and the console host carry neither.

The keys are derived from the JWT. A client derives them from the `t` in the URL (or the Bearer JWT it sent), the JWT's `sub`, and the headers above, as [The encryption of a page](#the-encryption-of-a-page) states.

Which JWT a body is bound to depends on which rule let the request through:

| Body | Bound to | `Cache-Control` |
| --- | --- | --- |
| Unlocked by a grant — a purchase, a ticket, a credit on the episode, or a staff role in the tenant — or a preview page, below, on a series the tenant's age rule covers | The credential the request carried — the `Authorization` bearer, or the reader's media token on the URL — and its `sub` | `private, max-age=60` |
| Free (`price = 0`), or a preview page: one of the first `episode_listings.preview_page_count` pages of a priced episode | The episode's rotating media token (see [`internal/auth`](internal/auth/doc.go)) and its synthetic `sub` | `public, max-age=3600` |
| Any page or blurred preview opened by a previewed media token, which an answer given under a [preview grant](internal/auth/doc.go) carries: one episode's pages, read as if the episode were public | That token and its `sub`, the reader's or the synthetic one | `private, max-age=60` |

- `PUBLIRA_REDIS_URL`: Redis for the conversion cache. Unset / `disabled` / `off` / `false` means in-process memory only. A `redis://` URL carrying a password stops the process at startup, because that scheme has no TLS: use `rediss://`
- `PUBLIRA_IMAGE_CACHE_TTL`: TTL of the conversion cache (a Go duration above zero or a whole number of seconds of at least 1; default `1h` when unset, and any other value stops `publira server` at startup)

### The encryption of a page

The request chooses between two algorithms, which hide a page equally well. `aes-256-ctr-v1` is the faster one to undo, because browsers and devices run it natively.

| `aes` in the query       | Algorithm            |
| ------------------------ | -------------------- |
| `1`                      | `aes-256-ctr-v1`     |
| None, or any other value | `xor-hmac-sha256-v1` |

- A client that reads `aes-256-ctr-v1` adds `aes=1` when it sends the request. The URLs that the public and the admin API hand out do not carry it, since they reach clients of every release.
- A client decrypts by what `X-Publira-Image-Encryption` names, never by what it asked for: a server of an earlier release ignores the parameter and answers with `xor-hmac-sha256-v1`.
- The parameter is in the URL, so a shared cache that has the whole query in its key keeps the two apart. The conversion cache holds a rendition before it is encrypted, and has one entry for both. `Cache-Control` and `X-Publira-Image-Key-Id` are the same for both.
- The parameter changes nothing on a response that is not encrypted, such as every one on a console host.

In what follows `token` is the JWT as a string, `sub` its subject, `key ID` the value of `X-Publira-Image-Key-Id`, and `||` joins bytes. The encryption covers the body and, on a [puzzle](#episode-pages-as-puzzles), the value of `X-Publira-Image-Puzzle`, each under a key of its own. The encrypted value of that header is sent as base64url without padding.

#### `aes-256-ctr-v1`

AES-256 in CTR mode, without padding or an authentication tag:

- `key = HMAC-SHA256(token, KEY_DOMAIN || 0x00 || sub || 0x00 || key ID)`, all 32 bytes.
- `counter = HMAC-SHA256(token, COUNTER_DOMAIN || 0x00 || sub || 0x00 || key ID)`, the first 16 bytes. It is the initial counter block, and the whole block is incremented as one 128-bit big-endian number (`length: 128` in Web Crypto).

| Encrypted | `KEY_DOMAIN` | `COUNTER_DOMAIN` |
| --- | --- | --- |
| Body | `publira:image:aes-256-ctr:v1` | `publira:image-counter:aes-256-ctr:v1` |
| `X-Publira-Image-Puzzle` | `publira:image-puzzle:aes-256-ctr:v1` | `publira:image-puzzle-counter:aes-256-ctr:v1` |

[`page-encryption.json`](internal/imageserver/testdata/page-encryption.json) has a body and a puzzle with what they are encrypted into, which the server and every client that reads the algorithm are tested against. Its `body` and `encryptedBody` are in hexadecimal.

#### `xor-hmac-sha256-v1`

- `key = HMAC-SHA256(token, DOMAIN || 0x00 || sub || 0x00 || key ID)`, where `DOMAIN` is `publira:image:xor-hmac-sha256:v1` for the body and `publira:image-puzzle:xor-hmac-sha256:v1` for `X-Publira-Image-Puzzle`.
- Block `n` of the stream, counted from 0, is `HMAC-SHA256(key, n)` with `n` as 8 bytes, big-endian. The bytes to encrypt are XORed with the stream.

### Converting through the image processing service

`PUBLIRA_IMAGE_PROCESSOR_URL` is the address of the [image processing service](../crates/image-processor/README.md#the-service), such as `http://image-processor:8090`. With it, a miss of the conversion cache reads the original from the object store and has the service convert it. A miss for an episode preview has the service render it in the same way, and an uploaded image, whether an episode page, an eye catch, or an icon, has [its renditions made there](#the-renditions-of-an-upload). Unset, which is a supported way to run the server, images are scaled down, and previews and renditions made, by `imageproc` in this process. A value that is not an absolute `http` or `https` URL, or that carries credentials, a query, or a fragment, stops `publira server` at startup.

Everything else about delivery stays in `publira server` and is the same with and without the service: who may read an image, `w` / `h`, the cache, and the encryption. The two deliver different bytes of one image, so each keeps cache entries of its own, and an install that adds the service or drops it is not answered from those of the other.

A request takes at most 30 seconds to wait for a place, read the original, and convert it. At most 16 requests do so at once. An original and a rendition are each up to 20 MiB, and held twice while they are sent and received. The caller's trace context is sent with the conversion.

No failure is kept in the conversion cache. What the reader gets:

| Failure | Answer | `Cache-Control` |
| --- | --- | --- |
| The service is unreachable, overloaded, stopping, or too slow, or fails | The original as it is stored; `503` for a [puzzle](#episode-pages-as-puzzles) | `no-store`, since the next request may be converted |
| The service refuses the image: malformed, in a format or with a feature it does not take, or with a side, a pixel count, or a rendition past a limit | The original as it is stored; for a puzzle, one of another format or size first | The route's own |
| None of the 16 places is free in time | `503` | `no-store` |
| The original is over 20 MiB, or cannot be read | `500` | `no-store` |
| The object is missing, or no object store is configured | `404`, `503` | `no-store` |
| The reader hangs up | Nothing; the conversion is stopped |  |

An animation is not a failure, and neither is an image that is only scaled down and that no smaller one can stand in for, as [Image delivery](#image-delivery) lists: both are delivered as they are stored, and cached. A service of the previous release converts no AVIF, and scales no GIF for an `Accept` that names neither WebP nor AVIF. It refuses them, so they are delivered as the table says of an image it refuses.

An AVIF with transparency is made at up to 24 million pixels, and a service of the previous release makes an AVIF of a JPEG alone. In the place of an AVIF that the service refuses for either, a client is delivered a WebP when its `Accept` lists that too, and the original as the table says when it does not.

An episode preview is never answered with the page as it is stored, which its reader may not be allowed to open. Where the table names the original, a preview is answered `503` when the service is unreachable, overloaded, stopping, or too slow, or fails, and `500` when it refuses the page, both `no-store`.

#### HDR renditions

A request with `hdr=1` in its query and `image/avif` in its `Accept` is answered with an AVIF made of the [master](#the-renditions-of-an-upload) of the image, which keeps the range and the colors of the upload. It is scaled down to `w` and `h` as an SDR rendition is, also where the SDR answer would be the image as it is stored, and an episode page is encrypted in the same way. A client sends the parameter only when its screen shows HDR, as the CSS media feature `(dynamic-range: high)` tells: `Accept` says no more than that it decodes AVIF.

Every other request gets the SDR rendition: one without the parameter or with another value, one for an image without a master, and every request to a server without `PUBLIRA_IMAGE_PROCESSOR_URL`. The preview of a withheld body has no HDR rendition either.

- The parameter is in the URL, so a shared cache that has the whole query in its key keeps the two apart even when it ignores `Vary`, which stays `Accept`.
- The conversion cache keeps the HDR rendition under a key of its own, which has the version of the color policy (`imageprocessor.RenditionPolicyVersion`) in it. The request to the service carries the version too, and a service that follows another one refuses it.
- When the HDR rendition cannot be made, the answer is the SDR one. It has the route's own `Cache-Control` when the service refused the master, and `no-store` after any other failure, since the next request may get the HDR one. The attempt takes at most half of the 30 seconds a request has.

#### Episode pages as puzzles

A tenant decides whether its episode pages are delivered as shuffled tiles, with `UpdateTenantEpisodeImageSettings` of the admin API. It is off until the tenant turns it on. On, every request for a page, `GET /images/episodes/{media_id}`, is answered with an atlas on the storefront, the image host, and the console host alike: the rendition the request would get otherwise, cut into tiles that are shuffled, with `X-Publira-Image-Puzzle` saying how a client composes the page of them. A tenant site encrypts the atlas as it does a page, so undoing the encryption leaves an image that is still shuffled, and [the header](#the-encrypted-layout) under a key of its own. It is for clients that show a page without ever holding it whole, and keeps the page from nobody: whoever may read it is told how to compose it.

The setting alone decides, and nothing in a request does. The URLs of the pages that the public and the admin API hand out have `puzzle=1` in their query while the setting is on, where the value is the version of the layout, and no `puzzle` while it is off. So a copy that a browser or a shared cache kept from before a change is not used after it. A request whose query says otherwise is answered by the setting all the same, with `no-store`, since its URL is the one handed out once the setting changes.

```
X-Publira-Image-Puzzle: v1;w=150;h=97;tile=32;bleed=8;columns=5;slots=4,19,…
```

| Field | Meaning |
| --- | --- |
| `v1` | The version of the layout |
| `w`, `h` | The size of the page in pixels, from 1 to 65535 |
| `tile` | The side of a tile in the page, from 1 to 65535. The last tile of a row and of a column is cut off where the page ends |
| `bleed` | The pixels around each tile in the atlas, from 0 to 65535, which repeat what is next to the tile in the page |
| `columns` | The slots in a row of the atlas, from 1 to the number of tiles |
| `slots` | For each tile, by row from the top left of the page, the slot of the atlas it is in, counted the same way. Each slot is named once |

The fields come in this order, with every number in decimal and without leading zeros. With `side = tile + 2 × bleed`, tile `i` of the `ceil(w / tile)` in a row starts at `(i mod across × tile, floor(i / across) × tile)` in the page, and its pixels at `(slots[i] mod columns × side + bleed, floor(slots[i] / columns) × side + bleed)` in the atlas, which is `columns × side` wide and `ceil(tiles / columns) × side` high. A client draws the tile alone, without its bleed, which is there so that neither the encoder nor a filter that scales the drawing mixes in the pixels of another tile. It refuses a header that breaks any of this, one of more than 64 tiles, and one whose atlas is not of the size of the image it got, rather than draw a page that is wrong.

[`fixtures/puzzle/`](../crates/image-codec/fixtures/puzzle) has headers with where each tile goes, encrypted headers, headers to refuse, and a page with its atlas, which every implementation is tested against.

- **An answer without the header is the page whole.** A client has to be ready for one whatever the URL says: it is what every client gets of a tenant that has the setting off, and of an image that no atlas is made of, which is an animation, one the service cannot read, or one whose colors no rendition holds. A tenant site encrypts it all the same.
- **What a client asks for is no way around the setting.** An atlas has more pixels than its page, and is held to the same limits. Where the service refuses the atlas in the format, the size, or the quality of a request, the request is answered with an atlas in WebP, also when its `Accept` does not name it, and past a limit with one scaled down to 16 million pixels at the default quality. The page is delivered whole only when that is refused too.
- **A failure is an error.** Where the tables above answer a failure of the service with the original, a puzzle is answered `503` with `no-store`. So is one that the service answers with the page whole, as a service of the previous release does.
- An install without `PUBLIRA_IMAGE_PROCESSOR_URL` makes no atlas. The admin API says so in `page_shuffling_available` and refuses to turn the setting on, with `failed_precondition` and the reason `IMAGE_PROCESSOR_NOT_CONFIGURED`. When the variable is taken away from an install, the pages of a tenant that has the setting on are delivered whole, at the URLs without `puzzle`, and the server logs a warning once for each such tenant.
- A page at its own size is made into a puzzle too, and re-encoded for it where it would be delivered as it is stored.
- `w`, `h`, `q`, `hdr`, and `Accept` mean what they do for a page that is whole. The preview of a withheld body and every image but an episode page are delivered whole whatever the setting.
- The conversion cache keeps the header with the atlas as one entry, under a key of its own. The order of the tiles follows from that key and the object key of the image, so every server makes the same atlas of a page. `X-Publira-Image-Key-Id`, which is never that of the page whole, does not tell it, since no response names the object key.

##### The encrypted layout

A response with `X-Publira-Image-Encryption` has the value of `X-Publira-Image-Puzzle` encrypted, and one without it, which every response on a console host is, has the value as it is above. The value is encrypted with the algorithm of the body under a key of its own, as [The encryption of a page](#the-encryption-of-a-page) states.

A client that cannot decrypt the value, or that decrypts it into no layout, refuses the page. Like the encryption of the body, it keeps the layout from nobody who may read the page: the token is theirs.

#### The renditions of an upload

An image is stored in the same sizes and formats whichever process makes them, and the images can differ as [Differences from what an upload is stored as today](../crates/image-processor/README.md#differences-from-what-an-upload-is-stored-as-today) lists. Every upload is stored under object keys of its own, so what is stored or cached of an image made one way is never answered for an image made the other way. `publira server` keeps deciding who may upload, which aspects and sizes are made and what an upload has to measure (`imageproc.Plan`), and stores the renditions.

The service reads HEIC, AVIF, and JPEG XL as well, so an upload may be in one of them where the service is configured, and is refused for its format where it is not. The renditions of an upload in HDR or in a wide gamut are in sRGB, like every other, and an episode page, an eye catch, or a campaign banner is stored once more, as a master that keeps the bit depth, the color space, the transfer function, and the gain map of the upload and none of its metadata:

- The object is a JPEG XL, an AVIF, or a PNG of up to 20 MiB, under the key of the renditions with `image-masters/` in the place of `tenants/` and `master` in the place of their label.
- Every rendition cut from it names it in the `master_*` columns of its row, with the part of the master it shows. A rendition without a master, which is one in sRGB, one of an icon, a logo, a brand mark, or a sign-in image, one `imageproc` made, and one stored by a release that kept none, has `NULL` in them.
- A client that shows HDR is [served from it](#hdr-renditions). The orphan image sweep keeps it for as long as a rendition names it.

What an upload keeps depends on its format, as the table under [HDR](../crates/image-processor/README.md#hdr) lists. An image that is not kept in full takes one of these fallbacks, or is refused:

| Upload | What is stored and delivered |
| --- | --- |
| A JPEG with a gain map that cannot be read, or in Apple's format | The image without the map: in SDR, with a master when its colors are outside sRGB |
| A JPEG or a PNG in a color space the service cannot map, and any WebP | The renditions, made as though it were in sRGB, and no master |
| A HEIC, an AVIF, or a JPEG XL in such a color space, a HEIC or an AVIF with a gain map, and an AVIF with premultiplied transparency | Nothing: the upload is refused |
| An image with more than one frame, in any format and whatever its frames show | Nothing: the upload is refused |
| An image no format holds within 20 MiB with its range and its colors | The renditions, and no master |
| An image of more than 12 bits a channel | The master with all of them, and an HDR rendition with 12 |
| An image of more than 24 million pixels | The master, and an HDR rendition where the request scales it down to within them. At a larger size the answer is the SDR one |
| An image with transparency | The master with it. An episode page has it in SDR as well when the upload is a PNG or a GIF, and is black there when it is not |

An episode page takes one request to the service. Every other image, meaning an eye catch, a campaign banner, an icon, a logo, a brand mark, or a sign-in image, takes two: one that reads its format and size, which `publira server` checks and plans the renditions from, and one that makes them. A request may take 30 seconds. An upload of episode pages sends them one after another, and one process has at most 4 pages with the service at once, whatever number of uploads they are from. The admin API and the public API each have at most 4 requests about other images with it beside those. The others wait.

| Failure | Answer |
| --- | --- |
| The image is malformed, in a format or with a feature the service does not take, or past a limit | `invalid_argument`: on the field of an image that has one, and with the `IMAGE_REFUSED` reason and the name of its file in `filename` for one of the pages of an upload |
| The image has more than one frame | `invalid_argument` with the `IMAGE_ANIMATED` reason: on the field of an image that has one, and with the name of its file in `filename` for one of the pages of an upload. `publira server` finds an animated GIF, PNG, or WebP itself, so it refuses one without the service too, and with a service of the release before, which takes the first image of an animated GIF or PNG |
| The service cannot be reached, is overloaded, or is stopping | The request is sent again, for about 15 seconds for an episode page and about 4 for any other image, and then `internal` |
| The service fails, is too slow, or is lost while it holds the image | `internal` |

The pages an upload stored before the one that failed stay stored. A failure on any other image stores nothing, and the image it was to replace stays. Nothing falls back to `imageproc`.

## Platform Console URL

- `PUBLIRA_PLATFORM_APP_URL`
  - The base URL of the Platform Console. The worker builds the password reset and email change confirmation links from it, and the server binds operators' passkeys to its host
  - Example: `https://platform.example.com`
  - Read once when the process starts: by the worker where the `outbox` queue is hosted, and by the server where the `platform` role is served. A value that is not an absolute `http` or `https` URL stops either at startup
  - When unset, the worker uses `http://platform.localhost:3080`, for local development, and the server keeps operators' passkeys off. Each logs a warning at startup saying so

## Internal URLs for Next.js revalidation

With `PUBLIRA_REVALIDATE_TOKEN` set, a write records the cache tags it leaves stale as a `next_cache_revalidation` outbox event, and the tags are sent to the internal Route Handler `POST /api/v1/revalidate` in each Next.js app — by `publira server` as soon as the write commits, and by `publira worker` for whatever that attempt did not finish. The tags go to every app whose URL is set, and an app without one is not a destination, so a deployment that runs no Platform Console leaves `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` unset. The token has to be at least 32 bytes, as `openssl rand -hex 32` makes it. Both processes log their destinations at startup, and refuse to start when the token is shorter, when it is set with none of the three URLs, or with one that is not an absolute URL.

- `PUBLIRA_WEB_STOREFRONT_INTERNAL_URL` (for example `http://web-storefront:3000`)
- `PUBLIRA_WEB_ADMIN_INTERNAL_URL` (for example `http://web-admin:4000`)
- `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` (for example `http://web-platform:4100`)

These are URLs reachable inside the private network, not the public ones meant for browsers, and each names the app itself: a redirect from one is not followed and counts as a failed delivery. The URL a payment provider returns the browser to is built from the tenant's `domain` on the scheme in `PUBLIRA_TENANT_URL_SCHEME`, not from any of them.

## Console service credentials

Each console has a secret of its own that `publira server` shares with it, sent as `Authorization: Bearer <token>`, so that the console can read data every one of its operators sees alike without an operator's session and cache the answer for all of them: `PUBLIRA_WEB_SERVICE_TOKEN`, the web service credential, is web-admin's and is recognized on the admin API alone, and `PUBLIRA_PLATFORM_SERVICE_TOKEN`, the platform service credential, is web-platform's and is recognized on the platform API alone. They are separate so that the tenant console's credential never reaches the platform API's reads, which span every tenant and carry the operators' and readers' email addresses. Each has to be at least 32 bytes, as `openssl rand -base64 32` makes it, and `publira server` refuses to start on a shorter one, naming the variable. An unset one is not recognized, and its API accepts operator sessions alone. The two set to one value are accepted, so that an install can move them apart a process at a time, and `publira server` logs a warning at startup while they are.

On the admin API the web service credential runs as a service principal of the tenant the request names, with no user and no role. It is admitted only to the reads in `serviceProcedures` in [`api/adminapi/service_principal.go`](api/adminapi/service_principal.go), and any other RPC answers `permission_denied`. Every one of them answers the same to each operator of the tenant: they cover the tenant's catalog, unpublished series and episodes and the reviews of an episode included, its dashboard, pages, announcements, campaign banners, coin packs, theme, and brand marks, and settings every member of staff may see, and none of them writes, depends on the caller's role, or answers a credential that belongs to one user. The credential is not bound to a tenant, so whoever holds it can make these reads on any of them.

On the platform API the platform service credential runs as a service principal with no operator and no platform role. It is admitted only to the reads in `serviceProcedures` in [`api/platformapi/service_principal.go`](api/platformapi/service_principal.go), and any other RPC behind the platform session answers `permission_denied`. Every one of them answers the same to each operator: they cover the tenants with their members and invitations, the platform's settings and policies, the dashboard, the operators, and the end users, and none of them writes, answers what belongs to one operator, or carries a stored secret. The email, storage, and search settings answer only whether their secret is set.

`PlatformSetupService/CreateInitialUser`, which creates the first operator with the `platform_super_admin` role while the platform has none, takes the platform service credential as well, and is refused with `unauthenticated` to any caller without it. An install whose first operator has not been created yet, or that runs no Platform Console at all, would otherwise hand the platform to whoever reaches `publira server` first: the edge answers the Platform Console's API itself, but a caller on the private network, or an edge that forwards that API after all, reaches it. The Platform Console's setup screen sends it from its server. `CheckSetupStatus` stays open, since the setup screen asks it before anyone has signed in, and the screens a visitor reaches without signing in read the saved display language, Help link policy, and Platform Console name from it.

## Tenant API keys

A tenant admin creates API keys for the tenant's own systems through `AdminApiKeyService`. A key is sent as `Authorization: Bearer pbk_<prefix>_<secret>` on the admin API with the tenant in the request's `TenantContext`, as an operator's session is, and the call runs as that key: no user and no role, and only on the procedures its scopes admit; any other answers `permission_denied`. Only the key's SHA-256 is stored, and a revoked key, or one of another tenant, answers `unauthenticated`.

- `catalog:read`: `AdminSeriesService/ListSeries`, `GetSeries`, `ListEpisodes`, `ListEpisodesByPublicationDate`, `GetEpisode`, `ListEpisodeCredits`, `ListEpisodeFreeWindows`, `ListEpisodeCampaignPrices`, `GetSeriesWaitFreeSettings`, `GetSeriesFreeAfterSettings`, `ListVolumes`; `AdminLabelService/ListLabels`, `GetLabel`; `AdminGenreService/ListGenres`; `AdminCreatorService/ListCreators`, `GetCreator`; `AdminCreatorRoleService/ListCreatorRoles`
- `purchases:read`: `AdminPurchaseService/ListPurchases`, `GetPurchase`, `ListReaderPurchases`
- `catalog:write`: `AdminSeriesService/CreateSeries`, `UpdateSeries`, `CreateEpisode`, `UpdateEpisodeTitle`, `UpdateEpisodePricing`, `UpdateEpisodeLayout`, `UpdateEpisodePublishSchedule`, `UploadEpisodeImages`, `ReplaceEpisodeImage`, `ReorderEpisodeImages`, `DeleteEpisodeImage`, `ReplaceEpisodeCredits`, `UploadSeriesEyeCatchImage`, `UploadSeriesEyeCatchAspectImage`, `DeleteSeriesEyeCatchImage`, `UploadEpisodeEyeCatchImage`, `UploadEpisodeEyeCatchAspectImage`

A write made with a key is recorded in the audit log under the key, with the role `api_key` and `audit_logs.actor_api_key_id`, and `ListAuditLogs` answers the key's name, id, and prefix. A schedule a key sets while the tenant requires review submits the episode for review in nobody's name, and a Tenant admin's approval publishes it, as for a member. The pages a key's writes answer carry no media token, since a token names the operator it is issued to.

Each request a key makes, a write included, is charged to it against the platform policy's `api_key_request` limit, on the same counters as the reader limits, and one past it answers `resource_exhausted` with `Retry-After`.

The edge does not forward the admin API, so a key reaches `publira server` only over the network the web apps call it on.

## Tenant webhooks

A tenant admin saves up to five HTTPS endpoints through `AdminWebhookService`, each subscribed to some of `purchase.completed`, `purchase.refunded`, `reader.signed_up`, `subscription.started`, `subscription.ended`, `episode.published`, `episode.unpublished`, `comment.posted`, `contact_message.received`, `coin_pack.purchased`, and `tip.received`. The writer of each change calls `internal/tenantwebhooks` in its own transaction, which writes a `webhook_deliveries` row per subscribed endpoint and a `webhook_delivery` outbox event that sends it, so a change and the events it owes commit together. The body, the signature header, and the retry rule are stated on `WebhookEventType` in `proto/publira/admin/v1/webhook.proto`; the worker's side is the `webhook_delivery` row in the [worker's event table](cmd/publira/README.md). An endpoint's signing secret is sealed under `PUBLIRA_SECRET_ENCRYPTION_KEYS` in `tenant_webhook_endpoints.secret_encrypted`, which `publiractl db reseal` moves with every other sealed value.

The worker sends a delivery from the network it runs in to a URL the tenant chose, so it dials a public address only, checked after the name resolves, and follows no redirect.

A delivery keeps its body only while it may still be sent: the body of a delivered one is emptied, a dead one keeps it for a resend, and [`maintenance.purge_webhook_deliveries`](cmd/publira/README.md) deletes each delivery 30 days after it was delivered or given up. A delivery whose event names a reader records the account in `webhook_deliveries.reader_id`, whose foreign key deletes the delivery with the account.

## Email renderer

- `PUBLIRA_EMAIL_RENDERER_URL`
  - The URL of the ConnectRPC service that the worker uses to render the HTML part of its emails
  - Example: `http://email-renderer:8080` (container-to-container)
  - When unset, the worker delivers text-only mail. There is no default URL

## Catalog search

The public catalog searches (`SearchPublishedSeries`, `SearchPublishedCreators`, `SearchPublishedLabels`) find their hits through the engine the platform's search settings name, and read what they show from the database either way. No environment variable configures it: the engine is a singleton row, `platform_search_config`, saved through the Platform API's `PlatformSearchSettingsService` or `publiractl search set`, and a platform that has saved none searches on `sql`.

| Engine | What it is |
| --- | --- |
| `sql` | A substring match in PostgreSQL, ordered by title or name. A series search can be narrowed and sorted by every filter and order `ListPublishedSeries` takes. It needs nothing else |
| `opensearch` | OpenSearch, ranked by relevance, matching a Latin word with one wrong character and a title written in Han, kana, or Hangul by a part of it, and whatever more a locale's own analysis built on its plugin matches, such as a title written in kanji from a query typed in kana. A series search can be narrowed and sorted by every filter and order `ListPublishedSeries` takes, and is ranked by relevance when it names no order |
| `elasticsearch` | Elasticsearch, searched and written exactly as `opensearch` is: the index definition, the queries, the bulk writes, and the alias swaps are common to both, and the backend's integration tests run against an Elasticsearch 9 node as well as an OpenSearch one. The engine is reached with HTTP basic auth or none, so an API key and a private CA are not supported: a node with security on needs a certificate the server already trusts |

An engine other than `sql` is saved with its `http://` or `https://` URL, the alias the catalog indices are named after (`publira-catalog` unless given; give each environment sharing a cluster an alias of its own), and optionally an HTTP basic auth username and password, which need an `https://` URL. The password is sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS` and never returned. The default analysis needs no plugin, so the `opensearchproject/opensearch` and `elasticsearch` images run it as they ship; a definition built on a language's plugin needs that plugin on every node (see [Text analysis](#text-analysis)). [`infra/docker/opensearch`](../infra/docker/opensearch/Dockerfile) builds an OpenSearch image with `analysis-kuromoji`, `analysis-icu`, `analysis-nori`, and `analysis-smartcn`, and the root `compose.yaml` runs it in its `search` profile. `TestPlatformSearchConnection` and `publiractl search test` report the product and version the engine answers with and the plugins every node has installed, which an engine lists only to a user with the cluster privilege to ask; no plugin, and no refusal to list them, decides the test.

The engine keeps one catalog index for each locale a reader can search in (`locale.Supported`), behind the saved alias with the locale appended in lowercase — `publira-catalog-ja`, `publira-catalog-zh-hans` — and each holds every tenant's series, creators, and labels. A series document in a locale's index carries the title and the synopsis `series_translation_for` picks for that locale, so a series with no translation in it is found by the one shown in its place, and a title order sorts by that title, and it carries the names of the creators the series credits, which a series search matches as well; a creator's or a label's document is the same in every index. `SearchPublishedSeries` searches the index of the request's `locale`, and `SearchPublishedCreators` and `SearchPublishedLabels`, which take none, the index of the tenant's default locale. On `sql` the scans match the same translation and the same names. Every index is built from the saved analysis, or from its locale's own (see [Text analysis](#text-analysis)).

A save does not move the search onto an index nobody has built. The row keeps the saved configuration and the one the search answers from side by side:

- `sql`, or the engine, URL, alias, and analysis of every locale the search already answers from with other credentials, is answered from at once.
- Any other target, or another analysis on the same one, is built by the worker's `maintenance.build_search_index` job, and so is the target the search answers from when its indices were built for other locales than the server searches in, which the row records as `serving_locales`, or, for a locale built from the default analysis, from another default than the server ships, whose version the row records as `serving_default_analysis_version` (`opensearchbackend.DefaultAnalysisVersion`): a release that adds a locale or changes the default, and an install still on the single index from before the catalog was indexed per locale, get their indices this way with nothing saved. The job looks for a build every 30 seconds and fills the indices from the database, and the search moves onto them once they hold the catalog. Until then `publira server` keeps answering from the previous indices, and the worker writes every `catalog_index_sync` event into both targets, or into the serving aliases alone when the build fills new indices behind the same aliases and writes every tenant again once they have moved. A build for other locales counts as a target of its own here, since it fills indices behind aliases the search does not read yet. The single index of an install that predates per-locale indices is left behind the saved alias itself once the search has moved off it, and nothing reads or writes it after that.
- A build that fails is recorded on the row and reported by `GetPlatformSearchSettings` and `publiractl search show`; the search stays where it was, and the job tries again on its next pass.

`publira server` and `publira worker` reread the row within 30 seconds, so a save reaches them without a restart. Every write to a series, a creator, or a label, and every write to an episode or a free window that changes what its series is narrowed or sorted by, queues a `catalog_index_sync` outbox event in its own transaction; so do the ticker jobs when a free window opens or closes and when a scheduled episode is published. A save that changes a tenant's locales queues one naming the whole tenant, since the translation a series falls back to in a locale it has none in moves with the default locale and with the locales the tenant offers. The worker rewrites the named row's document from the database, and for a creator the documents of the series that credit it, which carry its name, or replaces a document with a tombstone no search finds when its row is published nowhere, and once a search can find that write it records a `next_cache_revalidation` for the cache tag web-storefront holds the searches of that kind under; on `sql` with no build due it marks those events done as it claims them. A field a release adds to the mapping is added to an index that lacks it by the first write that carries the field, so the worker keeps an index built by an earlier release up to date, and the documents already in it lack the field until they are written again. `publiractl search reindex` rebuilds the index on the saved engine, for a mapping a release changed or an index that was lost; see [publiractl](cmd/publiractl/README.md#search).

### OpenSearch on a development machine

Ordinary development needs no engine: the search stays on `sql` until another is saved. To work on the OpenSearch backend, start the one the root `compose.yaml` keeps in its `search` profile:

```bash
docker compose --profile search up -d
```

It is a single node built from [`infra/docker/opensearch`](../infra/docker/opensearch/Dockerfile), with the security plugin off, so it answers plain HTTP without credentials on `http://127.0.0.1:9200`, and it keeps its index in the `opensearch-data` volume. Inside the Dev Container, `docker compose --profile search up -d opensearch` starts it on the container's own Docker daemon, which publishes it on the same loopback address. Then save it as the platform's engine:

```bash
go -C server run ./cmd/publiractl search set --engine opensearch --url http://127.0.0.1:9200
```

A running worker builds the index from the seeded database within 30 seconds, and `go -C server run ./cmd/publiractl search reindex` builds it at once instead. `publiractl search set --engine sql` moves the search back to PostgreSQL.

### Text analysis

The mapping of the catalog index is the server's: the searches name its fields, and the documents are written to it. Its `settings.analysis` is the platform's, one definition for every tenant, since they share the indices, and for the index of every locale that has none of its own. It is saved as a JSON object through `UpdatePlatformSearchSettings` (`analysis_update_mode` and `analysis`) or `publiractl search set --analysis-file`, and put back to the default with `--default-analysis`. `GetPlatformSearchSettings` answers the definition in use, the default included. The default, [`analysis.json`](internal/catalogsearch/opensearchbackend/analysis.json), is built only on what OpenSearch and Elasticsearch include without a plugin: the `standard` tokenizer with `cjk_width`, `lowercase`, and `cjk_bigram`, which matches Latin text by its words and Han, kana, and Hangul by overlapping pairs of characters, with no alternate form. A platform that wants more of a language, such as a title written in kanji found from its reading typed in kana, gives that locale a definition of its own built on the language's plugin: `analysis-kuromoji` and `analysis-icu` for Japanese, `analysis-nori` for Korean, or `analysis-smartcn` for Chinese, all published for both engines.

A locale's own definition replaces the shared one for that locale's index alone, so a platform can build `publira-catalog-ja` from a definition on `analysis-kuromoji` and every other locale's index from the default. `UpdatePlatformSearchSettings` takes them in `locale_analyses`, one change per locale — `REPLACE` with a definition, `SHARED` to build the locale from the shared one again — and keeps every locale the request does not name, so a client that knows only the shared definition keeps them all. `publiractl search set` takes them as `--locale-analysis-file <locale>=<file>` and `--shared-analysis-for <locale>`. `GetPlatformSearchSettings` answers them in `locale_analyses`, and `publiractl search show` names the locales that have one. The row keeps them in `locale_analyses` as one JSON object from a locale to its definition, beside `analysis`, and the serving configuration the ones its indices were built with in `serving_locale_analyses`.

Every definition, shared or a locale's own, has to define the three names the mapping refers to, one per role:

| Name | Kind | Role |
| --- | --- | --- |
| `written_form` | analyzer | The title, the name, and the synopsis as they are written |
| `alternate_form` | analyzer | The alternate form a query may be typed in, which a title or a name is also indexed in, such as the kana reading of a Japanese title. A language with no alternate form, and the default, make it the written form again |
| `exact_match` | normalizer | The exact match of a title or a name, which ranks above any partial match, and the order of the hits of one score |

A save refuses a definition over 64 KiB, one that is not a JSON object, one missing a role, and one the engine will not create an index from: whenever a save changes a definition, or takes a saved one to another target, the server creates an empty index beside the alias with it and drops it again, and the engine's reason is the refusal. A locale's own definition is refused on `locale_analyses[i].analysis`, the change that gave it, with a message naming the locale. An engine that cannot be asked refuses the save as `unavailable`. Nothing is written either way.

A saved definition is built like a new target, for the locales whose analysis it changes: the worker fills a new index behind each of their aliases from the database and moves those aliases onto them, leaves the indices of the other locales as they are, and the storefront answers from the indices it has until then. Whatever the definition, a query with a Han, Hiragana, Katakana, or Hangul character in it is never matched fuzzily, since one edit there makes another word rather than a typo, and is matched in the alternate form as well.

## Disposable email domains

`internal/disposabledomains` answers whether an email domain, or a domain it is a subdomain of, belongs to a service made for throwaway addresses. No list ships with the server: it is read from the URL in the platform policy's `disposable_email_domains_url`, saved through `PlatformPolicyService` or `publiractl policy set --disposable-email-domains-url`, and a platform that names none has no domain disposable.

The list has one domain per line, with blank lines and lines starting with `#` ignored — the format of the [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains) blocklist, whose `disposable_email_blocklist.conf` can be named directly.

The list is read only from a host that resolves to a public address or to one in `PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES`, through `publicaddr.Dial`, and a redirect is not followed: the URL is saved by a platform operator, and the server reads it from inside the operator's network.

A tenant applies the list to reader sign-up (`CreateUser`), to a reader's email change (`RequestEmailChange`), and to a member of staff's email change in the tenant console (`AdminAuthService.RequestEmailChange`) by switching it on through the Admin API's `TenantSettingsService.UpdateTenantEmailRejectionSettings`, which also stores the addresses and domains the tenant refuses itself; `internal/emailrejection` holds the matching rules. The switch is off until the tenant turns it on, and `GetTenantEmailRejectionSettings` answers whether the platform names a list, since a switch with no list behind it refuses nothing. A refused address is `invalid_argument` on the address field, with the field violation's reason `EMAIL_DISPOSABLE_DOMAIN` or `EMAIL_REFUSED`.

## Mobile push (Firebase Cloud Messaging)

The worker mirrors member notifications onto the devices the mobile app registered, over FCM HTTP v1. Firebase relays to APNs for iOS once the APNs auth key is uploaded to the project, so one integration covers both platforms.

No environment variable configures it. Each tenant ships its own build of the app with its own Firebase project, so the credentials are a tenant setting: a tenant administrator saves the project id and a service account key through the Admin API's `AdminFcmSettingsService`, and the key is sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS` before it is stored. The key is refused unless it is a `service_account` credential for that same project, since FCM HTTP v1 accepts no other kind. No RPC returns it: a read answers whether credentials are stored and which project and service account they name.

The worker reads the tenant's credentials for each delivery and rereads them at most every ten seconds, so a replacement or a removal reaches it without a restart. A tenant with no credentials has mobile push off: its devices are skipped and kept, and its Web Push and bell notifications are delivered as usual.

A send reaches the devices it can. A run that reached none of them is retried as an outage; one that reached some completes, because a retry re-runs the whole send and FCM keeps no delivery record, so the devices that already took the message would take it again once per remaining attempt. The devices a partial run could not reach lose that alert and keep the `notifications` row behind it.

## Web Push

The public site registers browser subscriptions and the worker delivers them with VAPID. No environment variable configures it: the key pair is a platform setting generated by the first subject saved, through the Platform API's `UpdatePlatformWebPushSubject` or `publiractl webpush init`, with the private key sealed by `PUBLIRA_SECRET_ENCRYPTION_KEYS` and a `platform_webpush_key_pair_generated` audit entry. `GetPlatformWebPushSettings` writes nothing, and answers no public key until then. A process started without those keys cannot generate one: while no pair is stored, the read and the save answer `failed_precondition`, and `publiractl webpush init` exits non-zero.

Web Push is off until an operator saves a subject — the `mailto:` or `https:` contact a push service may reach the sender at — through `UpdatePlatformWebPushSubject` or `publiractl webpush init`. Until then web registrations are refused, the tenant response carries no public VAPID key, and the worker sends nothing to a browser. Each process rereads the setting every ten seconds, so a saved subject reaches every instance without a restart. A push service response of `410 Gone` removes the expired subscription.

A subscription's endpoint is a URL the reader's browser chose, so the worker dials it as it dials a webhook delivery, through `internal/publicaddr`, at a public address only and with no address allowed, and follows no redirect.

## Distributed tracing (OpenTelemetry)

Every process under `cmd/*` emits OpenTelemetry traces. **It is disabled by default**: unless `PUBLIRA_TRACING_ENABLED` is set, neither the TracerProvider nor the propagator is replaced, and the behavior is exactly what it was before the instrumentation was introduced (the processes start without any collection backend).

### What gets a span

| Layer | Instrumentation | Span |
| --- | --- | --- |
| Inbound Connect / gRPC | `connectrpc.com/otelconnect` | One per RPC, named `AdminSeriesService/ListSeries` (the proto package is dropped from the name because the `rpc.service` attribute carries it) |
| Inbound plain HTTP (the image routes) | `otelhttp` | One per route pattern (`GET /images/creators/{media_id}`). `/livez` and `/readyz` are excluded |
| DB queries | `XSAM/otelsql` (wrapping the pgx driver in `internal/sqldb`) | One `db.query` per statement |
| The scheduled publication batch | `internal/publishepisodes` | One parent span per `RunOnce` cycle |
| A maintenance job's run on the worker | `internal/maintenancejobs` | One parent span per pass, named by its River kind (`maintenance.aggregate_content_stats`) and carrying `river.job.id` and `river.job.attempt`. A failed pass sets the span's status to error |
| The Outbox worker | `internal/outbox` | One per drain and one per processed event (`outbox.drain` / `outbox.process`) |
| Outbound HTTP (Next.js revalidation / email-renderer / the image processing service) | The `otelhttp` Transport | A client span and `traceparent` propagation |

Propagation uses W3C Trace Context (`traceparent`) and Baggage. An inbound `traceparent` is **trusted as the parent**, which is what connects the web app, the API, and the DB queries beyond it into a single trace. It can be trusted because the gateway strips inbound headers; the next section describes that boundary.

### Trace context arriving from outside

**The trust boundary lives at the gateway**: `traceparent` / `tracestate` / `baggage` are removed from every request that came through a public entrypoint, as default middleware on that entrypoint.

| Environment | Where it is stripped |
| --- | --- |
| Development | Traefik in `.devcontainer/compose.yaml`. The `web` entrypoint gets the `strip-trace-context` middleware (empty values in `headers.customRequestHeaders`) by default |
| Production | The gateway's external entrypoint removes the same three headers before passing the request to the backend |

Because the headers are gone, the RPC becomes a **new root span** on the API side. The caller's trace ID is not adopted, and setting `sampled=01` does not override the 10% sampling in production. A trace is joined up only inside the gateway.

First-party server-to-server traffic does not pass through the gateway, so this removal does not apply to it. SSR (web-storefront / web-admin / web-platform) connects directly to the API's gRPC port, and publira server and worker call the Next.js revalidation endpoints directly through `PUBLIRA_WEB_*_INTERNAL_URL`. `traceparent` passes through in both cases, so "web app → API → DB query" remains a single trace.

The mobile app and the browser run on the user's device, so they are not first-party and their trace context is stripped at the gateway.

The stripping by Traefik in the development environment is verified by the connectivity checks in [`../e2e/routing/README.md`](../e2e/routing/README.md), which send requests that actually carry those headers.

### Operational monitoring for the asynchronous audit log

The asynchronous audit logs of the tenant and the platform console namespaces record the following low-cardinality OpenTelemetry metrics. `auditlog.entry_type` is `platform` or `tenant`, and `auditlog.drop_reason` is one of `queue_full`, `retry_exhausted`, and `shutdown`. Neither `action` nor the tenant ID is included as a metric attribute.

| Metric | Kind | Meaning |
| --- | --- | --- |
| `publira.auditlog.queue.depth` | gauge | Events queued and waiting to be persisted |
| `publira.auditlog.entries.enqueued` | counter | Events accepted into the queue |
| `publira.auditlog.entries.persisted` | counter | Events persisted asynchronously |
| `publira.auditlog.persist.failures` | counter | Failed persistence attempts (retries included) |
| `publira.auditlog.entries.dropped` | counter | Events dropped before being persisted |

Persistence retries, final drops, queue overflows, and shutdown drain deadlines are written to the structured log too. A continuously growing `queue.depth`, `persist.failures`, and `entries.dropped` are candidates for alerting. The meters are exported once metrics are turned on; see [Metrics (OpenTelemetry)](#metrics-opentelemetry).

### Resource attributes

| Key | Value |
| --- | --- |
| `service.name` | `publira server` resolves it per Connect namespace, because it serves all three from one process: `publira-api-server` for `publira.v1`, `publira-admin-api-server` for `publira.admin.v1`, and `publira-platform-api-server` for `publira.platform.v1`, with the first of them also carrying what is not an RPC — the database spans and the outbound calls — and `publira-image-server` for the image routes. `publira worker` defaults to `publira-worker` and adds one per periodic job on top — `publira-publish-episodes` / `publira-apply-free-windows` / `publira-roll-tenant-day` / `publira-expire-pinned-announcements` / `publira-apply-series-publications` / `publira-apply-campaign-banners` / `publira-apply-campaign-prices` / `publira-expire-coin-grants` / `publira-apply-free-after-rules` / `publira-deliver-announcements` — and one per maintenance job, the same name `publiractl job` reports for that job, carried by the span each run hangs off, so they stay apart in a trace UI now that they share a process. `publira server --with-worker` resolves the union of both, with `publira-api-server` as the default and the Outbox drain's spans still under `publira-worker`. `publiractl job` resolves it per job, as `publira-<kind>` where `<kind>` is the subcommand it runs, such as `publira-aggregate-content-stats` for `publiractl job aggregate-content-stats`; every `publiractl job` subcommand is listed under [Database users](#database-users). Overridable with `OTEL_SERVICE_NAME` |
| `service.version` | The version embedded at build time; otherwise the VCS revision of the checkout, and otherwise `dev` (`internal/buildinfo`) |
| `deployment.environment.name` | `PUBLIRA_DEPLOYMENT_ENVIRONMENT`, or `development` when unset |

A container build carries no `.git`, so set `PUBLIRA_DOCKER_VERSION` (`PUBLIRA_DOCKER_VERSION=v1.2.3 pnpm build:docker:server`) to stamp the version into the binary. Without it the value is `dev`.

### Span attributes

On top of the standard attributes that `otelconnect` / `otelhttp` / `otelsql` add (`rpc.system` / `rpc.service` / `rpc.method`, `http.request.method` / `http.route`, `db.system.name`), the following are set.

| Key | When |
| --- | --- |
| `tenant.public_id` | After the tenant is resolved (the tenant-scope interceptor in Connect, and host resolution on the image routes) |
| `enduser.id` | After authentication succeeds. The value is the public ID |
| `db.operation.name` | The SQL keyword (`SELECT` / `INSERT` / …) |
| `db.query.summary` | The query name taken from sqlc's `-- name: GetTenantByID :one` |
| `db.query.text` | The generated SQL statement. sqlc emits it with placeholders (`$1`) intact, and argument values are never recorded |
| `server.address` / `server.port` | Every database span and query metric: the host and port of the server the pool connects to, so a query a read replica answered is told from one the primary did |

Email addresses, raw tokens, passwords, request bodies, and the `Authorization` header are never put on a span. Using public IDs instead of internal UUIDs is part of the same policy.

### Sampling

Sampling is parent-based, and only the handling of root spans changes with the deployment environment.

| `PUBLIRA_DEPLOYMENT_ENVIRONMENT`            | Root span |
| ------------------------------------------- | --------- |
| `development` (default)                     | All       |
| Anything else (`staging` / `production`, …) | 10%       |

Setting `OTEL_TRACES_SAMPLER` bypasses these defaults and lets the SDK interpret the value. Heavy attributes such as `db.query.text` are only attached to sampled spans, so in production the full SQL text is only present on the sampled 10%.

### Correlation with logs

The slog handler in `internal/logging` adds `trace_id` / `span_id` to logs recorded with a `context.Context` that carries a span (the `*Context` methods such as `ErrorContext`). Each API's `internalDBError`, the shared path for DB errors, goes through it, so a `trace_id` from the logs can be searched directly in Jaeger or a similar tool.

### Environment variables

Only two variables are our own — the enable flag and the deployment environment. The rest are read by the OpenTelemetry SDK itself, so their names are unchanged.

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_TRACING_ENABLED` | Enables tracing (`true` / `1`, and so on). Unset or uninterpretable values mean disabled |
| `PUBLIRA_DEPLOYMENT_ENVIRONMENT` | `development` (default) / `staging` / `production`. Determines `deployment.environment.name` and the default sampling rate |
| `OTEL_TRACES_EXPORTER` | `otlp` (default) / `console` / `none` |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` / `grpc` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | The destination (for example `http://jaeger:4318`) |
| `OTEL_SERVICE_NAME` | Overrides `service.name` |
| `OTEL_RESOURCE_ATTRIBUTES` | Additional resource attributes |
| `OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG` | The sampler. Setting it bypasses the defaults above |

To watch the behavior without a collection backend, `OTEL_TRACES_EXPORTER=console` prints spans to standard output.

```bash
PUBLIRA_TRACING_ENABLED=true OTEL_TRACES_EXPORTER=console pnpm dev:api
```

The Dev Container bundles Jaeger, with its UI at `http://localhost:16686`, and passes the processes `PUBLIRA_TRACING_ENABLED=true` and its OTLP endpoint; [Dependency services](../CONTRIBUTING.md#dependency-services) in `CONTRIBUTING.md` lists its ports. Leaving `PUBLIRA_DEPLOYMENT_ENVIRONMENT` unset there samples every root span.

## Metrics (OpenTelemetry)

`publira server` and `publira worker` export OpenTelemetry metrics. **They are disabled by default**: unless `PUBLIRA_METRICS_ENABLED` is set, no MeterProvider is installed, every instrument records into OpenTelemetry's no-op one, and nothing is exported. The flag is separate from `PUBLIRA_TRACING_ENABLED` because a backend that accepts traces does not necessarily accept metrics — the Dev Container's Jaeger does not.

Each process reports under one `service.name`, its default: `publira-api-server` for `publira server` and `publira-worker` for `publira worker`. `publira server --with-worker` reports under `publira-api-server`, the Outbox instruments included. The other resource attributes are those of its traces ([Resource attributes](#resource-attributes)). `publiractl job` exports none: it exits after one pass.

What is recorded:

| Instruments | Process | Where they are described |
| --- | --- | --- |
| `publira.outbox.*` | `publira worker` | [`cmd/publira/README.md`](cmd/publira/README.md#logs-and-metrics) |
| `publira.auditlog.*` | `publira server` | [Operational monitoring for the asynchronous audit log](#operational-monitoring-for-the-asynchronous-audit-log) |
| `http.server.*` (the image routes) and `http.client.*` (revalidation, email-renderer, the image processing service) | both | `otelhttp`'s semantic conventions |
| `db.client.operation.duration` (every database call, by `database/sql` method) | both | `XSAM/otelsql` |

Connect RPCs record no metrics (`otelconnect.WithoutMetrics`); their latency is on their spans.

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_METRICS_ENABLED` | Enables metrics (`true` / `1`, and so on). Unset or uninterpretable values mean disabled |
| `OTEL_METRICS_EXPORTER` | `otlp` (default) / `prometheus` / `console` / `none` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | Where `otlp` pushes to. `OTEL_EXPORTER_OTLP_PROTOCOL` / `OTEL_EXPORTER_OTLP_METRICS_PROTOCOL` pick `http/protobuf` or `grpc` |
| `OTEL_METRIC_EXPORT_INTERVAL` | Milliseconds between pushes. Default `60000` |
| `OTEL_EXPORTER_PROMETHEUS_HOST` / `OTEL_EXPORTER_PROMETHEUS_PORT` | Where `prometheus` serves `/metrics`. Default `localhost:9464`, which nothing outside the container can reach: set the host to `0.0.0.0` to scrape it. Two processes sharing one network namespace — a Kubernetes pod, or host networking — need a port each, or the second cannot listen and exports nothing |

Every variable but the first is read by the OpenTelemetry SDK itself. With `otlp`, a process that shuts down pushes what it recorded since the last push before it exits; with `prometheus` nothing is pushed, so what happened after the last scrape leaves with the process.

```bash
PUBLIRA_METRICS_ENABLED=true OTEL_METRICS_EXPORTER=console pnpm dev:worker
```

## Secret encryption configuration (AES-GCM)

Every credential the install stores is sealed at rest with AES-GCM under these keys: the payment, mail, object store, search engine, push, and sign-in credentials the platform and the tenants configure, the multi-factor authentication secrets, the signing secret of every webhook endpoint, and the rest that [Rotating the secret encryption keys](../docs/en/3-operations/12-security/1-rotating-secrets.md#3-seal-the-stored-values-again) lists. A process given no keys still starts, but it can neither seal such a value nor open one already stored, so saving a credential from either console fails and every feature that uses a stored one stops. Set both of the following on `publira server`, `publira worker`, and `publiractl`:

- `PUBLIRA_SECRET_ENCRYPTION_KEYS`
  - Format: `key-id-1:base64key,key-id-2:base64key`
  - `base64key` is a 16/24/32-byte AES key encoded in Base64, standard or URL-safe, with or without padding
  - Each key-id appears once; a process refuses to start on a key-id given twice
  - An error about a malformed entry names it by its position in the list and quotes no key
- `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`
  - Names a key-id contained in `PUBLIRA_SECRET_ENCRYPTION_KEYS`
  - New encryptions use this key-id

A sealed value names its envelope's version and the key that sealed it (`enc:<version>:<key-id>:…`), so any key in the set opens it. A `v2` envelope is also bound to what it is stored for, the tenant it belongs to and the column it was sealed for (`secretcrypto.Binding`), and opens for nothing else; a `v1` envelope is bound to nothing. Every value is opened for its binding and sealed as `v2`; a `v1` envelope is what releases before `v0.9.1` stored, and only `publiractl db reseal` opens one, to seal it again for the row it finds it in. Everything else refuses it with `secretcrypto.ErrUnboundRefused`. A value in no envelope is refused the same way, with `secretcrypto.ErrPlaintextRefused`. A value saved again with the same plaintext is sealed again under the primary key when it is in a `v1` envelope or names another key (`secretupdate.KeepIfSame`). `publiractl db reseal` seals every such stored value again, and any value stored in no envelope, without anyone saving it, which is what lets a rotation remove the old key and what binds the values stored before. Rotating a key is an operator procedure: [Rotating the secret encryption keys](../docs/en/3-operations/12-security/1-rotating-secrets.md#rotating-the-secret-encryption-keys).

Notes:

- Never log a key or a plaintext
- On an encryption or decryption failure, do not continue — treat it as a failure

## Authentication (JWT access tokens)

The API issues **HS256 JWT access tokens** from an email address and a password (`Login` / `Logout`), from an Apple, Google, or Microsoft ID token (`LoginWithIdToken`), or from a passkey alone (`BeginPasskeyLogin` / `FinishPasskeyLogin`).  
Browser cookies are managed on the Next.js side as JWE with `jose`, and only `Authorization: Bearer <token>` is sent to the API.

| Item | Value |
| --- | --- |
| Environment variable | `PUBLIRA_AUTH_JWT_SECRET` (**required** for `publira server` and for `publira worker` when it hosts the `outbox` queue. If the key is unset or shorter than 32 bytes, the process fails to start. The worker uses the server's key to sign notification mail unsubscribe URLs. Whoever holds it can sign a token with any `sub` and audience and call every API and the image routes, so issue one per environment, for example with `openssl rand -base64 32`) |
| TTL | 24h |
| Audience | `public` / `admin` / `platform` / `media` / `admin-media` / `public-mfa-verify` / `admin-mfa-verify` / `admin-mfa-enroll` / `platform-mfa-verify` / `platform-mfa-enroll` / `admin-step-up` / `platform-step-up` (each console's `Reauthenticate`, sent as `Publira-Step-Up` beside the session it was issued on and living 15 minutes) / `email-unsubscribe` (the token of a notification mail's one-click unsubscribe URL, which `NotificationService.UnsubscribeNotificationEmail` takes without a session and which lives a year) / `series-preview` (the preview grant `AdminSeriesService.IssueSeriesPreviewGrant` issues for one series, sent as `preview_grant` in the catalog reads that answer to it and living 2 hours) |
| Revocation | `users.credentials_version` / `platform_users.credentials_version` (incremented on a password change and the like) ends every session of an account; `Logout` ends the one session it is called with, recording the token's `jti` in `user_signed_out_sessions` / `platform_user_signed_out_sessions` until the token expires |
| Next cookie | `PUBLIRA_AUTH_SECRET` (**required**, at least 32 bytes. It is for JWE and is separate from the API's JWT secret. There is no fallback: if it is unset or too short, an exception is raised) / cookie names such as `__Host-publira_web_storefront_auth` |

### Sign in with Apple, Google, and Microsoft

Each tenant enables the providers its readers may sign in with through the Admin API's `TenantSettingsService.UpdateTenantSignInSettings`: for Google, the OAuth client IDs of its web application and its iOS app; for Apple, the Services ID the storefront signs in with, and the team, key ID, and `.p8` key of a Sign in with Apple key; for Microsoft, the application (client) ID of an app registration, which the site and the app share, and optionally its client secret, which verifying an ID token does not take. The iOS app signs in with the bundle identifier of the tenant's iOS app association. The key and the client secret are sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS` before they are stored, and no RPC returns either. `TenantService.GetTenant` answers the providers that are ready and their public client IDs.

`AuthService.LoginWithIdToken` verifies the token against the provider's published keys (`https://appleid.apple.com/auth/keys`, `https://www.googleapis.com/oauth2/v3/certs`, `https://login.microsoftonline.com/common/discovery/v2.0/keys`), refuses a nonce it has accepted before, whether sent as it is or as its SHA-256, and finds the reader by the linked provider account, by the address the provider vouches for, or creates one. While the tenant has closed sign-up through `TenantSettingsService.UpdateTenantSignUpSettings`, a sign-in that would create an account is refused, as `CreateUser` is, with `failed_precondition` and the reason `SIGN_UP_CLOSED`; a sign-in to an account that exists, whether through its link or its address, still succeeds. `LinkIdentity` links a provider account to the signed-in reader from a fresh ID token checked the same way, whatever address it carries, so a reader whose provider hides or differs from the account's address can still sign in to that account with it. `ListMyIdentities` and `UnlinkIdentity` manage the links; an account without a password or a passkey keeps its last one, and an account without a password confirms `DeleteMe` and `RequestEmailChange` with a fresh ID token or a passkey assertion instead.

A Microsoft token may come from a work or school account of any directory or from a personal account. Its issuer has to be the directory its `tid` names, and the key that signed it has to be published for that issuer. The account is stored as `tid:oid`, since the token's `sub` is another one for each app registration. An administrator of a directory can write any address into an account, so an address counts as vouched for only where the token carries `xms_edov`, an optional claim the app registration has to ask for. Without it, a first sign-in is refused with `failed_precondition`, and a reader who has an account links Microsoft to it through `LinkIdentity`.

An Apple sign-in or link may carry its authorization code. `publira worker` exchanges it at `https://appleid.apple.com/auth/token` for a refresh token the link keeps, sealed, and revokes that token at `https://appleid.apple.com/auth/revoke` when the link or the account is deleted (`apple_sign_in_code_exchange` / `apple_sign_in_token_revoke` outbox events).

### Sign in to the tenant console with Google and Microsoft

A tenant's staff sign in with the Google and Microsoft clients its readers do, or with clients of the console's own, which an Administrator registers with `TenantSettingsService.UpdateTenantConsoleSignInSettings`: a Google OAuth client ID, and the application (client) ID of a Microsoft app registration with the directory (tenant) ID it belongs to. A console-only client replaces the readers' one of the same provider, whose tokens the console then refuses. Each may carry its client secret, sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS`, which verifying an ID token does not take. Whether the Google client is **Internal**, and so admits the accounts of one Google Workspace alone, is set at Google.

| Item | Value |
| --- | --- |
| Providers | `AdminAuthService.ListSignInProviders` answers the public IDs of the client in use for each provider. Of the readers' Google clients, only the web one is used |
| Sign-in | `AdminAuthService.LoginWithIdToken` verifies the token as the storefront's does, against the client in use, and signs in the active member of staff whose account the provider account is linked to for the console, by an invitation or by `LinkIdentity`. It never looks an account up by address and never creates one: every other account is `failed_precondition` with the reason `IDENTITY_NOT_LINKED`. With a console-only Microsoft client, a token whose `tid` is not the registered directory is `unauthenticated` |
| Second factor | Asked for as at `Login`: an account that holds one is answered with a `verify` challenge, and an Administrator without one with an `enroll` challenge while the platform requires multi-factor authentication of Administrators. A caller says it can ask for the factor with `accepts_mfa_challenge`; one that does not, the console of the previous release, gets a session all the same, and the server logs a warning. `admin_identity_signed_in` is recorded when the session is issued, so a sign-in that stops at a challenge is recorded once the challenge is settled. A pending challenge ends when the provider account is unlinked, and not when the password sign-in is turned off |
| The provider's own second factor | Not accepted in place of the console's unless a Tenant admin turns on `provider_mfa_accepted` of `UpdateTenantConsoleSignInSettings`, which takes a console-only client: turning it on with none, and removing the last one while it is on, are `failed_precondition` with the reason `PROVIDER_MFA_CLIENT_REQUIRED`. While it is on, a sign-in through a console-only client is issued a session without a challenge, and one through the readers' client is still asked for the console's factor. An ID token does not say whether the provider asked for a second factor, so whoever turns it on vouches that the directory or the Workspace behind the client requires one |
| Invitation | `AcceptTenantAdminInvitation` takes a fresh ID token in place of a name and a password, and links the provider account to the account the invitation lands on. An account created that way has no password. An existing account that holds a second factor is refused with `LINK_IDENTITY_AFTER_SIGN_IN`, since the invitation does not ask for the factor; its owner accepts without a token and links the account from the console. Taking over an account whose credentials nobody had proven also removes the provider accounts and the site passkeys it held |
| Password sign-in | On unless a Tenant admin turns it off with `password_sign_in_disabled` of `UpdateTenantConsoleSignInSettings`, which takes a client the console can use, the readers' included: turning it off with none, and taking the last one away while it is off through that RPC or `UpdateTenantSignInSettings`, are `failed_precondition` with the reason `SIGN_IN_CLIENT_REQUIRED`. While it is off, `Login`, a second-factor challenge it answered before, and the sign-in with a passkey alone are `failed_precondition` with the reason `PASSWORD_SIGN_IN_DISABLED`, and so is accepting an invitation without a provider account for an account none signs in to the console. Inviting such an account mails it an invitation instead of giving it the role at once, so that it can link one. The site's sign-in does not change, sessions carry on, and a password still confirms a change on one. `publiractl tenant enable-password-sign-in` turns it back on |
| Linking | `LinkIdentity` links a provider account from a session, for what signing in again would take: the password, with a second factor where the account holds one, or a fresh ID token of an account linked for the console already. A provider account linked on the site signs in to the console only once it is linked here as well (`user_identities.console_linked_at`), because the site takes a session alone. `ListMyIdentities` answers both kinds |
| Re-authentication | `Reauthenticate` takes a fresh ID token of an account linked for the console in place of a password or a second factor |

### Sign in to the Platform Console with Google and Microsoft

Operators sign in through clients of the platform's own, which a Super admin registers with `PlatformSignInSettingsService.UpdatePlatformSignInSettings`: a Google OAuth client ID, and the application (client) ID of a Microsoft app registration with the directory (tenant) ID it belongs to. Each may carry its client secret, sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS`, which verifying an ID token does not take. A provider is offered while its client is registered, and `PlatformAuthService.ListSignInProviders` answers the public IDs. Whether the Google client is **Internal**, and so admits the accounts of one Google Workspace alone, is set at Google.

| Item | Value |
| --- | --- |
| Sign-in | `PlatformAuthService.LoginWithIdToken` verifies the token as the storefront's does, against the platform's client, and signs in the active operator with a role whose account the provider account is linked to. It never looks an operator up by address and never creates one: every other account is `failed_precondition` with the reason `IDENTITY_NOT_LINKED`. A Microsoft token whose `tid` is not the registered directory is `unauthenticated` |
| Second factor | Asked for as at `Login`: an operator who holds one is answered with a `verify` challenge, and one without with an `enroll` challenge while the platform requires multi-factor authentication of operators. A caller says it can ask for the factor with `accepts_mfa_challenge`; one that does not, the console of the previous release, gets a session all the same, and the server logs a warning. `operator_identity_signed_in` is recorded when the session is issued, so a sign-in that stops at a challenge is recorded once the challenge is settled. A pending challenge ends when the provider account is unlinked, and not when the password sign-in is turned off |
| The provider's own second factor | Not accepted in place of the console's unless a Super admin turns on `provider_mfa_accepted` of `UpdatePlatformSignInSettings`, which takes a registered client: turning it on with none, and removing the last one while it is on, are `failed_precondition` with the reason `PROVIDER_MFA_CLIENT_REQUIRED`. While it is on, a sign-in with a provider is issued a session without a challenge. An ID token does not say whether the provider asked for a second factor, so whoever turns it on vouches that the directory or the Workspace behind the client requires one |
| Setup of a new operator | `CreateOperator` creates an account with neither a password nor a linked provider. The link mailed to it either sets a password (`ConfirmPasswordReset`) or links a provider account (`SetUpSignInWithIdToken`), and `VerifyPasswordResetToken` answers with `accepts_id_token` whether the second is open |
| Links | `ListMyIdentities`, `LinkIdentity`, and `UnlinkIdentity`, one account of each provider. The last two ask for the operator's password, a code from their authenticator, a passkey, or a fresh ID token of a linked account. An operator without a password keeps their last link |
| Re-authentication | `Reauthenticate` takes a fresh ID token of a linked account in place of a password, a code, or a passkey |
| Password sign-in | On unless a Super admin turns it off with `password_sign_in_disabled` of `UpdatePlatformSignInSettings`, which takes a registered client: turning it off with none, and removing the last one while it is off, are `failed_precondition` with the reason `SIGN_IN_CLIENT_REQUIRED`. While it is off, `Login`, a second-factor challenge it answered before, and the sign-in with a passkey are `failed_precondition` with the reason `PASSWORD_SIGN_IN_DISABLED`, the link mailed to a new operator takes a provider account alone, and an operator keeps their last link. Sessions carry on, and a password still confirms a change on one. `publiractl operator enable-password-sign-in` turns it back on |

### Sign in to the tenant console with a passkey

A member of staff registers passkeys with `AdminAuthService.BeginPasskeyRegistration` / `FinishPasskeyRegistration`, answers the second step of a password sign-in with one (`BeginPasskeyVerification` / `FinishPasskeyVerification`), and signs in with one alone (`BeginPasskeyLogin` / `FinishPasskeyLogin`).

| Item | Value |
| --- | --- |
| Relying party | The console's own host as the RP ID and its origin as the only one accepted, derived from the tenant row |
| Sign-in | `BeginPasskeyLogin` answers request options that name no account, and `FinishPasskeyLogin` issues a session to the active member of staff the passkey belongs to. User verification is required, so the passkey alone satisfies the platform's requirement of multi-factor authentication. Every refusal of the passkey or its account is `unauthenticated` with the reason `MFA_PASSKEY_REFUSED` |
| Which passkeys | One the account's current password has been given beside: at the sign-in that registered it, or at one it was the second step of (`user_webauthn_credentials.sign_in_credentials_version`). Any other, such as one just added from a session, one that has only been the second step of a sign-in with Google or Microsoft, or one added before the password changed, is a second factor only, and is `failed_precondition` with the reason `PASSKEY_SIGN_IN_NOT_ENABLED` until the next sign-in with the password and the passkey, which the audit log records as `admin_passkey_sign_in_enabled` |
| Password sign-in turned off | The sign-in with a passkey is off with it |
| Failed attempts | A refused assertion counts toward the second factors' lock of its account, and toward the sign-ins the platform policy lets one origin fail |

### Sign in to the Platform Console with a passkey

An operator registers passkeys with `PlatformAuthService.BeginPasskeyRegistration` / `FinishPasskeyRegistration`, answers the second step of a sign-in with one, and signs in with one alone, through RPCs of the same names as the tenant console's and under the same rules. What differs:

| Item | Value |
| --- | --- |
| Relying party | The host of `PUBLIRA_PLATFORM_APP_URL` as the RP ID and its origin as the only one accepted, under the name the platform settings give the console. On a server started without the variable, every passkey RPC is `failed_precondition` with the reason `PASSKEYS_NOT_CONFIGURED`, and an operator who holds a passkey and no authenticator answers the second step with a recovery code |
| Storage | `platform_user_webauthn_credentials` and `platform_user_webauthn_ceremonies`, apart from the tenants' tables, so a tenant console's passkey signs in no operator whatever host the two are served on |
| Who signs in | The active operator with a role whom the passkey belongs to. The audit log records the sign-in as `operator_passkey_signed_in`, and the sign-in that first lets a passkey do it as `operator_passkey_sign_in_enabled` |
| Re-authentication | `Reauthenticate`, `LinkIdentity`, and `UnlinkIdentity` take an assertion over a challenge of `BeginPasskeyConfirmation` in place of a password or a code |
| Recovery | `publiractl operator reset-mfa` removes an operator's passkeys with the authenticator and the recovery codes |

### Passkeys on the storefront

A signed-in reader registers passkeys (WebAuthn) with `BeginPasskeyRegistration` / `FinishPasskeyRegistration` and manages them with `ListMyPasskeys` / `RenamePasskey` / `DeletePasskey`; `ListMyIdentities` reports `has_passkey`. The library (`internal/tenantwebauthn`), the ceremony storage (`user_webauthn_ceremonies`), and the stored credential (`user_webauthn_credentials`) are the console's.

| Item | Value |
| --- | --- |
| Relying party | The storefront's own host as the RP ID and its origin as the only one accepted, derived from the tenant row. Credentials and ceremonies carry `relying_party` (`site` or `admin_console`), so a console passkey never signs a reader in, and a storefront passkey never signs in to the console or answers its second step, even where the two hosts share a hostname |
| Registration | A resident key and user verification required, since the passkey has to name the account by itself; the reader's existing passkeys excluded. At most 20 per account |
| Sign-in | `BeginPasskeyLogin` answers request options that name no account. `FinishPasskeyLogin` spends the ceremony, looks the credential up by its ID within the tenant and the storefront's RP ID, checks the assertion against the user handle, and issues a session as `Login` does. A refused assertion is `unauthenticated`, as a wrong password is |
| Sign-in ceremony | Kept in `user_webauthn_ceremonies` with no account until its finish. A begin spends none of the origin's sign-in allowance (`login_attempts_per_source`), which counts failed passwords; it keeps a digest of the origin instead, and drops all but the newest 100 sign-in ceremonies that origin has open on the tenant, along with the tenant's sign-in ceremonies that expired unfinished |
| Address | A passkey sign-in is refused for a suspended account and for one without `email_verified_at`, as `Login` refuses them. A passkey is registered from a session, and a session always began with a confirmed address, so registering one confirms nothing: it proves the reader holds the authenticator, not that the address is theirs |
| Last way in | `DeletePasskey` is `failed_precondition` for the last passkey of an account with neither a password nor a linked provider, and `UnlinkIdentity` lets such an account unlink its last provider while it holds a passkey. Only a passkey for the storefront's current host counts |
| Confirmation | `BeginPasskeyConfirmation` begins an assertion over the reader's own passkeys; its result goes in `passkey_credential_json` of `DeleteMe` or `RequestEmailChange` in place of a password or an ID token, and confirms that one request. A reader who owes an agreement to revised legal pages may still call it, as they may call `DeleteMe` |
| Flood control | `BeginPasskeyRegistration`, `RenamePasskey`, `DeletePasskey`, and `BeginPasskeyConfirmation` spend the reader's `passkey` allowance in the platform policy |

## API namespace separation

`publira server` (`server/cmd/publira`) serves all three Connect namespaces under `/rpc` on one listener, `:8000` (changeable with `PUBLIRA_PUBLIC_API_ADDR`), beside `GET /images/…`, `/livez`, and `/readyz`:

- `publira.v1` — `CatalogService`, `AuthService`, and the rest of the public API
- `publira.admin.v1` — `AdminSeriesService`, `AdminAuthService`, `AdminEngagementService`, and the rest of the tenant console's API
- `publira.platform.v1` — the Platform Console's API

The reverse proxy forwards `/images` and the public API's `/rpc/publira.v1.…` to it, prefixes kept, on every host, and answers the rest of `/rpc` itself, and web-storefront, web-admin, and web-platform dial the same listener directly over the private network. The proto packages produce non-colliding procedure paths, so one mux carries all three. The process answers every namespace on every path that reaches it: what keeps the consoles' RPCs off the internet is the edge, and behind it each refuses a caller without an operator session, its console's [service credential](#console-service-credentials), or, on the admin API, one of the tenant's [API keys](#tenant-api-keys) before any handler runs, and is answered on its own login. Next.js revalidation on a publication state change needs `PUBLIRA_REVALIDATE_TOKEN`, and its destinations are the `web-*` apps whose internal URL (`PUBLIRA_WEB_*_INTERNAL_URL`) is set.

## Database users

Each namespace connects with its own dedicated PostgreSQL login user, which keeps privileges minimal. `publira server` holds one pool per login and picks the pool by the namespace the procedure path names, so the three never share a connection; an image is answered on the `publira_public` pool on a storefront host or an image host and on the `publira_admin` pool on a console host.

| Namespace or process | DB user | Environment variable | Default |
| --- | --- | --- | --- |
| `publira.platform.v1` | `publira_platform` | `PUBLIRA_PLATFORM_DB_URL` | `postgres://publira_platform:platformpass@localhost:5432/publira?sslmode=disable` |
| `publira.admin.v1` | `publira_admin` | `PUBLIRA_ADMIN_DB_URL` | `postgres://publira_admin:adminpass@localhost:5432/publira?sslmode=disable` |
| `publira.v1` | `publira_public` | `PUBLIRA_PUBLIC_DB_URL` | `postgres://publira_public:publicpass@localhost:5432/publira?sslmode=disable` |
| worker | `publira_outbox` | `PUBLIRA_WORKER_DB_URL` | `postgres://publira_outbox:outboxpass@localhost:5432/publira?sslmode=disable` |
| worker periodic jobs | `publira_ticker` | `PUBLIRA_TICKER_DB_URL` | `postgres://publira_ticker:tickerpass@localhost:5432/publira?sslmode=disable` |
| worker maintenance jobs | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl db | the owner of the database and the schema, with `CREATEROLE` (the superuser locally) | `PUBLIRA_DB_URL`, with no fallback | none: the command refuses to run without it |
| publiractl job project-episode-reads | `publira_content_stats` | `PUBLIRA_EPISODE_READ_PROJECTION_DB_URL`, falling back to `PUBLIRA_CONTENT_EVENTS_DB_URL` → `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job aggregate-content-stats | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job aggregate-rankings | `publira_content_stats` | `PUBLIRA_CONTENT_RANKING_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job purge-content-events | `publira_content_stats` | `PUBLIRA_CONTENT_EVENTS_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job purge-ranking-snapshots | `publira_content_stats` | `PUBLIRA_CONTENT_RANKING_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job purge-mfa-challenges | `publira_content_stats` | `PUBLIRA_MFA_CHALLENGE_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job purge-withdrawn-comments | `publira_content_stats` | `PUBLIRA_COMMENT_PURGE_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job purge-orphan-images | `publira_content_stats` | `PUBLIRA_ORPHAN_IMAGES_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job build-recommend-features | `publira_content_stats` | `PUBLIRA_RECOMMEND_FEATURES_DB_URL`, falling back to `PUBLIRA_CONTENT_STATS_DB_URL` → `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job close-royalty-statements | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job sync-google-play-voided-purchases | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job build-search-index | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job reconcile-payments | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job build-data-exports, purge-data-exports, purge-webhook-deliveries, purge-notification-email-deliveries, purge-outbox-events | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |
| publiractl job erase-tenants | `publira_content_stats` | `PUBLIRA_CONTENT_STATS_DB_URL`, falling back to `PUBLIRA_DB_URL` | `postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable` |

`publira_platform`, `publira_content_stats`, `publira_outbox`, and `publira_ticker` access data across every tenant; `publira_admin` and `publira_public` have RLS enabled and are scoped by tenant ID. The first four are members of `publira_rls_bypass`, and the baseline seed puts a policy of that name on every table under row-level security that lets its members read and write every row, and none of them carries the `BYPASSRLS` attribute. The grants still decide which tables each of them reaches.

The platform console's own tables (`platform_*`) sit outside that split. They carry no row-level security — the console spans tenants, so a tenant isolation policy would have nothing to isolate on — which leaves the grant as the only control over the operators' password hashes and the platform SMTP credentials. The baseline seed therefore revokes every privilege on the whole `platform_` prefix from `publira_public`, `publira_admin`, `publira_content_stats`, and `publira_outbox`; matching the prefix rather than a list is what covers a table a later migration adds, since the blanket grants of the next seed run would otherwise grant it to all of them. `publira_platform` keeps them, `publira_public` is granted back read on the platform policy, on the columns of the Web Push settings that publish the public key, on the platform's default currency, and on the object store and the search engine, which the storefront's images, the readers' icon uploads, and the public API's search are read with, `publira_admin` read on the platform policy, the default currency, the retention defaults, and the object store, and on `from_address` alone of the platform SMTP settings, which is the address a tenant on the platform's mail is sent from, `publira_outbox` is granted back read on the six its mail and push paths need and on `platform_search_config`, which names the engines its catalog index handler writes to, and write on `platform_user_password_reset_tokens`, where it issues the console's reset links, `publira_content_stats` is granted back read on the retention defaults, the object store, the search engine, and the default currency a royalty statement is closed in, write on the columns of the search engine a build moves, and, for the erasure of a deleted tenant, which records its end where the request was recorded, insert on the platform audit log and read on the columns that name who filed an entry, read and insert on the platform notifications, and read on the columns of the operators and their roles that say which operators there are, and `publira_ticker` — which the revoke does not name, holding no blanket grant to take away — reaches only the four its own per-table list gives it. `TestDBPlatformTablesAreOutOfReachOfTheTenantRoles` and its neighbours in `internal/db` read the prefix out of the catalog, so the day a tenth `platform_` table lands they assert on it too.

`PUBLIRA_WORKER_DB_URL` resolves on its own, with no fallback to `PUBLIRA_DB_URL`: leaving it unset lands on the development default in the table above and fails to authenticate anywhere that role's password is not `outboxpass`, rather than silently running the worker on the migration tooling's connection. Local development sets it to `publira_outbox` too — a `dev-env` profile writes that URL, and the Dev Container sets it in `.devcontainer/compose.yaml` — so the grants that role holds, `CREATE ON SCHEMA public` among them, are exercised on the first local run instead of on a production deploy.

`PUBLIRA_TICKER_DB_URL` resolves on its own for the same reason, and the worker opens it as a second pool: the periodic jobs run inside that process but must not inherit the `CREATE ON SCHEMA public` their host holds for `rivermigrate`. `publira_ticker` is also the one role the seed grants table by table — it is named in no blanket `GRANT ... ON ALL TABLES` and in no `ALTER DEFAULT PRIVILEGES`, so a table a later migration adds reaches it only when someone puts it in that list. The jobs read a known set of catalog, follow, announcement, and recipient tables and write a handful of them, which is little enough to enumerate, and `TestTickerRole*` in `internal/db` runs them on this connection so a query that starts reading a table the seed never granted fails there rather than in production.

River's tables, sequences, enum, and function belong to whichever role created them, and `rivermigrate` alters them in place on a later River release. A database that ran the worker on another connection before it had a role of its own therefore keeps an owner the worker cannot alter, which surfaces as `must be owner of table river_job` at startup the next time River ships a schema change. `db/seeds/baseline/010_river_object_owner.sql` hands those objects to `publira_outbox`; it runs with the rest of the seed and with `publiractl db roles`, so running either again against an existing database is the fix.

### Connection pools

Every pool a process opens is bounded by the same three variables, read at startup by `publira server`, `publira worker`, and `publiractl` alike. A value that is set and invalid stops the process with the variable's name instead of falling back to the default.

| Variable | Default | What it bounds |
| --- | --- | --- |
| `PUBLIRA_DB_MAX_OPEN_CONNS` | `10` | The connections one pool holds at once, in use and idle together. At least `3`. A caller past it waits for a connection to be returned |
| `PUBLIRA_DB_MAX_IDLE_CONNS` | the value of `PUBLIRA_DB_MAX_OPEN_CONNS` | The returned connections a pool keeps open for the next caller, from `0` to `PUBLIRA_DB_MAX_OPEN_CONNS` |
| `PUBLIRA_DB_CONN_MAX_IDLE_TIME` | `5m` | How long a connection nobody uses is kept before it is closed, as a Go duration. `0` keeps it |

The bound is per pool, not per process. `publira server` and `publira worker` hold three pools each and `publira server --with-worker` holds six, while a server given [`--role`](cmd/publira/README.md#serving-some-roles---role) holds one per role and a worker given [`--queue`](cmd/publira/README.md#hosting-some-queues---queue) holds the `publira_outbox` one River connects as and one more per login its queues' jobs connect as, so the database has to accept

```text
(the pools of every server and worker process, summed) × PUBLIRA_DB_MAX_OPEN_CONNS
```

connections from them, plus one pool for each `publiractl` command running at the same time, inside `max_connections` less the slots PostgreSQL reserves for superusers (`superuser_reserved_connections`, `3` by default). One server and one worker at the defaults use 60 of PostgreSQL's default 100.

A server serving the storefront and given `PUBLIRA_PUBLIC_DB_REPLICA_URL` holds one more pool, on the replica it names, signed in as `publira_public` and bounded by the same three variables. Its connections are made to the replica rather than the primary, so they count against the replica's `max_connections`, while the primary still sees the server's `publira_public` pool: a request the replica answers takes a connection there only for the moment it reads the primary's write position. `internal/readreplica` documents which requests the replica answers and when.

A worker hosting the `maintenance` queue and given `PUBLIRA_CONTENT_STATS_DB_REPLICA_URL` holds one more pool in the same way, on the replica it names, signed in as `publira_content_stats`, and so do `publiractl job aggregate-content-stats` and `publiractl job build-recommend-features` given it. A rebuild holds a connection of each for as long as it reads a tenant's sources on the replica: its transaction stays open on the primary meanwhile, to replace that tenant's rows with what it read. `maintenance.Deps` documents which reads the replica makes.

A request to `publira.v1` or `publira.admin.v1` holds one connection of its pool from start to end, bound to the tenant it names, and at most `PUBLIRA_DB_MAX_OPEN_CONNS − 1` of them do at once: the last connection is kept for the queries that run outside a tenant, which those same requests make as well. The image routes give their connection back once the image's row is read, before the object is fetched and converted.

### Request deadlines and statement timeouts

Every RPC of the three namespaces ends by a deadline: one minute (`rpcmiddleware.DefaultDeadline`), or the longer one its namespace's `deadlines` gives an upload, an export, or the download of a reader's data export, ten minutes at most. A request that outruns it is answered `deadline_exceeded`, and so is a client that stalls partway through sending its request, whose connection stops being read a second after the deadline. A statement still running when its request's context ends is cancelled on the server, not only abandoned: pgx sends PostgreSQL a cancel request as it closes the connection, which `TestDBAStatementWhoseContextEndsStopsOnTheServer` in `internal/sqldb` holds it to.

The database roles carry no `statement_timeout`, and `publiractl db roles` sets none. The deadline already bounds every statement an RPC runs, at the length that RPC is allowed. A timeout on a role would have to outlast the longest deadline of every RPC on that login, so it would bound nothing the deadlines leave open, and on `publira_content_stats` it would cut short the maintenance jobs, which rebuild a tenant's data within a job timeout of an hour. An install that wants a ceiling of its own on the API's logins sets one with `ALTER ROLE … SET statement_timeout`, which `publiractl db roles` leaves alone, longer than ten minutes so that no RPC is cut short before its deadline.

### Local development

`pnpm setup:db` applies `db/seeds/baseline/`, which creates the six login users in the table above without a password, and then `db/seeds/dev/000_role_passwords.sql`, which gives them the development passwords the local defaults above connect with.

### Production

`publiractl db roles` creates the users from the same files and sets the password each is given, after `publiractl db migrate` and on the same connection; [its README](cmd/publiractl/README.md#db) has the flags and the order of first use.

Then set each variable (`PUBLIRA_PLATFORM_DB_URL`, `PUBLIRA_CONTENT_STATS_DB_URL`, `PUBLIRA_WORKER_DB_URL`, `PUBLIRA_TICKER_DB_URL`, `PUBLIRA_ADMIN_DB_URL`, `PUBLIRA_PUBLIC_DB_URL`) to a URL containing the matching password. The servers and each of the worker's pools read only the variables named for the roles they connect as, and never fall back from one to another, so an unset one leaves that pool on a development password it cannot authenticate with; the `publiractl job` subcommands an operator runs by hand fall through the chain in the table above to `PUBLIRA_DB_URL` before their development URL, so set `PUBLIRA_CONTENT_STATS_DB_URL` for them rather than leaving them on the migration tooling's connection.

## Notes on initial data

- Using AuthService requires at least some data in `tenants` and `users`.
- Use a `bcrypt` hash for `users.password_hash`.
- Health checks (shared by the server, the worker, and the web apps):
  - `GET /livez` — process liveness. Always `200` with a plain `ok`. Intended for a K8s livenessProbe.
  - `GET /readyz` — readiness of the dependencies. `200` when healthy, `503` when not. Intended for a K8s readinessProbe or a load balancer.
  - Server / worker: at minimum a DB `Ping`
  - `publira server` holds a pool per namespace and names one check per pool — `db.public`, `db.admin`, `db.platform`, and `db.public.replica` when it is given a replica — so a failure says which login, or which server, stopped answering. `publira worker` does the same for its logins — `db.outbox`, `db.ticker`, `db.content_stats`, and `db.content_stats.replica` when it hosts the `maintenance` queue and is given a replica. The edge forwards the public API under `/rpc`, and `/images`, alone, so its `/readyz` is not an outsider's to read.
  - Web (`web-admin` / `web-storefront` / `web-platform`): the upstream API's `/readyz` plus the Redis the Next.js cache handlers use (the Redis check is skipped when `PNCH_REDIS_URL`, the variable `@publira/next-cache-handlers` reads, is disabled)
  - Example `/readyz` responses (JSON):
    - Healthy: `{"status":"ok","checks":{"db.admin":{"status":"ok"},"db.platform":{"status":"ok"},"db.public":{"status":"ok"}}}`
    - Dependency failure: `{"status":"unavailable","checks":{"db.admin":{"status":"error","error":"dependency_failed"},"db.platform":{"status":"ok"},"db.public":{"status":"ok"}}}` (HTTP 503)
    - Startup gate not yet open: `{"status":"starting","checks":{...}}` (HTTP 503)
