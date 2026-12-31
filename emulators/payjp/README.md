# @publira/emulators-payjp

Stands in for PAY.JP: the API calls publira server and the worker make to start a checkout and to read back what paid for it, the page a reader pays on, and the notification that reports the payment.

| Call | Does |
| --- | --- |
| `POST /webhooks` | Registers a URL under the secret key and answers the account's webhook token, as PAY.JP's dashboard does |
| `POST /v2/checkout/sessions` | Makes a Checkout Session |
| `GET /v2/checkout/sessions/:id` | Answers a session |
| `GET /v2/payment_flows/:id` | Answers the payment that paid for a session |
| `GET /checkout/:id` | The page of a session, naming what is sold and its price. **Pay** delivers `checkout.session.completed`, carrying the token, and returns the reader to the success URL once the storefront accepts it; **Cancel** returns the reader with nothing paid |

A key of `sk_live_` takes live payments, and any other test ones. Everything is kept in memory and apart by secret key, so a suite that starts over stores a secret key of its own.

## Variables

| Variable                 | Purpose                                        |
| ------------------------ | ---------------------------------------------- |
| `PUBLIRA_E2E_PAYJP_PORT` | The port to listen on; `8900` in the E2E stack |

publira server and the worker call it in place of PAY.JP's API through `PUBLIRA_PAYJP_API_URL`. Specs call it through `e2e/src/payjp.ts`.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_PAYJP_PORT=8900 pnpm --filter @publira/emulators-payjp start
```
