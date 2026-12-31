# @publira/disposable-email-domains-emulator

Stands in for the maintained list of disposable email domains a platform operator names.

| Call           | Answers                              |
| -------------- | ------------------------------------ |
| `GET /domains` | The disposable domains, one per line |

## Variables

| Variable | Purpose |
| --- | --- |
| `PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT` | The port to listen on; `8430` in the E2E stack |

In the E2E stack, `pnpm setup:e2e:db` names the list in the platform policy, and `e2e/scripts/server.sh` allows its loopback address through `PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES`. Specs read it through `e2e/src/disposable-email-domains.ts`.

## Running it on its own

From the repository root:

```bash
PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT=8430 pnpm --filter @publira/disposable-email-domains-emulator start
```
