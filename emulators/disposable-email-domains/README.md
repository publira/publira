# @publira/disposable-email-domains-emulator

Stands in for the maintained list of disposable email domains a platform operator names.

| Call                            | Answers                              |
| ------------------------------- | ------------------------------------ |
| `GET /disposable-email-domains` | The disposable domains, one per line |

## Variables

| Variable | Purpose                                        |
| -------- | ---------------------------------------------- |
| `PORT`   | The port to listen on; `8400` in the E2E stack |

In the E2E stack, `pnpm setup:e2e:db` names the list in the platform policy, and `e2e/scripts/server.sh` allows its loopback address through `PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES`. Specs read it through `e2e/src/disposable-email-domains.ts`.

## Running it on its own

From the repository root:

```bash
pnpm build --filter @publira/disposable-email-domains-emulator
PORT=8400 pnpm --filter @publira/disposable-email-domains-emulator start
```
