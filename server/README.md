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
- `ListMyEpisodeReads`, `SaveReadingPosition`, `GetMyReadingPosition`, and `GetMySeriesProgress` in `api/publicapi`, and the queries in `db/query/episode_read.sql` and `db/query/episode_reading_position.sql`: a member's own reading history and reading positions
- `ListEpisodeReadThrough` in `api/adminapi` and `db/query/episode_read_through.sql`: the read-through rate the console reports
- `internal/contentstats`: the daily aggregates, the comment count among them
- `internal/episodetext`: the text body an episode has in place of pages, what one may hold, how it is stored, and how much of it a reader who may not open it is shown
- `internal/auth`: the token audiences, and the media tokens an image URL carries for a reader, a free body, and a console preview
- `internal/mfaflow`, `internal/mfa`, and `internal/tenantwebauthn`: the second factor of the tenant consoles, the site, and the Platform Console, the challenge that stands in for a session until it is answered, and the console's passkeys
- `internal/credentialflow`: the email change, the password reset, and the signed-in password change of the site, the tenant console, and the Platform Console, with what each confirmation link answers

## Graceful shutdown

On SIGINT / SIGTERM, `publira server` and `publira worker` stop within 30 seconds. Give the orchestrator a SIGKILL grace period longer than that (on Kubernetes, a `terminationGracePeriodSeconds` of 45 or more). Draining readiness at the load balancer is configured separately.

## Episode purchases

