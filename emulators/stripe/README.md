# @publira/emulators-stripe

Stands in for Stripe: the API calls publira server and the worker make, the pages a reader pays and manages a subscription on, and the signed events Stripe sends.

- **Webhook endpoints:** an endpoint is registered under the secret key the tenant stores, and answers its signing secret. Every event is rendered in the API version its endpoint was registered on, never in the `Stripe-Version` of the request that caused it; an endpoint registered without one is on a fixed version of an earlier release train than the one stripe-go pins.
- **Checkout:** a session's page names the line items and what they come to, less a coupon. Paying delivers `checkout.session.completed` and, once the storefront accepts it, returns the reader to the success URL.
- **Refunds:** a refund takes the amount it names or whatever is left of a payment intent the secret key was paid: one the checkout page or a renewal paid, or one registered with `POST /payment-intents`.
- **Subscriptions:** a recurring Price, the subscription a checkout of it starts, its invoices and their payments, and a customer portal page that links back to the site.
- **Reconciliation:** the balance transactions of a period.

Some calls are the emulator's own, for what Stripe does without being asked or offers in its dashboard alone:

| Call | Does |
| --- | --- |
| `POST /payment-intents` | Makes an id a payment intent the account was paid, as a scenario's seeded purchase needs |
| `POST /refund-events` | Delivers `charge.refunded` for what has been refunded of a payment intent; no refund is reported before |
| `POST /subscription-changes` | Renews, fails to renew, cancels, or ends a subscription, and delivers the events of the change |

Everything is kept in memory and apart by secret key, as Stripe keeps each account's, and a repeated idempotency key is answered with what it was first answered. A suite that starts over on a stack it already ran on therefore stores a secret key of its own.

## Variables

| Variable                  | Purpose                                        |
| ------------------------- | ---------------------------------------------- |
| `PUBLIRA_E2E_STRIPE_PORT` | The port to listen on; `8500` in the E2E stack |

publira server and the worker call it in place of Stripe's API through `PUBLIRA_STRIPE_API_URL`. Specs call it through `e2e/src/stripe.ts`.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_STRIPE_PORT=8500 pnpm --filter @publira/emulators-stripe start
```
