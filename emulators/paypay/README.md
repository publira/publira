# @publira/emulators-paypay

Stands in for PayPay: the Open Payment API calls publira server and the worker make to start a checkout and to read the payment back, the page a reader pays on, and the notification that reports the payment.

| Call | Does |
| --- | --- |
| `POST /merchants` | Registers an API key, its secret, the merchant ID, and the webhook URL, as PayPay for Developers does |
| `POST /v2/codes` | Makes a code to pay |
| `GET /v2/codes/payments/:merchantPaymentId` | Answers the payment of a code |
| `GET /codes/:id` | The page of a code, naming what is sold and its price. **Pay** completes the payment, notifies the merchant's webhook URL, and returns the reader to the redirect URL once the storefront accepts the notification |

Every call under `/v2/` has to be signed with the key's secret and name its merchant, as PayPay checks one. Everything is kept in memory and apart by API key, so a suite that starts over registers a key of its own.

## Variables

| Variable                  | Purpose                                        |
| ------------------------- | ---------------------------------------------- |
| `PUBLIRA_E2E_PAYPAY_PORT` | The port to listen on; `8910` in the E2E stack |

publira server and the worker call it in place of PayPay's API, production and sandbox alike, through `PUBLIRA_PAYPAY_API_URL`. Specs call it through `e2e/src/paypay.ts`.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_PAYPAY_PORT=8910 pnpm --filter @publira/emulators-paypay start
```
