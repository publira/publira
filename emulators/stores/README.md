# @publira/emulators-stores

Stands in for the App Store and Google Play: what each store signs or answers for a purchase made in the app, the calls publira server and the worker make to confirm one, and the notifications each store sends a tenant's storefront. The two are one process, because a tenant sells through both at once and they share the signing and the keys below.

| Call | Does |
| --- | --- |
| `POST /app-store/keys` | Issues an App Store Connect API key |
| `POST /app-store/transactions` | Answers the signed transaction StoreKit hands the app once a reader paid |
| `POST /app-store/notifications` | Delivers a signed App Store Server Notification to the URL the request names; `REFUND` revokes the transaction |
| `GET /inApps/v1/transactions/:id` | The App Store Server API |
| `POST /google-play/service-accounts` | Issues the key file of a service account invited to an app |
| `POST /google-play/purchases` | Answers the token of a purchase |
| `POST /google-play/notifications` | Delivers the notification of a voided purchase, as an authenticated Pub/Sub push |
| `GET /google-play/certs` | The key set the push's token is signed with |
| `POST /token`, `/androidpublisher/v3/…` | Google's token endpoint and the Google Play Developer API |

## Keys

`ensure_store_keys` in [`e2e/scripts/lib.sh`](../../e2e/scripts/lib.sh) writes a certificate chain of the shape Apple signs with, and the RSA key of the push's token. publira server and the worker trust the chain's root in place of Apple's through `PUBLIRA_APP_STORE_ROOT_CERT_FILE`, so what the emulator signs verifies as the App Store's. The server, the worker, and the emulator each run it as they start, since the server and the worker read the root then even on a stack without this emulator. Everything but these keys is kept in memory.

## Variables

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_E2E_STORES_PORT` | The port to listen on; `8920` in the E2E stack |
| `PUBLIRA_E2E_STORES_DIR` | The directory `ensure_store_keys` keeps the keys in |

publira server and the worker call it in place of the stores through `PUBLIRA_APP_STORE_API_URL`, `PUBLIRA_GOOGLE_PLAY_API_URL`, `PUBLIRA_GOOGLE_PLAY_TOKEN_URL`, and `PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL`. Specs call it through `e2e/src/stores.ts`.

## Running it on its own

From the repository root:

```bash
bash -c 'source e2e/scripts/lib.sh && ensure_store_keys && pnpm --filter @publira/emulators-stores start'
```

`lib.sh` sets both variables, and keeps the keys under `e2e/.run/`.
