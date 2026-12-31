# @publira/emulators-paidy

Stands in for Paidy: the API calls publira server makes to read, capture, and refund a payment, and a fake of Paidy Checkout, the script a storefront page loads from `https://apps.paidy.com/`.

| Call | Does |
| --- | --- |
| `GET /paidy.js` | Serves the fake of Paidy Checkout, whose dialog names the amount and the buyer. **Authorize** makes an authorized payment and hands its id to the page, and **Close** hands it no payment |
| `POST /checkout/authorize` | Makes the payment the fake asks for |
| `GET /payments/:id` | Answers a payment |
| `POST /payments/:id/captures` | Captures an authorized payment in full |
| `POST /payments/:id/refunds` | Refunds an amount of a captured payment, or what is left of it |
| `POST /refund-notifications` | Sends the `refund_success` notification of a payment's latest refund to the URL the request names. No notification is sent unless a spec asks |

A public key and a secret key with the same text after `pk_` and `sk_` name one account, and a key of `pk_test_` makes test payments. Everything is kept in memory.

## Variables

| Variable                 | Purpose                                        |
| ------------------------ | ---------------------------------------------- |
| `PUBLIRA_E2E_PAIDY_PORT` | The port to listen on; `8800` in the E2E stack |

publira server and the worker call it in place of Paidy's API through `PUBLIRA_PAIDY_API_URL`. Specs call it through `e2e/src/paidy.ts`, whose `routePaidyCheckout()` routes the page's request for the script here, so that none reaches Paidy.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_PAIDY_PORT=8800 pnpm --filter @publira/emulators-paidy start
```
