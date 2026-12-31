# @publira/app-store-emulator

Stands in for the App Store: what it signs of a purchase made in the app, the calls publira server and the worker make to confirm one, and the notifications it sends a tenant's storefront.

| Call | Does |
| --- | --- |
| `POST /keys` | Issues an App Store Connect API key |
| `POST /transactions` | Answers the signed transaction StoreKit hands the app once a reader paid |
| `POST /notifications` | Delivers a signed App Store Server Notification to the URL the request names; `REFUND` revokes the transaction |
| `GET /inApps/v1/transactions/:id` | The App Store Server API |

## The certificate chain

`ensure_app_store_chain` in [`e2e/scripts/lib.sh`](../../e2e/scripts/lib.sh) writes a certificate chain of the shape Apple signs with. publira server and the worker trust its root in place of Apple's through `PUBLIRA_APP_STORE_ROOT_CERT_FILE`, so what the emulator signs verifies as the App Store's. The server, the worker, and the emulator each run it as they start, since the server and the worker read the root then even on a stack without this emulator. Everything but the chain is kept in memory.

## Variables

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_E2E_APP_STORE_PORT` | The port to listen on; `8920` in the E2E stack |
| `PUBLIRA_E2E_APP_STORE_DIR` | The directory `ensure_app_store_chain` keeps the chain in |

publira server and the worker call it in place of the App Store through `PUBLIRA_APP_STORE_API_URL`. Specs call it through `e2e/src/app-store.ts`.

## Running it on its own

From the repository root:

```bash
bash -c 'source e2e/scripts/lib.sh && ensure_app_store_chain && pnpm --filter @publira/app-store-emulator start'
```

`lib.sh` sets both variables, and keeps the chain under `e2e/.run/`.