A paid episode is sold as a one-time payment through one of the web payment providers the tenant holds. A provider is a package under `internal/paymentprovider` that implements `paymentprovider.Provider`, and `providers.Registry()` lists the ones a tenant may choose from. The checkouts in `api/publicapi/checkout.go` and the notifications in `api/publicapi/payment_webhook_handlers.go` reach a provider only through that interface, and `internal/paymentrecord` records what a provider reports of a payment, for the notifications the public API receives and for the payments the worker reads back. This build ships [Stripe](#stripe), the worked example below, [PAY.JP](#payjp), [PayPay](#paypay), and [Paidy](#paidy).

- **Start.** `StartEpisodeCheckout` loads the provider its `provider` field names, with its credentials, from `tenant_payment_providers`, and calls `StartCheckout` with the purchase (tenant, reader, episode, price, the tenant currency it is in, reading period), the episode title, the URLs the reader returns to, and an idempotency key derived from all of those and from the reader's last checkout of the episode the provider reported expired, so a retry of the same request reuses the provider's checkout while one that differs in any of them, or follows an expiry, starts a checkout of its own. It answers the URL the provider gives back, which the storefront and the app send the reader to. An episode that already has a valid purchase does not start a checkout, and can be bought again once that purchase has expired. Each start spends the reader's `purchase_checkout` allowance of the platform policy first, which the checkouts of a volume and of a coin pack spend too. A checkout may leave `provider` empty while the tenant sells through one provider, and `TenantService.GetTenant` answers the ones it sells through as `payment_providers`; every other checkout names its provider the same way. A provider that declares `StoredCheckouts` carries nothing of the purchase on its payment, so the purchase is first written to `payment_checkouts` under `CheckoutRequest.CheckoutID`, an id derived from the idempotency key, which the provider gives its checkout. Such a provider need not report an expiry, so once the provider's `CheckoutLifetime` has passed since the checkout under the key was first started, the key is built again as if that checkout had been reported expired, and the reader's next request starts a checkout of its own. A provider whose checkouts run out sooner, on a clock it sets, answers `ErrCheckoutExpired` from `StartCheckout` for one that has; the server records that checkout as expired, as it records the provider's `CheckoutExpired`, and starts the checkout once more under the key that moves on from it, so the reader is sent to a new checkout in the same request. If the provider answers that one as expired too, the request answers `unavailable`, and the reader's next request moves on from both.
- **Return.** After paying or cancelling, the reader comes back to the episode URL on the tenant's `domain` with `checkout=success` or `checkout=cancelled`. The return confirms nothing; only a notification does, or the reading back of a checkout or the page of a checkout in the browser below.
- **Notification.** `POST /api/v1/webhook/payment/<provider>` on `web-storefront` receives the provider's notifications on the tenant's public domain and forwards the raw body and every header to `ProcessPaymentWebhook` with the provider id. The API server refuses a provider the tenant does not hold and hands the rest to `ParseNotification`, which verifies the notification against the credentials the tenant holds for that provider, reads the provider's API where the notification alone does not say enough, and answers `PurchaseCompleted`, `CheckoutAuthorized`, `Refunded`, `RefundFailed`, `Disputed`, `DisputeLost`, `CheckoutExpired`, or `Ignored`. A provider that signs nothing, whose `SignatureHeader` is empty, reads everything it answers from its API under those credentials, so its notification says only which of its objects changed.
- **Reading back.** A provider that declares `StoredCheckouts` and may notify a checkout's payment once and never again implements `paymentprovider.CheckoutFollower`, so that a notification the server could not take loses no payment. Each checkout started through it queues one `payment_checkout_follow` outbox event, before the provider is asked, which a retry of the same checkout does not queue again. The worker hands `ParseNotification` the notification of the checkout's payment the provider answers for it, and records the `PurchaseCompleted` or `CheckoutExpired` it reads as a delivered notification would, so a notification that also arrives creates nothing more. It reads again every 10 minutes while the provider holds no payment of the checkout, until `CheckoutLifetime` has passed since the checkout was last started; it settles that before each read, so the read that finds no payment after it has seen every payment the checkout could take.
- **Checkout in the browser.** A provider whose payments only its own script on the merchant's page can create implements `paymentprovider.BrowserCheckout`, and a checkout started through it answers the storefront page at `/pay/<provider>/<checkout_id>` on the tenant's site, which runs that script. Besides the purchase, `payment_checkouts.request` holds what the checkout shows and where it returns the reader. The page is reached by the checkout's id without the reader's session, since the app opens a checkout in the system browser: `GetBrowserCheckout` answers what the page hands the script, and refuses a checkout past its `CheckoutLifetime` or already paid; `CompleteBrowserCheckout` takes the payment the script authorized and spends the `purchase_checkout` allowance of the reader the checkout is for. The provider's notification of the authorization, `CheckoutAuthorized`, completes the checkout the same way, so a reader who closes the page before it reports the payment still has it recorded. Completing holds the checkout's row while the provider reads the payment, captures it unless it was captured already, and the server keeps its id in `payment_checkouts.payment_id`, so the page and the notification capture once in either order or at once, a second payment of a paid checkout is refused before anything captures it, and reconciliation reads the payment by that id. The purchase is then recorded as a `PurchaseCompleted` is.
- **Purchase.** `PurchaseCompleted` creates a row in `purchases`, keyed by `(provider, provider_checkout_id)` so that a redelivered notification creates nothing more, and stores the id the provider's refunds name as `provider_payment_id`. The purchase it carries must belong to the tenant whose path it arrived on, and is recorded in the currency it was paid in: the tenant's, unless the checkout was started before the tenant changed its currency, in which case it opens the episode and is no sale on a royalty statement in the new one. A payment made in the provider's test mode is recorded with `is_test`, opens the episode, and is left out of royalty statements and the daily content stats. For a provider that declares `StoredCheckouts`, the purchase is the one `payment_checkouts` holds for the tenant under the checkout the notification names, and a checkout the tenant did not start, or a payment of anything but its price, is refused.
- **Revocation.** A purchase opens its episode until `revoked_at` is set, and `revocation_reason` says why: `refund`, `dispute`, or `staff`. A revoked purchase opens nothing, is reported inactive by `ListMyPurchases`, and no longer blocks the reader from buying the episode again. The first revocation keeps its instant and its reason, so a refund that follows a dispute leaves both alone; the one exception is `RefundPurchase`, which revokes the purchase as `staff` before it asks the provider and takes over a `refund` recorded in between.
- **Refund.** `Refunded` carries the total refunded so far on one payment. `refunded_amount` holds it, and `refunded_at` is set once it reaches the price paid, which revokes the purchase as a `refund`; a partial refund leaves the reading right alone. A refund that names no amount, or one in a currency other than its purchase's, is recorded as a full refund. Royalty statements read `refunded_at`, not the revocation. `RefundFailed` reports a refund that failed after the provider accepted it, with the total that stays refunded as the provider's API reports it; that total replaces `refunded_amount`, and once it falls short of the price `refunded_at` is cleared and a `refund` or `staff` revocation lifted. A provider that sends no notification of a refund implements `paymentprovider.RefundFollower`: once staff have asked it for a refund, a `payment_refund_follow` outbox event hands `ParseNotification` the notification of the payment's refunds the provider answers for it, and records the `Refunded` or `RefundFailed` it reads, waiting while the provider has neither made nor failed the refund. A refund made in such a provider's own dashboard reaches nothing but the reconciliation.
- **Dispute.** `Disputed` sets `disputed_at` on the purchase of the payment it names and revokes it as a `dispute`, unless a refund or staff revoked it first, whose reason it keeps; it records no refund: whether the money goes back is for the reader's bank to decide. `DisputeLost` reports the bank's decision against the tenant and sets `dispute_lost_at` and `disputed_at`, revoking the purchase as a `dispute` too when nothing has revoked it yet. Royalty statements read `dispute_lost_at` beside `refunded_at`: a lost dispute is no sale, and one lost after its month was closed is carried into the next statement as a full refund is. Nothing lifts the revocation of a disputed purchase, whether the dispute is open or lost and whatever revoked it first: neither a failed refund nor a staff refund the provider refuses. A dispute decided for the tenant is no event: the payment stays a sale, and the purchase stays revoked. A dispute of a subscription payment revokes nothing, since the subscription follows Stripe. `DisputeLost` sets `subscription_payments.dispute_lost_at`, and revenue counts the whole payment as refunded and a royalty statement no longer shares it, as each does for a purchase. A dispute still open, or one decided for the tenant, changes the payment not at all.
- **Held refund or dispute.** A provider need order neither its notifications nor its retries, so a refund or a dispute can arrive before the purchase or the subscription payment it reverses. Such a refund is kept in `unapplied_refunds`, and such a dispute in `unapplied_disputes`, with `lost_at` once it is reported lost, under `(provider, provider_payment_id)`, and written onto the purchase by the notification that creates it, or onto the subscription payment by the one that records it.
- **Expiry.** `CheckoutExpired` revokes nothing, since nothing was bought. It records the checkout in `expired_checkouts`, one row per reader and episode, which the next checkout's idempotency key names, so the reader is sent to a new checkout rather than the expired one the provider would otherwise answer the earlier key with.

Without a usable configuration neither the checkout nor the webhook runs, and web-storefront turns the resulting `FailedPrecondition` into a 503, which the provider retries. A notification that does not verify or cannot be read is a 400, and a provider id the registry does not know is a 404. Verifying signatures, currencies, amounts, and purchase permissions stays in the API server.

Tenant administrators choose providers from `ListPaymentProviders`, and add, change, and remove each one with the credential fields it declares through `UpsertTenantPaymentProvider` and `RemoveTenantPaymentProvider` of `AdminPaymentSettingsService`. Every field is stored encrypted in `tenant_payment_providers`, one row per tenant and provider; a secret field is shown back masked and a public one as stored. A provider can be turned on only once every required field has a value. A refund, the reconciliation of a payment, and its notifications use the provider it was paid through, so removing a provider retires it: it starts no checkout and keeps its credentials for what it already took, a checkout started before the removal and paid since included. Removing a retired provider again deletes it once `paymentsettings.RetiredProviderGrace` has passed since it was retired and it has no purchase that is neither refunded in full nor lost to a dispute, and no subscription it bills. A tenant's subscription plans are sold through the first provider it holds that takes recurring payments. `tenant_payment_config` holds the currency the tenant sells in.

The same settings hold the tenant currency, `tenant_payment_config.currency`: the one currency the tenant sells in, as an ISO 4217 code. A tenant that has saved none sells in the platform's default currency, `platform_config.default_currency`, which initial setup takes — `publiractl setup --default-currency`, or `CreateInitialUser` — and `publiractl platform set --default-currency` changes, as long as no tenant selling in it has a purchase, and which is `USD` until one is given. `PlatformSettings.default_currency_locked` answers whether such a purchase exists. Every price is an integer in the tenant currency's minor unit, so a price of 500 is 500 yen in JPY and 5.00 dollars in USD, and every recorded amount — a purchase, a store purchase intent, a held refund — names the currency it is in beside it. A provider is saved only in a currency that it and every other provider the tenant sells through declare, which `ListPaymentProviders` answers, and the currency cannot change once the tenant has a purchase. `TenantService.GetTenant` and `AdminAuthService.GetTenant` answer it, and `MyPurchase` and `TenantStoreProduct` carry it beside their amounts.

The same service stores the App Store Connect API key (issuer ID, key ID, and the `.p8` private key) and the Google Play service account's JSON key, in `tenant_app_store_config` and `tenant_google_play_config`, and the tenant's app purchase route (`tenant_config.app_purchase_route`): `external_checkout`, the web checkout above, or `store`, the store's in-app purchase. The app each store sells in is the one the tenant's mobile app association names. `TenantService.GetTenant` answers the route, and while it is `store`, `StartEpisodeCheckout` refuses `CLIENT_MOBILE` with `FailedPrecondition`. A store is ready to sell while it is switched on, holds its key, and has its app; only what sells asks for that — the starts of a purchase, a subscription, and a tip, and the stores `GetTenant` answers as taking payments. Everything that follows what a store already sold — a confirmation, a notification, an acknowledgement or a consume, the refund sync, and a reconciliation — needs only the key and the app, so switching a store off stops its sales and leaves its subscriptions followed. While a store goes on billing any subscription, `UpdateTenantStorePaymentSettings` refuses removing its key, and `UpdateTenantMobileAppAssociation` refuses clearing or changing the app it sells in — the iOS bundle ID for the App Store, the Android application ID for Google Play — with `APP_STORE_SUBSCRIPTIONS_OUTSTANDING` or `GOOGLE_PLAY_SUBSCRIPTIONS_OUTSTANDING` and the number of subscriptions as `subscription_count`.

While the route is `store`, the app buys through `StartStorePurchase` and `ConfirmStorePurchase`. The first opens a row in `store_purchase_intents` for the episode and answers its ID and the product the episode's price is sold as (`episode_<price>`); the app sets the ID as the transaction's `appAccountToken` (App Store) or `obfuscatedAccountId` (Google Play). The second takes the StoreKit 2 signed transaction or the Play purchase token, verifies it with the store (the App Store Server API's Get Transaction Info, or `purchases.productsv2.getproductpurchasev2` on the Google Play Developer API, which looks the purchase up by its token and names the product it bought), and records a `purchases` row with `store` and `store_transaction_id` in place of the provider columns. A Play purchase is then consumed by `publira worker`. `StartStorePurchase` names the store the app is about to charge through and is refused unless that store is ready, and the intent keeps the episode's price, the tenant currency it is in, and the reading period, which the purchase is recorded on however late it is confirmed. Those terms hold for a transaction the store charged within seven days of the intent taking them, and one charged later is refused; asking again after an intent has outlived that opens a new intent on the terms in force then, and leaves the old one, with its terms, for a transaction the store charged while it lived. Every confirmation spends the reader's store confirmation allowance of the platform policy before the store is asked. A transaction from the App Store sandbox or a Play license tester is recorded with `is_test`, opens the episode, and is left out of royalty statements and the daily content stats.

A store's refund takes the purchase back as a provider's refund does, for the whole price. App Store Server Notifications V2 reach `POST /api/v1/webhook/payment/app-store` on the tenant's public domain, which forwards the raw body to `ProcessAppStoreNotification`; for a consumable, `REFUND` and `REVOKE` are applied and every other type is acknowledged. Register that URL for both the production and the sandbox server in App Store Connect. Google Play's real-time developer notifications reach `POST /api/v1/webhook/payment/google-play` the same way, pushed by a Cloud Pub/Sub push subscription the tenant creates in its own Google Cloud project, and are forwarded with their headers to `ProcessGooglePlayNotification`. The push is accepted only with an `Authorization` bearer that is an OIDC token Google signed, whose audience is that URL on the tenant's domain and whose `email` is the service account saved under Google Play, and only for a notification naming the tenant's Android app; Google's keys are read from its key set and kept for the max-age it answers with. A `voidedPurchaseNotification` of a one-time product is applied as a refund. Google Play's refunds are also read by `publira worker` from the Voided Purchases API every hour (`maintenance.sync_google_play_voided_purchases`, also `publiractl job sync-google-play-voided-purchases`), each pass rereading the 30 days the API keeps, which takes back a refund whose notification never arrived. A refund that arrives before the app has confirmed the purchase is kept in `unapplied_store_refunds` and applied by the confirmation that records it.

### Stripe

`internal/paymentprovider/stripe` starts a hosted Checkout Session per purchase. The session carries the purchase in its metadata, and its id and its payment intent's id become the checkout id and the payment id: `charge.refunded` and the dispute events name the payment intent and never the session. A session whose `livemode` is false completes a test purchase. It charges in the currencies Stripe states a minimum charge for, less ISK and UGX, which Stripe charges in hundredths although ISO 4217 gives them no minor unit. Its fields are the secret key (`secret_key`) and the webhook signing secret (`webhook_secret`), both secret and required, and it signs its notifications in `Stripe-Signature`.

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

`internal/paymentprovider/payjp` starts a hosted Checkout Session per purchase on PAY.JP's API v2, cards only and with 3-D Secure required. A notification is authenticated by a token alone, so the payment it reports is read from the payment flow it names, a refund's total from the refunds that have gone through on the flow, and a refund the notification says failed or was canceled from the refund itself before it is answered as `RefundFailed`. A flow whose `livemode` is false completes a test purchase. It charges in JPY alone. Its fields are the secret key (`secret_key`) and the webhook token (`webhook_token`), both secret and required.

In the PAY.JP dashboard, register `https://<tenant-domain>/api/v1/webhook/payment/payjp` as the webhook endpoint, and store the secret key from the API settings page and the webhook token from the account settings. For local development, log in with the [PAY.JP CLI](https://docs.pay.jp/v2/guide/developers/payjp-cli) and forward test-mode events, which it delivers with the headers PAY.JP sends them with:

```bash
payjp-cli login
payjp-cli listen --forward-to localhost:3080/api/v1/webhook/payment/payjp
```

For test cards, `4242 4242 4242 4242` with any future date and any three-digit CVC works; in test mode, 3-D Secure shows PAY.JP's test authentication screen, where the outcome is chosen.

### PayPay

`internal/paymentprovider/paypay` creates a code per purchase on PayPay's Open Payment API for Web Payment (`POST /v2/codes` with `codeType` `ORDER_QR`), which the reader pays in the PayPay app or on PayPay's web page. It charges in JPY alone. Its fields are the API key (`api_key`) and the API secret (`api_secret`), both secret and required, which sign every request with PayPay's HMAC authentication; the merchant ID (`merchant_id`), required and not secret, which every request names in `X-ASSUME-MERCHANT`, as PayPay asks of every request; and the environment (`environment`), neither secret nor required: empty for production (`https://apigw.paypay.ne.jp`), and `sandbox` for PayPay's sandbox (`https://apigw.sandbox.paypay.ne.jp`), every payment of which is a test purchase.

A PayPay payment carries nothing of ours but the `merchantPaymentId` its code is created under, so the provider declares `StoredCheckouts` and `PaymentsByCheckout`: the `merchantPaymentId` is the checkout id, the payment id a purchase records is that same id, and PayPay's own `paymentId` is read from the payment whenever a refund needs it. PayPay signs no notification, so a notification is taken for nothing but the `merchant_order_id` it names, whose payment is read with `GET /v2/codes/payments/{merchantPaymentId}` under the tenant's key:

| Payment `status`                         | Answered as           |
| ---------------------------------------- | --------------------- |
| `COMPLETED`, `REFUNDED`                  | `PurchaseCompleted`   |
| `FAILED`, `CANCELED`, `EXPIRED`          | `CheckoutExpired`     |
| `CREATED`, `AUTHORIZED`, `REAUTHORIZING` | `Ignored`             |
| Not held under the tenant's key          | `ErrInvalidSignature` |

Any other notification, such as the reconciliation file's `file.created`, is `Ignored`. PayPay documents no retry of a notification, so the provider follows its checkouts, and it sends none of a refund, so it follows its refunds too, reading them from the payment's `refunds.data`. A refund is made under a `merchantRefundId` spelled from its idempotency key, which PayPay answers again however often it is sent and the payment lists beside the refund. Reconciliation reads the payment of each checkout started in the period, since PayPay lists no payments. A code PayPay answers again past its `expiryDate` is `ErrCheckoutExpired`, and the reader's next attempt gets a new code.

In PayPay for Developers, copy the API key, the API secret, and the merchant ID of the environment the tenant sells in, and register `https://<tenant-domain>/api/v1/webhook/payment/paypay` as the URL the transaction events are sent to. The worker reads every checkout's payment back whether its notification arrives or not, so local development needs no tunnel: save the sandbox's key, secret, and merchant ID with `environment` set to `sandbox`, start a purchase, and pay the code as one of the test users PayPay for Developers lists for the sandbox. The episode opens once the worker reads the payment back, which it tries again every ten minutes while the code can still be paid.

### Paidy

`internal/paymentprovider/paidy` takes payments through Paidy Checkout, the script Paidy serves at `https://apps.paidy.com/`, which lets a reader pay later with a phone number and an email address and no card. It charges in JPY alone. Its fields are the public key (`public_key`), public and required, which the storefront page configures the script with, and the secret key (`secret_key`), secret and required, which every request of Paidy's API (`https://api.paidy.com`, `Paidy-Version: 2018-04-10`) is made under. An account holds a pair of keys for its test mode and another for live payments, on the same API, and a payment made with the test keys reads `"test": true`, which completes a test purchase.

Paidy's API creates no payment and answers no page to send the reader to, so the provider is a `BrowserCheckout`: a checkout answers the storefront page at `/pay/paidy/<checkout_id>`, which launches the script with the amount, the lines, the checkout id as `order.order_ref`, and the reader's history with the tenant as `buyer_data`, and asks the reader for the name and the billing address Paidy requires. The page hands the payment the script authorized to `CompleteBrowserCheckout`. Completing it reads the payment with `GET /payments/{id}`, refuses one whose `order_ref`, amount, or currency is not the checkout's, or that Paidy rejected or closed without a capture, and captures it with `POST /payments/{id}/captures` before the purchase is recorded. Paidy signs no notification and gives it no id, so a notification is taken for nothing but the `payment_id` it names, whose payment is read under the tenant's secret key:

| Notification `status` | Answered as |
| --- | --- |
| `authorize_success`, `capture_success` | `CheckoutAuthorized` for an authorized or captured payment that names an `order_ref`, which the server completes as it completes the page's, or `Ignored` for any other |
| `refund_success` | `Refunded`, with the total of the payment's `refunds` |
| Any other, such as `close_success` and `update_success` | `Ignored` |
| A payment not held under the tenant's key | `ErrInvalidSignature` |

Paidy takes no idempotency key, so a refund is made under metadata naming its idempotency key, and the payment's refunds are read first, which answers a refund already made under that key as made. Paidy makes a refund when it is asked or refuses it, and fails none it made. Reconciliation reads the payment kept beside each checkout of the period, since Paidy lists no payments, and dates it by its capture.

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

1. **Implement `paymentprovider.Provider`** in `internal/paymentprovider/<id>`.
   - `Declaration()` answers the provider's `ID`, which is stored per tenant and is a segment of the webhook path, so it is lower case letters, digits, and `_`, starting with a letter; the `DisplayName` the console lists; the `SignatureHeader`, empty for a provider that signs nothing; `StoredCheckouts` and the longest `CheckoutLifetime` its checkouts can be paid for, for a provider that cannot carry the purchase on its payment; `PaymentsByCheckout`, for one of those whose API reads a payment by nothing but the `CheckoutRequest.CheckoutID` the server gave its checkout, which then reports that id as the payment's everywhere a payment id is reported or handed to it, and reads its own id of the payment from the payment whenever a call of its API needs that one; the `Currencies` it can charge in, as ISO 4217 codes in capitals, each charged in its ISO 4217 minor unit; and the credential `Fields`. A field is `Secret` when it is never shown back, `Public` when the reader's browser needs it, as a publishable key, and `Required` when the provider cannot take payments without it. A field is never both secret and public.
   - `StartCheckout` answers the URL the reader is sent to in order to pay, charging `Purchase.Price` in `Purchase.Currency`. The provider carries `CheckoutRequest.Purchase` to the notification that confirms the payment, as Stripe does in the session's metadata, and passes `IdempotencyKey` on when its API accepts one. A provider whose payments take no metadata declares `StoredCheckouts` instead and gives its checkout `CheckoutRequest.CheckoutID`, which the server wrote the purchase down under. When its checkouts may run out before `CheckoutLifetime`, on a clock it sets, it answers `ErrCheckoutExpired` for a `CheckoutID` whose checkout it made before and can no longer be paid, and the server starts the reader's checkout again under a new id.
   - `ParseNotification` verifies a notification against the tenant's credentials, reading the provider's API with them when the payload is not signed or does not carry the total refunded, and answers `PurchaseCompleted` once the money has arrived, with `Purchase.Currency` read from the payment rather than from anything the checkout carried and `Test` set when the payment was made in the provider's test mode, `Refunded` with the total refunded so far on the payment in the currency's minor unit and its upper-case ISO 4217 code, or `Ignored` for anything else. A notification that does not verify answers `ErrInvalidSignature`, and one that verifies but cannot be read `ErrMalformedNotification`. A provider that signs nothing answers `ErrInvalidSignature` for a notification about an object its API does not hold under the credentials; one that declares `StoredCheckouts` answers `PurchaseCompleted` and `CheckoutExpired` with the `CheckoutID` it was given and a `Purchase` holding only the currency of the payment, and `AmountPaid` as the payment took it.
   - `ListTransactions` answers the payments of a period from the provider's records. A provider whose API lists none declares `StoredCheckouts` and reads the payment of each of the `checkouts` it is handed, by its `CheckoutID`, or for a `BrowserCheckout` by the `PaymentID` the server kept as its completion.
   - A provider that sends no notification of a refund implements `paymentprovider.RefundFollower` too, whose `RefundNotification` answers a notification of a payment's refunds that `ParseNotification` reads from the API, answering `ErrRefundPending` while a refund is neither made nor failed.
   - A provider that declares `StoredCheckouts` and sends the notification of a payment no more than once, or documents no retry of it, implements `paymentprovider.CheckoutFollower` too, whose `CheckoutNotification` answers a notification of the payment of the checkout started under a `CheckoutRequest.CheckoutID` that `ParseNotification` reads from the API: `PurchaseCompleted` once it is paid, `CheckoutExpired` once it has closed unpaid, and `Ignored` while it can still be paid. Like a `RefundFollower`, it declares no `SignatureHeader`.
   - A provider whose payments only the reader's browser can create, through the provider's own script on the merchant's page, and whose API answers no page to send the reader to, implements `paymentprovider.BrowserCheckout` too. It declares `StoredCheckouts`, names each payment by an id of its own, and follows no checkouts. Its `StartCheckout` answers `CheckoutRequest.PageURL`, the storefront page at `paymentprovider.BrowserCheckoutPath` that runs its script, and sends nothing to the provider. The page reads what to hand the script through `GetBrowserCheckout`, which `CheckoutScript` answers: the tenant's values of the `Public` fields that configure it, and a JSON payload in the provider's own shape naming the checkout, its amount, currency, and lines, and the `Buyer` — the reader's public id, when they registered, and what they have paid the tenant through any other provider. The page then hands the payment the script authorized to `CompleteBrowserCheckout`, and `ParseNotification` answers the provider's notification of the authorization as `CheckoutAuthorized`, never `PurchaseCompleted`. Either way the server holds the stored checkout and calls `CompleteCheckout`, which reads the payment, answers `ErrPaymentMismatch` having captured nothing when the account does not hold it or its amount, currency, or checkout differs from the stored checkout's, and otherwise captures it, once however often it is called, and answers its `PurchaseCompleted`. The server keeps the payment's id beside the stored checkout, refuses a second payment of a checkout another completed, and hands the id back to `ListTransactions`.
   - A provider whose test mode is a property of the credentials rather than of each payment, as one whose sandbox is a host of its own with keys of its own and whose payments do not say which mode took them, implements `paymentprovider.TestModeByCredentials` too. Its `TestMode` reports the credentials of the test mode, usually from a non-secret field the tenant sets to name the sandbox, and every payment read under them is `PurchaseCompleted.Test` and `Transaction.Test` while none read under any other credentials is.
2. **Register it** in `providers.Registry()`.
3. **Record its fixture.** `<id>test` implements `paymentprovidertest.Fixture`, and a constructor for it is added to the map in `providers/providerstest`. The fixture answers the provider it drives, two sets of credentials that sign differently, and three notifications: a completed checkout, in live or test mode as the suite asks, a refund, and one the purchase flow ignores. To record them, point the sandbox's notifications at a URL you can read (for Stripe, `stripe listen --print-json`), make a test payment, refund it, and save each body the sandbox delivers under `testdata/`, with any personal data in it replaced by placeholders. The fixture writes the values the suite chooses — the checkout id, the payment id, the purchase, and the refunded amount — into the recorded body and signs it with the credentials it is given at the moment the test asks, so a signature that carries a timestamp never goes stale. A provider that reads its API answers from the fixture's fake of the endpoints it calls, which the fixture fills as it hands out each notification, as `payjptest` does. `stripetest` is the worked example. A provider whose refunds can fail, when they are asked for or after it accepted them, implements `paymentprovidertest.FailingRefundFixture`, whose `FailNextRefund` makes the next refund one the API answers as failed and whose `RefundFailed` answers the notification of a refund that failed later; the fixture of one whose API makes a refund or refuses it when it is asked, and never fails one it made, implements neither, as `paidytest` does, and the suites check no failed refund for it. A provider that sends no notification of a refund answers its own `RefundNotification` for the refund and the failed refund, and `paymentprovidertest/readbacktest`, a fake provider that carries, signs, notifies, and lists nothing, is the worked example of that shape. The fixture of a `TestModeByCredentials` implements `paymentprovidertest.TestCredentialsFixture` too, whose `TestCredentials` answer the test mode's credentials: the suite takes every test-mode payment under those and every live one under the others, and `readbacktest.NewFixtureByCredentials` is the worked example. The fixture of a provider whose checkouts may run out before `CheckoutLifetime` implements `paymentprovidertest.ExpiringCheckoutFixture` too, whose `CheckoutRanOut` makes the provider's API hold a checkout the suite started as one that can no longer be paid, with no notification sent for it, as `readbacktest` does. The fixture of a provider whose notifications also report checkouts something else on the tenant's account started, such as a Stripe Payment Link, implements `paymentprovidertest.ForeignCheckoutFixture` too, whose `ForeignCheckoutCompleted` answers the notification of such a checkout, carrying nothing of a purchase, as `stripetest` and `payjptest` do. The fixture of a `BrowserCheckout` implements `paymentprovidertest.BrowserCheckoutFixture`: its `CheckoutCompleted` makes the payment one the script authorized and nobody captured, answering the provider's notification of the authorization, its `PaymentTaken` makes it one already captured, and its `Captures` counts the captures of a payment, as `readbacktest.NewFixtureInBrowser` does.
4. **Run the contract.** `TestEveryRegisteredProviderReadsItsNotifications` in `providers`, part of `pnpm test:server:short`, runs `RunParse` in JPY and in USD, each where the provider declares it: the purchase and the ids come back unchanged, of the purchase only its currency for a provider that declares `StoredCheckouts`, and with the checkout's id as the payment's for one that declares `PaymentsByCheckout`, which the suite names every payment of that provider by, a test-mode checkout is reported as one and a live one is not, both under the fixture's test credentials for a provider whose test mode follows them, which then implements `TestModeByCredentials` exactly when its fixture names them and lists its test-mode payments under those alone, the refund names its payment, its amount, and its currency, the unrelated notification is ignored, and so is a checkout something else on the account started, for a provider whose fixture is a `ForeignCheckoutFixture`, one signed with the other credentials or, for a provider that signs, not signed at all is refused, a provider that follows its refunds reads one it was asked for back through its own notification, a provider that follows its checkouts reads one it started and nobody paid as nothing to record and one paid with no notification sent as its purchase, and refuses one of the other credentials, a provider whose fixture's checkouts run out answers one that has as `ErrCheckoutExpired` when it is started again, a `BrowserCheckout`, which it is exactly when its fixture is a `BrowserCheckoutFixture`, starts its checkout on the page the server names, hands the script the public credentials and a payload naming the checkout and no secret, completes a payment its script authorized as the checkout's purchase and captures it once however often it is completed, and completes and captures nothing for a payment of another amount, currency, checkout, or account, and the declaration requires nothing the fixture's credentials lack. `TestDBEveryRegisteredPaymentProviderPassesTheContract` in `api/publicapi`, part of `pnpm test:server`, runs `Run` for a tenant in each of the same currencies, delivering the same notifications through `ProcessPaymentWebhook` to PostgreSQL: a redelivered checkout creates one purchase, a live checkout opens the episode and counts on the month's royalty statement while a test-mode one, delivered to a tenant that saved the fixture's test credentials, opens it and does not, a refund that arrives first is held and applied, partial refunds close the purchase once their total reaches the price, a forged notification or a checkout naming another tenant creates nothing, and a checkout something else on the account started is acknowledged and creates nothing; for a provider that declares `StoredCheckouts`, each checkout's purchase is written down first, as the server does when it starts one; and for a provider that follows its checkouts, a paid checkout whose notification never arrives is recorded once by reading it back, the notification arriving after it included, while one nobody pays records nothing and is read no more once its lifetime has passed; and for a provider whose checkouts run out, a checkout it answers as expired when the reader starts it again is started under a new id in the same request, which a retry reuses and whose payment opens the episode; and for a `BrowserCheckout`, the checkout the reader starts is read by its page through `GetBrowserCheckout`, with the public credentials and the checkout's success and cancel pages, while one the tenant did not start or one already paid is refused, a checkout completed through `CompleteBrowserCheckout` and through the notification of its authorization, in either order or at once, records one purchase and captures once, and a payment of another amount, currency, or checkout, or a second payment of a paid checkout, records and captures nothing. Both fail, naming the provider, while it has no fixture. `readbacktest` runs `RunParse` in a test of its own, and `Run` in `TestDBEveryRegisteredPaymentProviderPassesTheContract` beside the registered providers, for the fake, for its variant that names its payments by their checkouts (`NewFixtureByCheckout`), for its variant whose test mode is its sandbox's credentials (`NewFixtureByCredentials`), and for its variant whose checkouts run in the reader's browser (`NewFixtureInBrowser`).
5. **Add its console copy.** The payment settings page of `web-admin` lists the provider under its `DisplayName` and labels each field through the switches in `apps/web-admin/app/[tenant_id]/[locale]/(protected)/integrations/payment/_components/payment-provider-fields.tsx`, which name every key statically, so a key in the catalogs alone changes nothing on the page. Add `admin.settings.payment.fields.<id>.<field>`, the field's label, to every catalog in `locales/`, and give `PaymentCredentialName` a `case` for `<id>.<field>` that renders it. Do the same with `admin.settings.payment.field_sources.<id>.<field>`, which says where in the provider's dashboard the value is found, in `PaymentCredentialSource`. A field with no `case` shows the name it is declared under, and nothing about where to find it.
6. **Document its setup** in a section beside [Stripe](#stripe): what a tenant registers with the provider, and how to reach the sandbox from local development.

The settings store, the admin RPCs, the webhook route, and the proxy routes are generic over the declaration, so nothing else changes, in this repository or in a fork.

## Subscription plans

A tenant sells a subscription plan through Stripe alone: `subscriptions` and `subscription_payments` record what it sold under Stripe's ids, so the server takes `*stripe.Provider` rather than any `paymentprovider.Provider` wherever a plan is sold or its subscription is read, recorded, or canceled. A plan (`subscription_plans`) names a recurring Stripe Price, keeps the amount and interval that Price bills, which never change in Stripe, and opens the whole catalog, the series of some labels, or some series (`subscription_plan_targets`). `AdminSubscriptionPlanService` manages them, reading the Price from the tenant's Stripe account whenever a plan is saved with a new one, and `SubscriptionService` in `publira.v1` lists the published ones, starts a checkout, and answers the reader's subscription.

A plan may also name the auto-renewable subscription it is sold as in the tenant's iOS app (`app_store_product_id`) and in its Android app (`google_play_product_id`), each unique within the tenant and entered rather than derived from the Price. A subscription the app buys there is a `subscriptions` row too, with `provider` `app_store` or `google_play` in place of `stripe`, the store's own ID of it in `store_subscription_id` (the App Store's `originalTransactionId`, or the Play purchase token), the product in `store_product_id`, `is_test` for the App Store sandbox and Play license testers, and none of Stripe's columns. Everything that reads `subscriptions` for access, `episode_grants` and the subscriber count among them, reads it whoever bills it, and so does `billed_subscriptions`, the ones someone goes on billing; the reads of Stripe's ids from it pass over a row that names none.

- **Start.** `StartSubscriptionCheckout` starts a Checkout Session in subscription mode for the plan's Price, naming the Stripe customer the reader last subscribed as, if any. The session and the subscription it starts both carry the tenant, the reader, the plan, and the plan's Price in their metadata. A reader who already holds a subscription that is trialing, active, past due, unpaid, or paused, whether Stripe or a store bills it, is refused. Each reader's latest session is kept in `subscription_checkouts`, and the next request, under a lock per reader, reuses it while it is open on the same plan, expires it before starting one on another, and is refused while it has been paid and its subscription has not been recorded as ended, so no reader can pay two sessions side by side. Each start spends the reader's `subscription_checkout` allowance of the platform policy first.
- **Record.** Every notification about a subscription answers `SubscriptionChanged` naming the subscription, and `ProcessPaymentWebhook`, holding a lock per subscription, reads it from Stripe's API with `RetrieveSubscription` and writes what it read into `subscriptions`, keyed by the subscription's id, together with the Price it bills at. Its plan is the one it is already recorded on, or for a subscription not recorded yet the one its checkout named, while it bills at the Price recorded with it or carried in the checkout's metadata; else the plan of the Price it bills at; else that same recorded or checked-out plan. Of two deliveries that overlap, the one that writes last is the one that read last, so a notification that arrives late or twice writes nothing older than what is there. A past-due subscription is recorded as ending `stripe.PastDueGrace` after Stripe created the oldest of its invoices still open.
- **Store.** While the tenant's app purchase route is `store`, the app subscribes through `StartStoreSubscription` and `ConfirmStoreSubscription`. The first spends the reader's `subscription_checkout` allowance, the one a checkout on the site spends, opens a row in `store_subscription_intents` for the plan, and answers its ID and the plan's product in that store, and is refused for a plan that names none there and for a reader who already holds a live subscription; the app sets the ID as the transaction's account token, as for an episode. The second takes the StoreKit 2 signed transaction or the Play purchase token and reads the subscription as the store holds it now — the App Store Server API's Get All Subscription Statuses with its signed transaction and renewal info, or `purchases.subscriptionsv2.get` on the Google Play Developer API — and, under a lock per subscription, records it on the plan its product is sold as. `internal/storesubscription` maps each store's state onto the statuses `subscriptions` stores. The first confirmation of a subscription consumes the intent its account token names, which has to be the caller's and for the product the store bills; a later one, as an app restoring its purchases sends, records what the store reports now on the row already there. A subscription recorded for another reader, or an account token naming another reader's intent, is refused, so a restore moves nothing between accounts. A Play subscription once paid for is acknowledged by `publira worker` (`google_play_subscription_acknowledge`), queued in the transaction that records it, since Google Play refunds one nobody acknowledged within three days. Every confirmation spends the reader's store confirmation allowance, the one `ConfirmStorePurchase` spends.
- **Follow.** A store's notification about a subscription is read as word that it changed, whatever its type: `ProcessAppStoreNotification` for an auto-renewable subscription's transaction, and `ProcessGooglePlayNotification` for a `subscriptionNotification` or the `voidedPurchaseNotification` of a subscription. Under the same lock per subscription a confirmation takes, the server reads the subscription from the store as a confirmation does and records what it reads, so a delivery repeated or out of order writes nothing older than what is recorded, and a renewal, a cancellation, a grace period, a hold, an expiry, and a refund each reach `subscriptions` as the state the store leaves. A subscription the app has not confirmed yet is recorded for the reader whose intent its account token names and consumes it, and one that names none is logged and acknowledged. A change of product moves the row to the plan that sells the new product, and leaves it on its plan, logged, when no plan does; a Play purchase whose `linkedPurchaseToken` leads, through however many replacements, to a subscription already recorded takes that row over, keyed by the new token, rather than recording a second one, unless it is still pending or was canceled before it was paid, in which case the newest paid replacement between the two takes the row over, or, when there is none, the recorded subscription is read and kept as it stands.
- **Manage.** `CreateBillingPortalSession` opens Stripe's customer portal for the reader's customer, configured in the tenant's own Stripe Dashboard, where the reader changes their payment method or cancels. What they change reaches `subscriptions` through the webhook.
- **Close.** Deleting an account — `DeleteMe`, the tenant console's `DeleteReader`, or the Platform Console's `DeleteEndUser` — queues a `subscription_cancel` outbox event for each of its Stripe subscriptions that is trialing, active, past due, unpaid, or paused, in the transaction that deletes it, since a reader with no account can reach no billing portal. `ProcessPaymentWebhook` queues one too for a subscription it records in one of those states with no reader, which is one whose checkout was paid, or recorded, only after the account was gone. The worker reads the subscription from Stripe and cancels it at once with `CancelSubscription`, neither prorating nor refunding the period paid. A failure on Stripe's side is retried like any outbox failure. One only the tenant can put right — payments switched off, credentials missing or refused by Stripe, or a key of an account that holds no such subscription — leaves the event waiting without spending an attempt, so the cancellation is still owed whenever the settings come back. A store subscription is canceled by nobody but the reader, in the store: the deletion leaves it recorded for no one, in the state the store last reported.

## Coins

A tenant may sell coins that its readers buy in advance and spend on its episodes once two switches are on: the platform policy's `tenant_coins_allowed`, and the tenant's own `enabled` in `tenant_coin_config`. `AdminCoinService` manages the tenant's side.

- **Settings.** `tenant_coin_config` holds the switches, what one coin is worth, how long a purchased coin lasts, and the disclosures a prepaid instrument carries.
- **Name.** `tenant_coin_name_translations` holds the word readers see, one row per locale, and `tenant_coin_name_for(tenant_id, locale)` picks the one to show.
- **Packs.** `tenant_coin_packs` holds the coins, bonus coins, and price of each pack.
- **Balances.** `coin_grants` holds each grant of coins to a reader, with the coins of it left unspent and when they expire; a reader's balance is the unspent coins of the grants that have not expired. `coin_transactions` is the reader's history of grants, spends, revocations, and expiries, and `coin_spend_allocations` records which grants each spend drew on and what the coins drawn were worth. `CoinService` answers the settings, the balance, and the history to readers, and `PayEpisodeWithCoins` opens an episode by spending its price in coins from the grants that expire first, recording a purchase under the provider `coins` at what those coins were paid for. A royalty statement and the revenue statistics count that purchase as the sale, and leave the pack's own purchase out. The worker's `ticker.expire_coin_grants` records the coins a grant held when it expired.

## Contact message replies by email

Staff answer a contact message from the console, and the `contact_message_reply_email` outbox handler mails the answer to the reader through the tenant's SMTP settings. Where the reader's reply goes depends on whether the tenant receives inbound email:

- **Not configured.** The answer's `Reply-To` is the answering staff member's account address, so the reply lands in that person's mailbox and Publira never sees it.
- **Configured and ready.** The answer's `Reply-To` is the message's own address on the tenant's inbound domain, `contact+<message public id>@<inbound domain>`. The provider receives the reply there and posts it to `POST /api/v1/webhook/email/<provider>` on `web-storefront`, which forwards the raw body and every header to `ContactService.ProcessInboundEmailWebhook`. The API server matches the mail to its message by that address first and by the Message-IDs its `In-Reply-To` and `References` name second, stores it under the message as a reader entry without the quoted answer, puts the message back among the waiting ones, and queues the `contact_message_staff_email` notice for it when the reply is what reopened the message. The replies stored under one message and under one tenant are bounded by the platform policy's `inbound_email_replies_per_message` and `inbound_email_replies_per_tenant`; a reply past either is acknowledged to the provider and dropped.

Each answer also carries the message's reference (`contact_messages.reference`), the code `SubmitContactMessage` answered the reader with. Staff find the message by it through `AdminContactService.GetContactMessageByReference`. The reply address uses the message's public id instead, so a reader who passes the reference on gives nobody a way to write into the exchange.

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

### Receiving replies on a development machine

No provider has a CLI that forwards to `localhost` the way the Stripe and PAY.JP CLIs do: both deliver from the internet, so the edge needs a public HTTPS URL in front of it. Open a tunnel to `localhost:3080` that rewrites the `Host` header to the seed tenant's domain, which is what `web-storefront` resolves the tenant from:

```bash
cloudflared tunnel --url http://localhost:3080 --http-host-header localhost:3080
# or
ngrok http 3080 --host-header=localhost:3080
```

The console shows the webhook URL on the tenant's own domain, which no provider can reach on a development machine, so register the tunnel's host in its place: `https://inbound:<token>@<tunnel-host>/api/v1/webhook/email/sendgrid` for SendGrid, `https://<tunnel-host>/api/v1/webhook/email/resend` for Resend, a Route forwarding to `https://<tunnel-host>/api/v1/webhook/email/mailgun/json` for Mailgun, and an SNS subscription to `https://inbound:<token>@<tunnel-host>/api/v1/webhook/email/ses` for Amazon SES; SNS posts its confirmation as soon as the subscription is created, so save the provider first, and choose **Request confirmation** on the subscription in SNS if it stays pending. The inbound domain still has to be a real one whose MX records you control, such as `reply-dev.<a domain you own>`, pointed at `mx.sendgrid.net` with priority 10, at `inbound-smtp.<region>.amazonaws.com`, or at the MX records Resend or Mailgun shows for it.

The raw MIME provider needs neither a tunnel nor an account anywhere: post a mail to the edge on the development machine yourself. Save the provider with any inbound domain, such as `reply.localhost`, and a token of your choice, answer a contact message from the console, and post a reply to it:

```bash
cat > reply.eml <<'MAIL'
From: Reader <reader@example.net>
To: contact+<message public id>@reply.localhost
Subject: Re: About my purchase
Content-Type: text/plain; charset=UTF-8

It opens now, thank you.
MAIL

curl --fail --user inbound:<token> \
  --header 'Content-Type: message/rfc822' \
  --header 'X-Envelope-To: contact+<message public id>@reply.localhost' \
  --data-binary @reply.eml \
  http://localhost:3080/api/v1/webhook/email/mime
```

### Adding an inbound provider

The layout follows `internal/paymentprovider`: implement `inboundprovider.Provider` in `internal/inboundprovider/<id>`, register it in `providers.Registry()`, and add a fixture implementing `inboundprovidertest.Fixture` in `<id>/<id>test` to the map in `providers/providerstest`. `TestEveryRegisteredProviderReadsItsWebhook` in `providers` runs `RunParse` against the fixture, and `TestDBEveryRegisteredInboundProviderStoresAReply` in `api/publicapi` delivers its requests through `ProcessInboundEmailWebhook` to PostgreSQL; both fail, naming the provider, while it has no fixture.

The **Email** page lists the provider under its `DisplayName` and labels each field through the switches in `apps/web-admin/app/[tenant_id]/[locale]/(protected)/integrations/email/_components/tenant-inbound-email-settings-form.tsx`, which name every key statically, as the payment form's do. Add `admin.settings.inbound_email.fields.<id>.<field>`, the field's label, and `admin.settings.inbound_email.field_sources.<id>.<field>`, which says where the value comes from, to every catalog in `locales/`, and give `InboundEmailCredentialName` and `InboundEmailCredentialSource` each a `case` for `<id>.<field>` that renders its key. A field with no `case` shows the name it is declared under, and nothing about where to find it.

Document its setup in a section beside [SendGrid Inbound Parse](#sendgrid-inbound-parse), including how to reach it from a development machine. A service that can post the whole mail to a URL needs no package of its own: [Raw MIME over HTTPS](#raw-mime-over-https) already reads it.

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

## Image delivery (Manael)

After checking permissions, the image routes of `publira server` convert JPEG/PNG/GIF to WebP or AVIF with [Manael](https://github.com/manaelproxy/manael) and resize them with `w` / `h` / `q`. A resize never goes past the original's own size: whatever `fit` a request names, it is converted as `scale-down`, and a `w` or `h` above 16383, the longest side WebP encodes, is answered 400 without the original being read. At most one conversion per available CPU (`GOMAXPROCS`) runs at once in this process, and a request beyond them waits for one to finish. The converted result is kept in an intermediate cache, so the same `Accept` and query does not hit S3 or run the conversion again.

For episode body images on a tenant site, the cached converted plaintext is never returned as-is: the server encrypts it just before the response, bound to a JWT and its `sub`. An encrypted response has `Content-Type: application/octet-stream`, and the following headers are the decryption contract. Non-body public images — the tenant icon, logo, sign-in image, and brand marks, eye catches, creator images — and every response on a console host remain ordinary image responses, because the console renders bodies with an `<img>` that cannot decrypt.

The preview of a withheld body, `GET /images/episodes/{media_id}/preview`, is not a body image in this sense and is never encrypted: it is a JPEG rendered from the page's smallest stored rendition, by `imageproc.BuildEpisodePreview` or by the [image processing service](#converting-through-the-image-processing-service), the same bytes for every reader, cached under a key of its own and served `public`. It answers for the episode's opening pages (`imageproc.EpisodePreviewPageCount`) once the episode is published, applies neither the price nor the tenant's age rule, and ignores `w` / `h` / `fit` / `q` and `Accept`.

| Header | Value / meaning |
| --- | --- |
| `X-Publira-Image-Encryption` | `xor-hmac-sha256-v1` |
| `X-Publira-Image-Content-Type` | The MIME type after decryption (`image/webp` / `image/avif`, and so on) |
| `X-Publira-Image-Key-Id` | An opaque identifier for the converted rendition |

A tenant's image host answers as its storefront, but on an origin other than the storefront's pages, so every response there also carries `Access-Control-Allow-Origin` naming the storefront's origin and `Access-Control-Expose-Headers` naming the three headers above, which a cross-origin `fetch()` cannot read otherwise. The storefront's own domain and the console host carry neither.

`xor-hmac-sha256-v1` takes the JWT string as the HMAC key, computes HMAC-SHA-256 over `"publira:image:xor-hmac-sha256:v1\\0" + sub + "\\0" + key-id`, and uses that output as the HMAC key. It then XORs the body with a 32-byte stream produced by HMAC-SHA-256 over the 8-byte big-endian block number. The client performs the same steps with the `t` in the URL (or the Bearer JWT it sent), the JWT's `sub`, and the headers above.

Which JWT a body is bound to depends on which rule let the request through:

| Body | Bound to | `Cache-Control` |
| --- | --- | --- |
| Unlocked by a grant — a purchase, a ticket, a credit on the episode, or a staff role in the tenant — or a preview page, below, on a series the tenant's age rule covers | The credential the request carried — the `Authorization` bearer, or the reader's media token on the URL — and its `sub` | `private, max-age=60` |
| Free (`price = 0`), or a preview page: one of the first `episode_listings.preview_page_count` pages of a priced episode | The episode's rotating media token (see [`internal/auth`](internal/auth/doc.go)) and its synthetic `sub` | `public, max-age=3600` |

- `PUBLIRA_REDIS_URL`: Redis for the conversion cache. Unset / `disabled` / `off` / `false` means in-process memory only. A `redis://` URL carrying a password stops the process at startup, because that scheme has no TLS: use `rediss://`
- `PUBLIRA_IMAGE_CACHE_TTL`: TTL of the conversion cache (a Go duration above zero or a whole number of seconds of at least 1; default `1h` when unset, and any other value stops `publira server` at startup)

Building requires libvips. For the details, see [cmd/publira/README.md](cmd/publira/README.md).

### Converting through the image processing service

`PUBLIRA_IMAGE_PROCESSOR_URL` is the address of the [image processing service](../crates/image-processor/README.md#the-service), such as `http://image-processor:8090`. With it, a miss of the conversion cache reads the original from the object store and has the service convert it, and nothing on this path goes through Manael. A miss for an episode preview has the service render it in the same way, and an uploaded image, whether an episode page, an eye catch, or an icon, has [its renditions made there](#the-renditions-of-an-upload). Unset, images are converted through Manael, and previews and renditions made by `imageproc`, in this process. A value that is not an absolute `http` or `https` URL, or that carries credentials, a query, or a fragment, stops `publira server` at startup.

Everything else about delivery stays in `publira server` and is the same on both paths: who may read an image, the formats, `w` / `h` / `q`, the cache, and the encryption. The two make different bytes of one image, so each keeps cache entries of its own.

A request takes at most 30 seconds to wait for a place, read the original, and convert it. At most 16 requests do so at once. An original and a rendition are each up to 20 MiB, and held twice while they are sent and received. The caller's trace context is sent with the conversion.

No failure is kept in the conversion cache. What the reader gets:

| Failure | Answer | `Cache-Control` |
| --- | --- | --- |
| The service is unreachable, overloaded, stopping, or too slow, or fails | The original as it is stored | `no-store`, since the next request may be converted |
| The service refuses the image: malformed, in a format or with a feature it does not take, or with a side, a pixel count, or a rendition past a limit | The original as it is stored | The route's own |
| None of the 16 places is free in time | `503` | `no-store` |
| The original is over 20 MiB, or cannot be read | `500` | `no-store` |
| The object is missing, or no object store is configured | `404`, `503` | `no-store` |
| The reader hangs up | Nothing; the conversion is stopped |  |

An animated GIF or PNG is not a failure: it is delivered as it is stored, and cached.

An episode preview is never answered with the page as it is stored, which its reader may not be allowed to open. Where the table names the original, a preview is answered `503` when the service is unreachable, overloaded, stopping, or too slow, or fails, and `500` when it refuses the page, both `no-store`.

#### The renditions of an upload

An image is stored in the same sizes and formats whichever process makes them, and the images can differ as [Differences from what an upload is stored as today](../crates/image-processor/README.md#differences-from-what-an-upload-is-stored-as-today) lists. Every upload is stored under object keys of its own, so what is stored or cached of an image made one way is never answered for an image made the other way. `publira server` keeps deciding who may upload, which aspects and sizes are made and what an upload has to measure (`imageproc.Plan`), and stores the renditions.

An episode page takes one request to the service. Every other image, meaning an eye catch, a campaign banner, an icon, a logo, a brand mark, or a sign-in image, takes two: one that reads its format and size, which `publira server` checks and plans the renditions from, and one that makes them. A request may take 30 seconds. An upload of episode pages sends them one after another, and one process has at most 4 pages with the service at once, whatever number of uploads they are from. The admin API and the public API each have at most 4 requests about other images with it beside those. The others wait.

| Failure | Answer |
| --- | --- |
| The image is malformed, in a format or with a feature the service does not take, or past a limit | `invalid_argument`, naming the page or the field |
| The service cannot be reached, is overloaded, or is stopping | The request is sent again, for about 15 seconds for an episode page and about 4 for any other image, and then `internal` |
| The service fails, is too slow, or is lost while it holds the image | `internal` |

The pages an upload stored before the one that failed stay stored. A failure on any other image stores nothing, and the image it was to replace stays. Nothing falls back to `imageproc`.

## Platform Console URL

- `PUBLIRA_PLATFORM_APP_URL`
  - The base URL of the Platform Console that the worker builds the password reset and email change confirmation links from
  - Example: `https://platform.example.com`
  - Read once when the worker starts, where the `outbox` queue is hosted. A value that is not an absolute `http` or `https` URL stops it at startup
  - When unset, `http://platform.localhost:3080` is used for local development, and the worker logs a warning at startup saying so

## Internal URLs for Next.js revalidation

With `PUBLIRA_REVALIDATE_TOKEN` set, a write records the cache tags it leaves stale as a `next_cache_revalidation` outbox event, and the tags are sent to the internal Route Handler `POST /api/v1/revalidate` in each Next.js app — by `publira server` as soon as the write commits, and by `publira worker` for whatever that attempt did not finish. The tags go to every app whose URL is set, and an app without one is not a destination, so a deployment that runs no Platform Console leaves `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` unset. The token has to be at least 32 bytes, as `openssl rand -hex 32` makes it. Both processes log their destinations at startup, and refuse to start when the token is shorter, when it is set with none of the three URLs, or with one that is not an absolute URL.

- `PUBLIRA_WEB_STOREFRONT_INTERNAL_URL` (for example `http://web-storefront:3000`)
- `PUBLIRA_WEB_ADMIN_INTERNAL_URL` (for example `http://web-admin:4000`)
- `PUBLIRA_WEB_PLATFORM_INTERNAL_URL` (for example `http://web-platform:4100`)

These are URLs reachable inside the private network, not the public ones meant for browsers, and each names the app itself: a redirect from one is not followed and counts as a failed delivery. The URL a payment provider returns the browser to is built from the tenant's `domain` on the scheme in `PUBLIRA_TENANT_URL_SCHEME`, not from any of them.

## Console service credentials

Each console has a secret of its own that `publira server` shares with it, sent as `Authorization: Bearer <token>`, so that the console can read data every one of its operators sees alike without an operator's session and cache the answer for all of them: `PUBLIRA_WEB_SERVICE_TOKEN`, the web service credential, is web-admin's and is recognized on the admin API alone, and `PUBLIRA_PLATFORM_SERVICE_TOKEN`, the platform service credential, is web-platform's and is recognized on the platform API alone. They are separate so that the tenant console's credential never reaches the platform API's reads, which span every tenant and carry the operators' and readers' email addresses. Each has to be at least 32 bytes, as `openssl rand -base64 32` makes it, and `publira server` refuses to start on a shorter one, naming the variable. An unset one is not recognized, and its API accepts operator sessions alone. The two set to one value are accepted, so that an install can move them apart a process at a time, and `publira server` logs a warning at startup while they are.

On the admin API the web service credential runs as a service principal of the tenant the request names, with no user and no role. It is admitted only to the reads in `serviceProcedures` in [`api/adminapi/service_principal.go`](api/adminapi/service_principal.go), and any other RPC answers `permission_denied`. Every one of them answers the same to each operator of the tenant: they cover the tenant's catalog, unpublished series and episodes included, and its dashboard, and none of them writes, depends on the caller's role, or answers a credential that belongs to one user. The credential is not bound to a tenant, so whoever holds it can make these reads on any of them.

On the platform API the platform service credential runs as a service principal with no operator and no platform role. It is admitted only to the reads in `serviceProcedures` in [`api/platformapi/service_principal.go`](api/platformapi/service_principal.go), and any other RPC behind the platform session answers `permission_denied`. Every one of them answers the same to each operator: they cover the tenants with their members and invitations, the platform's settings and policies, the dashboard, the operators, and the end users, and none of them writes, answers what belongs to one operator, or carries a stored secret. The email, storage, and search settings answer only whether their secret is set.

`PlatformSetupService/CreateInitialUser`, which creates the first operator with the `platform_super_admin` role while the platform has none, takes the platform service credential as well, and is refused with `unauthenticated` to any caller without it. An install whose first operator has not been created yet, or that runs no Platform Console at all, would otherwise hand the platform to whoever reaches `publira server` first: the edge answers the Platform Console's API itself, but a caller on the private network, or an edge that forwards that API after all, reaches it. The Platform Console's setup screen sends it from its server. `CheckSetupStatus` stays open, since the setup screen asks it before anyone has signed in, and the screens a visitor reaches without signing in read the saved display language and Help link policy from it.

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

The engine keeps one catalog index for each locale a reader can search in (`locale.Supported`), behind the saved alias with the locale appended in lowercase — `publira-catalog-ja`, `publira-catalog-zh-hans` — and each holds every tenant's series, creators, and labels. A series document in a locale's index carries the title and the synopsis `series_translation_for` picks for that locale, so a series with no translation in it is found by the one shown in its place, and a title order sorts by that title; a creator's or a label's document is the same in every index. `SearchPublishedSeries` searches the index of the request's `locale`, and `SearchPublishedCreators` and `SearchPublishedLabels`, which take none, the index of the tenant's default locale. On `sql` the scans match the same translation. Every index is built from the saved analysis, or from its locale's own (see [Text analysis](#text-analysis)).

A save does not move the search onto an index nobody has built. The row keeps the saved configuration and the one the search answers from side by side:

- `sql`, or the engine, URL, alias, and analysis of every locale the search already answers from with other credentials, is answered from at once.
- Any other target, or another analysis on the same one, is built by the worker's `maintenance.build_search_index` job, and so is the target the search answers from when its indices were built for other locales than the server searches in, which the row records as `serving_locales`, or, for a locale built from the default analysis, from another default than the server ships, whose version the row records as `serving_default_analysis_version` (`opensearchbackend.DefaultAnalysisVersion`): a release that adds a locale or changes the default, and an install still on the single index from before the catalog was indexed per locale, get their indices this way with nothing saved. The job looks for a build every 30 seconds and fills the indices from the database, and the search moves onto them once they hold the catalog. Until then `publira server` keeps answering from the previous indices, and the worker writes every `catalog_index_sync` event into both targets, or into the serving aliases alone when the build fills new indices behind the same aliases and writes every tenant again once they have moved. A build for other locales counts as a target of its own here, since it fills indices behind aliases the search does not read yet. The single index of an install that predates per-locale indices is left behind the saved alias itself once the search has moved off it, and nothing reads or writes it after that.
- A build that fails is recorded on the row and reported by `GetPlatformSearchSettings` and `publiractl search show`; the search stays where it was, and the job tries again on its next pass.

`publira server` and `publira worker` reread the row within 30 seconds, so a save reaches them without a restart. Every write to a series, a creator, or a label, and every write to an episode or a free window that changes what its series is narrowed or sorted by, queues a `catalog_index_sync` outbox event in its own transaction; so do the ticker jobs when a free window opens or closes and when a scheduled episode is published. A save that changes a tenant's locales queues one naming the whole tenant, since the translation a series falls back to in a locale it has none in moves with the default locale and with the locales the tenant offers. The worker rewrites the named row's document from the database, or replaces it with a tombstone no search finds when the row is published nowhere, and once a search can find that write it records a `next_cache_revalidation` for the cache tag web-storefront holds the searches of that kind under; on `sql` with no build due it marks those events done as it claims them. `publiractl search reindex` rebuilds the index on the saved engine, for a mapping a release changed or an index that was lost; see [publiractl](cmd/publiractl/README.md#search).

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

Every credential the install stores is sealed at rest with AES-GCM under these keys: the payment, mail, object store, search engine, push, and sign-in credentials the platform and the tenants configure, the two-step verification secrets, the signing secret of every webhook endpoint, and the rest that [Rotating the secret encryption keys](../docs/en/3-operations/12-security/1-rotating-secrets.md#3-seal-the-stored-values-again) lists. A process given no keys still starts, but it can neither seal such a value nor open one already stored, so saving a credential from either console fails and every feature that uses a stored one stops. Set both of the following on `publira server`, `publira worker`, and `publiractl`:

- `PUBLIRA_SECRET_ENCRYPTION_KEYS`
  - Format: `key-id-1:base64key,key-id-2:base64key`
  - `base64key` is a 16/24/32-byte AES key encoded in Base64, standard or URL-safe, with or without padding
  - Each key-id appears once; a process refuses to start on a key-id given twice
  - An error about a malformed entry names it by its position in the list and quotes no key
- `PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID`
  - Names a key-id contained in `PUBLIRA_SECRET_ENCRYPTION_KEYS`
  - New encryptions use this key-id

A sealed value names its envelope's version and the key that sealed it (`enc:<version>:<key-id>:…`), so any key in the set opens it. A `v2` envelope is also bound to what it is stored for, the tenant it belongs to and the column it was sealed for (`secretcrypto.Binding`), and opens for nothing else; a `v1` envelope is bound to nothing. Every value is opened for its binding and sealed as `v2`; a `v1` envelope is what releases before `v0.9.1` stored, and only `publiractl db reseal` opens one, to seal it again for the row it finds it in. Everything else refuses it with `secretcrypto.ErrUnboundRefused`. A value in no envelope still opens until `db reseal` records in `secret_seal_state` that the install stores none; every process refuses one from then on. A value saved again with the same plaintext is sealed again under the primary key when it is in a `v1` envelope or names another key (`secretupdate.KeepIfSame`). `publiractl db reseal` seals every such stored value again, and any value stored in no envelope, without anyone saving it, which is what lets a rotation remove the old key and what binds the values stored before. Rotating a key is an operator procedure: [Rotating the secret encryption keys](../docs/en/3-operations/12-security/1-rotating-secrets.md#rotating-the-secret-encryption-keys).

Notes:

- Never log a key or a plaintext
- On an encryption or decryption failure, do not continue — treat it as a failure

## Authentication (JWT access tokens)

The API issues **HS256 JWT access tokens** from an email address and a password (`Login` / `Logout`), from an Apple, Google, or Microsoft ID token (`LoginWithIdToken`), or, on the storefront, from a passkey alone (`BeginPasskeyLogin` / `FinishPasskeyLogin`).  
Browser cookies are managed on the Next.js side as JWE with `jose`, and only `Authorization: Bearer <token>` is sent to the API.

| Item | Value |
| --- | --- |
| Environment variable | `PUBLIRA_AUTH_JWT_SECRET` (**required** for `publira server` and for `publira worker` when it hosts the `outbox` queue. If the key is unset or shorter than 32 bytes, the process fails to start. The worker uses the server's key to sign notification mail unsubscribe URLs. Whoever holds it can sign a token with any `sub` and audience and call every API and the image routes, so issue one per environment, for example with `openssl rand -base64 32`) |
| TTL | 24h |
| Audience | `public` / `admin` / `platform` / `media` / `admin-media` / `public-mfa-verify` / `admin-mfa-verify` / `admin-mfa-enroll` / `platform-mfa-verify` / `platform-mfa-enroll` / `admin-step-up` / `platform-step-up` (each console's `Reauthenticate`, sent as `Publira-Step-Up` beside the session it was issued on and living 15 minutes) / `email-unsubscribe` (the token of a notification mail's one-click unsubscribe URL, which `NotificationService.UnsubscribeNotificationEmail` takes without a session and which lives a year) |
| Revocation | `users.credentials_version` / `platform_users.credentials_version` (incremented on a password change and the like) ends every session of an account; `Logout` ends the one session it is called with, recording the token's `jti` in `user_signed_out_sessions` / `platform_user_signed_out_sessions` until the token expires |
| Next cookie | `PUBLIRA_AUTH_SECRET` (**required**, at least 32 bytes. It is for JWE and is separate from the API's JWT secret. There is no fallback: if it is unset or too short, an exception is raised) / cookie names such as `__Host-publira_web_storefront_auth` |

### Sign in with Apple, Google, and Microsoft

Each tenant enables the providers its readers may sign in with through the Admin API's `TenantSettingsService.UpdateTenantSignInSettings`: for Google, the OAuth client IDs of its web application and its iOS app; for Apple, the Services ID the storefront signs in with, and the team, key ID, and `.p8` key of a Sign in with Apple key; for Microsoft, the application (client) ID of an app registration, which the site and the app share, and optionally its client secret, which verifying an ID token does not take. The iOS app signs in with the bundle identifier of the tenant's iOS app association. The key and the client secret are sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS` before they are stored, and no RPC returns either. `TenantService.GetTenant` answers the providers that are ready and their public client IDs.

`AuthService.LoginWithIdToken` verifies the token against the provider's published keys (`https://appleid.apple.com/auth/keys`, `https://www.googleapis.com/oauth2/v3/certs`, `https://login.microsoftonline.com/common/discovery/v2.0/keys`), refuses a nonce it has accepted before, and finds the reader by the linked provider account, by the address the provider vouches for, or creates one. While the tenant has closed sign-up through `TenantSettingsService.UpdateTenantSignUpSettings`, a sign-in that would create an account is refused, as `CreateUser` is, with `failed_precondition` and the reason `SIGN_UP_CLOSED`; a sign-in to an account that exists, whether through its link or its address, still succeeds. `LinkIdentity` links a provider account to the signed-in reader from a fresh ID token checked the same way, whatever address it carries, so a reader whose provider hides or differs from the account's address can still sign in to that account with it. `ListMyIdentities` and `UnlinkIdentity` manage the links; an account without a password or a passkey keeps its last one, and an account without a password confirms `DeleteMe` and `RequestEmailChange` with a fresh ID token or a passkey assertion instead.

A Microsoft token may come from a work or school account of any directory or from a personal account. Its issuer has to be the directory its `tid` names, and the key that signed it has to be published for that issuer. The account is stored as `tid:oid`, since the token's `sub` is another one for each app registration. An administrator of a directory can write any address into an account, so an address counts as vouched for only where the token carries `xms_edov`, an optional claim the app registration has to ask for. Without it, a first sign-in is refused with `failed_precondition`, and a reader who has an account links Microsoft to it through `LinkIdentity`.

An Apple sign-in or link may carry its authorization code. `publira worker` exchanges it at `https://appleid.apple.com/auth/token` for a refresh token the link keeps, sealed, and revokes that token at `https://appleid.apple.com/auth/revoke` when the link or the account is deleted (`apple_sign_in_code_exchange` / `apple_sign_in_token_revoke` outbox events).

### Sign in to the tenant console with Google and Microsoft

A tenant's staff sign in with the Google and Microsoft clients its readers do, or with clients of the console's own, which an Administrator registers with `TenantSettingsService.UpdateTenantConsoleSignInSettings`: a Google OAuth client ID, and the application (client) ID of a Microsoft app registration with the directory (tenant) ID it belongs to. A console-only client replaces the readers' one of the same provider, whose tokens the console then refuses. Each may carry its client secret, sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS`, which verifying an ID token does not take. Whether the Google client is **Internal**, and so admits the accounts of one Google Workspace alone, is set at Google.

| Item | Value |
| --- | --- |
| Providers | `AdminAuthService.ListSignInProviders` answers the public IDs of the client in use for each provider. Of the readers' Google clients, only the web one is used |
| Sign-in | `AdminAuthService.LoginWithIdToken` verifies the token as the storefront's does, against the client in use, and signs in the active member of staff whose account the provider account is linked to for the console, by an invitation or by `LinkIdentity`. It never looks an account up by address and never creates one: every other account is `failed_precondition` with the reason `IDENTITY_NOT_LINKED`. With a console-only Microsoft client, a token whose `tid` is not the registered directory is `unauthenticated` |
| Second factor | Not asked for: the provider's own applies. The platform's requirement of two-step verification for Administrators keeps applying to the password sign-in |
| Invitation | `AcceptTenantAdminInvitation` takes a fresh ID token in place of a name and a password, and links the provider account to the account the invitation lands on. An account created that way has no password. An existing account that holds a second factor is refused with `LINK_IDENTITY_AFTER_SIGN_IN`, since the invitation does not ask for the factor; its owner accepts without a token and links the account from the console. Taking over an account whose credentials nobody had proven also removes the provider accounts and the site passkeys it held |
| Password sign-in | On unless a Tenant admin turns it off with `password_sign_in_disabled` of `UpdateTenantConsoleSignInSettings`, which takes a client the console can use, the readers' included: turning it off with none, and taking the last one away while it is off through that RPC or `UpdateTenantSignInSettings`, are `failed_precondition` with the reason `SIGN_IN_CLIENT_REQUIRED`. While it is off, `Login` and a second-factor challenge it answered before are `failed_precondition` with the reason `PASSWORD_SIGN_IN_DISABLED`, and so is accepting an invitation without a provider account for an account none signs in to the console. Inviting such an account mails it an invitation instead of giving it the role at once, so that it can link one. The site's sign-in does not change, sessions carry on, and a password still confirms a change on one. `publiractl tenant enable-password-sign-in` turns it back on |
| Linking | `LinkIdentity` links a provider account from a session, for what signing in again would take: the password, with a second factor where the account holds one, or a fresh ID token of an account linked for the console already. A provider account linked on the site signs in to the console only once it is linked here as well (`user_identities.console_linked_at`), because the site takes a session alone. `ListMyIdentities` answers both kinds |
| Re-authentication | `Reauthenticate` takes a fresh ID token of an account linked for the console in place of a password or a second factor |

### Sign in to the Platform Console with Google and Microsoft

Operators sign in through clients of the platform's own, which a Super admin registers with `PlatformSignInSettingsService.UpdatePlatformSignInSettings`: a Google OAuth client ID, and the application (client) ID of a Microsoft app registration with the directory (tenant) ID it belongs to. Each may carry its client secret, sealed with `PUBLIRA_SECRET_ENCRYPTION_KEYS`, which verifying an ID token does not take. A provider is offered while its client is registered, and `PlatformAuthService.ListSignInProviders` answers the public IDs. Whether the Google client is **Internal**, and so admits the accounts of one Google Workspace alone, is set at Google.

| Item | Value |
| --- | --- |
| Sign-in | `PlatformAuthService.LoginWithIdToken` verifies the token as the storefront's does, against the platform's client, and signs in the active operator with a role whose account the provider account is linked to. It never looks an operator up by address and never creates one: every other account is `failed_precondition` with the reason `IDENTITY_NOT_LINKED`. A Microsoft token whose `tid` is not the registered directory is `unauthenticated` |
| Second factor | Not asked for: the provider's own applies. The platform's requirement of two-step verification keeps applying to the password sign-in |
| Setup of a new operator | `CreateOperator` creates an account with neither a password nor a linked provider. The link mailed to it either sets a password (`ConfirmPasswordReset`) or links a provider account (`SetUpSignInWithIdToken`), and `VerifyPasswordResetToken` answers with `accepts_id_token` whether the second is open |
| Links | `ListMyIdentities`, `LinkIdentity`, and `UnlinkIdentity`, one account of each provider. The last two ask for the operator's password, a code from their authenticator, or a fresh ID token of a linked account. An operator without a password keeps their last link |
| Re-authentication | `Reauthenticate` takes a fresh ID token of a linked account in place of a password or a code |
| Password sign-in | On unless a Super admin turns it off with `password_sign_in_disabled` of `UpdatePlatformSignInSettings`, which takes a registered client: turning it off with none, and removing the last one while it is off, are `failed_precondition` with the reason `SIGN_IN_CLIENT_REQUIRED`. While it is off, `Login` and a second-factor challenge it answered before are `failed_precondition` with the reason `PASSWORD_SIGN_IN_DISABLED`, the link mailed to a new operator takes a provider account alone, and an operator keeps their last link. Sessions carry on, and a password still confirms a change on one. `publiractl operator enable-password-sign-in` turns it back on |

### Passkeys on the storefront

A signed-in reader registers passkeys (WebAuthn) with `BeginPasskeyRegistration` / `FinishPasskeyRegistration` and manages them with `ListMyPasskeys` / `RenamePasskey` / `DeletePasskey`; `ListMyIdentities` reports `has_passkey`. The library (`internal/tenantwebauthn`), the ceremony storage (`user_webauthn_ceremonies`), and the stored credential (`user_webauthn_credentials`) are the console's.

| Item | Value |
| --- | --- |
| Relying party | The storefront's own host as the RP ID and its origin as the only one accepted, derived from the tenant row. Credentials and ceremonies carry `relying_party` (`site` or `admin_console`), so a console passkey never signs a reader in, and a storefront passkey is never a console factor, even where the two hosts share a hostname |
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

The platform console's own tables (`platform_*`) sit outside that split. They carry no row-level security — the console spans tenants, so a tenant isolation policy would have nothing to isolate on — which leaves the grant as the only control over the operators' password hashes and the platform SMTP credentials. The baseline seed therefore revokes every privilege on the whole `platform_` prefix from `publira_public`, `publira_admin`, `publira_content_stats`, and `publira_outbox`; matching the prefix rather than a list is what covers a table a later migration adds, since the blanket grants of the next seed run would otherwise grant it to all of them. `publira_platform` keeps them, `publira_public` is granted back read on the platform policy, on the columns of the Web Push settings that publish the public key, on the platform's default currency, and on the object store and the search engine, which the storefront's images, the readers' icon uploads, and the public API's search are read with, `publira_admin` read on the platform policy, the default currency, the retention defaults, and the object store, and on `from_address` alone of the platform SMTP settings, which is the address a tenant on the platform's mail is sent from, `publira_outbox` is granted back read on the six its mail and push paths need and on `platform_search_config`, which names the engines its catalog index handler writes to, and write on `platform_user_password_reset_tokens`, where it issues the console's reset links, `publira_content_stats` is granted back read on the retention defaults, the object store, the search engine, and the default currency a royalty statement is closed in, write on the columns of the search engine a build moves, and, for the erasure of a deleted tenant, which records its end where the request was recorded, insert on the platform audit log and read on the columns that name who filed an entry, read and insert on the platform notifications, and read on the columns of the operators and their roles that say which operators there are, and `publira_ticker` — which the revoke does not name, holding no blanket grant to take away — reaches only the four its own per-table list gives it. `TestPlatformTablesAreOutOfReachOfTheTenantRoles` and its neighbours in `internal/db` read the prefix out of the catalog, so the day a tenth `platform_` table lands they assert on it too.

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
